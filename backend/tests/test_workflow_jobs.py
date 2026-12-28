"""Tests of worker processes and the Python API."""

import os
import signal
import subprocess
import sys
import textwrap
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import psutil
import pytest

from tessellum.server.parent import LEAVE_SECONDS
from tessellum.workflow import api
from tessellum.workflow.jobs import StepJob, StepRequest, StepRunner
from tessellum.workflow.run import AnalysisRun, RunBusyError

START_SECONDS = 60


@pytest.fixture(autouse=True)
def test_steps(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TESSELLUM_TEST_STEPS", "1")


@pytest.fixture
def runner() -> Iterator[StepRunner]:
    runner = StepRunner()
    yield runner
    runner.shutdown()


@pytest.fixture
def run(small_dataset_path: Path, tmp_path: Path) -> AnalysisRun:
    return api.create_run(small_dataset_path, "first", workspace=tmp_path)


def noop(run: AnalysisRun, **params: Any) -> StepRequest:
    return StepRequest(run.path, Path(run.info.dataset_path), "noop", params)


def wait_for(condition: Callable[[], object], seconds: float = START_SECONDS) -> None:
    end = time.monotonic() + seconds
    while not condition():
        assert time.monotonic() < end, "timed out"
        time.sleep(0.02)


def folders(run: AnalysisRun) -> list[str]:
    return [p.name for p in (run.path / "steps").iterdir() if p.is_dir()]


def writing(job: StepJob, run: AnalysisRun) -> bool:
    """Whether the step is under way, with an output already written."""
    assert job.state in ("queued", "running"), job.error
    return job.progress > 0 and any(".tmp-" in name for name in folders(run))


def test_a_step_runs_in_a_process(runner: StepRunner, run: AnalysisRun) -> None:
    job = runner.submit(noop(run, groups=3))
    assert job.process.pid != os.getpid()
    assert job.finished.wait(START_SECONDS)
    assert (job.state, job.progress, job.error) == ("done", 1.0, None)
    assert run.record("noop").parameters["groups"] == 3
    assert not job.process.is_alive()


def test_cancel_is_quick_and_leaves_nothing(
    runner: StepRunner, run: AnalysisRun
) -> None:
    job = runner.submit(noop(run, seconds=20))
    wait_for(lambda: writing(job, run))
    with pytest.raises(RunBusyError, match="'noop' is still running"):
        runner.submit(noop(run))
    start = time.monotonic()
    runner.cancel(job.id)
    assert job.finished.wait(2)
    assert time.monotonic() - start < 2
    assert (job.state, job.error) == ("cancelled", None)
    assert folders(run) == []
    assert run.status("noop") == "not run"

    again = runner.submit(noop(run))
    assert again.finished.wait(START_SECONDS)
    assert again.state == "done"
    assert runner.cancel(again.id).state == "done"


def test_a_killed_worker_leaves_nothing(runner: StepRunner, run: AnalysisRun) -> None:
    job = runner.submit(noop(run, seconds=20))
    wait_for(lambda: writing(job, run))
    job.process.kill()
    assert job.finished.wait(5)
    assert job.state == "failed"
    assert job.error is not None
    assert "stopped unexpectedly" in job.error
    assert folders(run) == []


@pytest.mark.skipif(sys.platform == "win32", reason="uses process groups")
def test_cancelling_ends_the_processes_that_a_library_started(
    runner: StepRunner, run: AnalysisRun
) -> None:
    api.qc(run)
    params = {
        "group_column": "cluster",
        "sample_column": "sample",
        "condition_column": "condition",
        "reference": "control",
        "test": "treated",
    }
    request = StepRequest(run.path, Path(run.info.dataset_path), "de", params)
    job = runner.submit(request)
    wait_for(lambda: job.message.startswith("Testing c1"))
    helpers = psutil.Process(job.process.pid).children(recursive=True)
    assert helpers  # PyDESeq2's
    runner.cancel(job.id)
    assert job.finished.wait(5)
    _, alive = psutil.wait_procs(helpers, timeout=5)
    assert not alive
    assert run.status("de") == "not run"


def test_an_error_is_reported_with_its_log(
    runner: StepRunner, run: AnalysisRun
) -> None:
    job = runner.submit(noop(run, groups=9))
    assert job.finished.wait(START_SECONDS)
    assert job.state == "failed"
    assert job.error is not None
    assert "Input should be 2, 3 or 4" in job.error
    assert any("Traceback" in line for line in job.log)
    with pytest.raises(KeyError):
        runner.status("nothing")


def test_shutdown_stops_the_workers(run: AnalysisRun) -> None:
    runner = StepRunner()
    job = runner.submit(noop(run, seconds=20))
    runner.shutdown()
    assert job.state == "cancelled"
    assert not job.process.is_alive()


@pytest.mark.skipif(sys.platform == "win32", reason="happens there by itself")
@pytest.mark.skipif(os.name == "nt", reason="signals")
def test_shutdown_ends_a_worker_that_does_not_react(run: AnalysisRun) -> None:
    runner = StepRunner()
    job = runner.submit(noop(run, seconds=300))
    wait_for(lambda: writing(job, run))
    os.kill(job.process.pid, signal.SIGSTOP)
    try:
        began = time.monotonic()
        runner.shutdown()
        # Before the server that a closed desktop app has left ends itself.
        assert time.monotonic() - began < LEAVE_SECONDS
        assert not psutil.pid_exists(job.process.pid)
        assert job.state == "cancelled" and folders(run) == []
    finally:
        job.process.kill()


def test_a_worker_is_followed_by_more_than_its_pipe(
    run: AnalysisRun, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Windows leaves the pipe open when a worker is stopped before it has taken
    # its end. Elsewhere, a copy of that end does the same.
    runner = StepRunner()
    pipe, left_open = runner._spawn.Pipe, []

    def leaking(duplex: bool) -> tuple[Any, Any]:
        receiver, sender = pipe(duplex=duplex)
        if sys.platform != "win32":
            left_open.append(os.dup(sender.fileno()))
        return receiver, sender

    monkeypatch.setattr(runner._spawn, "Pipe", leaking)
    job = runner.submit(noop(run, seconds=20))
    runner.cancel(job.id)
    try:
        assert job.finished.wait(10)
        assert job.state == "cancelled"
    finally:
        for end in left_open:
            os.close(end)


@pytest.mark.skipif(sys.platform == "win32", reason="uses SIGKILL")
def test_workers_leave_when_the_server_dies(run: AnalysisRun, tmp_path: Path) -> None:
    script = tmp_path / "server.py"
    script.write_text(
        textwrap.dedent(f"""
        import time
        from pathlib import Path
        from tessellum.workflow.jobs import StepRequest, StepRunner

        if __name__ == "__main__":
            job = StepRunner().submit(StepRequest(
                Path({str(run.path)!r}), Path({run.info.dataset_path!r}),
                "noop", {{"seconds": 20}},
            ))
            while job.progress == 0:
                time.sleep(0.02)
            print(job.process.pid, flush=True)
            time.sleep(120)
        """)
    )
    server = subprocess.Popen(
        [sys.executable, str(script)], stdout=subprocess.PIPE, text=True
    )
    assert server.stdout is not None
    worker = psutil.Process(int(server.stdout.readline()))
    server.send_signal(signal.SIGKILL)
    server.wait()
    worker.wait(timeout=5)
    # The next to open the run finds it unlocked, and tidies it.
    assert folders(api.open_run(run.path)) == []


def test_the_python_api_runs_and_records(run: AnalysisRun) -> None:
    record = api.run_step(run, "noop", {"groups": 4}, seed=3)
    assert record.seed == 3
    assert api.open_run(run.path).record("noop") == record
    with pytest.raises(ValueError, match="groups"):
        api.run_step(run, "noop", {"groups": 9})
    with pytest.raises(KeyError, match="no workflow step"):
        api.run_step(run, "nothing")


def test_interrupting_the_python_api_leaves_nothing(run: AnalysisRun) -> None:
    def interrupt(fraction: float, message: str) -> None:
        raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        api.run_step(run, "noop", progress=interrupt)
    assert folders(run) == []
    api.run_step(run, "noop")

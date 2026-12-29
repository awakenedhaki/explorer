"""Run workflow steps in worker processes that can be stopped at once.

Each step gets a new process, so a library that never checks for cancelling,
or holds Python's global lock, can neither delay a cancel nor slow the
server. A thread here follows each process through a pipe.
"""

from __future__ import annotations

import atexit
import contextlib
import logging
import multiprocessing as mp
import os
import signal
import sys
import threading
import time
import uuid
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
from multiprocessing.connection import Connection
from pathlib import Path
from typing import Any

from tessellum.data.dataset import open_dataset
from tessellum.jobs import JobState
from tessellum.workflow.execute import execute_step
from tessellum.workflow.registry import get_step
from tessellum.workflow.run import AnalysisRun, RunBusyError, open_run
from tessellum.workflow.step import MEMORY_BUDGET

logger = logging.getLogger(__name__)

LOG_LINES = 50
KEEP_FINISHED = 50
PARENT_CHECK_SECONDS = 2.0
WORKER_CHECK_SECONDS = 0.5
TERMINATE_SECONDS = 1.0
ACTIVE: tuple[JobState, ...] = ("queued", "running")


@dataclass(frozen=True)
class StepRequest:
    """What a worker needs to run a step; it is sent to the process.

    Attributes:
        run: The run's folder.
        dataset: The dataset's path.
        step: The step's name.
        params: Its parameters, checked again by the worker.
        seed: Seed for anything random.
        memory_budget_bytes: Memory to plan for.
        table: For SpatialData stores with several tables, the one in use.
    """

    run: Path
    dataset: Path
    step: str
    params: dict[str, Any]
    seed: int = 0
    memory_budget_bytes: int = MEMORY_BUDGET
    table: str | None = None


@dataclass
class StepJob:
    """A step in a worker process, and how it is going."""

    id: str
    request: StepRequest
    state: JobState = "queued"
    progress: float = 0.0
    message: str = ""
    error: str | None = None
    log: deque[str] = field(default_factory=lambda: deque(maxlen=LOG_LINES))
    cancelled: bool = False
    process: Any = None
    finished: threading.Event = field(default_factory=threading.Event)


class StepRunner:
    """Starts, follows and stops the worker processes."""

    def __init__(self, on_worker: Callable[[int, bool], None] | None = None) -> None:
        """Create a runner with no jobs.

        Args:
            on_worker: Told each worker's process id, with True once it has
                started and False once it has ended.
        """
        self._on_worker = on_worker or (lambda pid, running: None)
        self._jobs: dict[str, StepJob] = {}
        self._lock = threading.Lock()
        self._spawn = mp.get_context("spawn")
        atexit.register(self.shutdown)  # or Python would wait for the steps

    def submit(self, request: StepRequest) -> StepJob:
        """Start a step.

        Args:
            request: The step, its run and its parameters.

        Returns:
            The job.

        Raises:
            RunBusyError: If a step of the same run has not finished.
        """
        job = StepJob(id=uuid.uuid4().hex, request=request)
        with self._lock:
            for other in self._jobs.values():
                if other.request.run == request.run and other.state in ACTIVE:
                    raise RunBusyError(
                        f"step {other.request.step!r} is still running in this analysis"
                    )
            self._forget_old()
            self._jobs[job.id] = job
            receiver, sender = self._spawn.Pipe(duplex=False)
            job.process = self._spawn.Process(
                target=_work, args=(request, sender), name=f"step-{request.step}"
            )
            try:
                job.process.start()
            except BaseException:
                del self._jobs[job.id]
                receiver.close()
                raise
            finally:
                sender.close()  # the worker's copy is now the only one
        self._on_worker(job.process.pid, True)
        threading.Thread(
            target=self._follow, args=(job, receiver), name="follow", daemon=True
        ).start()
        return job

    def __contains__(self, job_id: str) -> bool:
        """Whether there is a job of this id."""
        with self._lock:
            return job_id in self._jobs

    def latest(self, run: Path) -> dict[str, StepJob]:
        """Return the last job of each step of a run.

        Args:
            run: The run's folder.

        Returns:
            Job by step.
        """
        with self._lock:
            jobs = list(self._jobs.values())
        return {job.request.step: job for job in jobs if job.request.run == run}

    def status(self, job_id: str) -> StepJob:
        """Return a job.

        Args:
            job_id: Its id.

        Returns:
            The job.

        Raises:
            KeyError: If there is no such job.
        """
        with self._lock:
            job = self._jobs.get(job_id)
        if job is None:
            raise KeyError(f"no job {job_id}")
        return job

    def cancel(self, job_id: str) -> StepJob:
        """Stop a job's process. Its state changes once it is gone.

        Args:
            job_id: Its id.

        Returns:
            The job.
        """
        job = self.status(job_id)
        if job.state in ACTIVE:
            job.cancelled = True
            job.process.terminate()
        return job

    def shutdown(self) -> None:
        """Stop every process, by force if it does not react, and wait for them."""
        atexit.unregister(self.shutdown)
        with self._lock:
            active = [job for job in self._jobs.values() if job.state in ACTIVE]
        for job in active:
            self.cancel(job.id)
        deadline = time.monotonic() + TERMINATE_SECONDS
        for job in active:
            if not job.finished.wait(max(0.0, deadline - time.monotonic())):
                job.process.kill()
        for job in active:
            job.finished.wait(TERMINATE_SECONDS)

    def _follow(self, job: StepJob, receiver: Connection) -> None:
        outcome: JobState | None = None
        try:
            while _has_news(job.process, receiver):
                kind, value = receiver.recv()
                if kind == "progress":
                    job.state = "running"
                    job.progress, job.message = value
                elif kind == "log":
                    job.log.append(value)
                elif kind == "failed":
                    outcome, job.error = "failed", value
                elif kind == "done":
                    outcome = "done"
        except (EOFError, OSError):
            pass  # the process has ended, or is about to
        finally:
            receiver.close()
        job.process.join(TERMINATE_SECONDS)
        if job.process.is_alive():
            job.process.kill()
            job.process.join()
        _end_group(job.process.pid)
        self._on_worker(job.process.pid, False)
        self._finish(job, outcome)

    def _finish(self, job: StepJob, outcome: JobState | None) -> None:
        if outcome is None:
            outcome = "cancelled" if job.cancelled else "failed"
            if not job.cancelled:
                job.error = (
                    f"the step's process stopped unexpectedly (exit code "
                    f"{job.process.exitcode}); it may have run out of memory"
                )
            try:
                open_run(job.request.run)  # removes what the process left
            except (OSError, ValueError):
                logger.exception("could not tidy %s", job.request.run)
        if outcome == "done":
            job.progress = 1.0
        job.state = outcome
        job.finished.set()

    def _forget_old(self) -> None:
        finished = [job for job in self._jobs.values() if job.state not in ACTIVE]
        for job in finished[: max(0, len(finished) - KEEP_FINISHED)]:
            del self._jobs[job.id]


def _has_news(process: Any, receiver: Connection) -> bool:
    """Wait until a worker has sent something; false once it has ended.

    The end of the pipe is not enough: Windows leaves the pipe open if the
    worker is stopped before it has taken its end.
    """
    while not receiver.poll(WORKER_CHECK_SECONDS):
        if not process.is_alive():
            return receiver.poll()  # what it sent just before it ended
    return True


class _Reporter(logging.Handler):
    """Sends progress and log lines to the server, from any thread."""

    def __init__(self, sender: Connection):
        super().__init__(logging.INFO)
        self._sender = sender
        self._send_lock = threading.Lock()

    def send(self, kind: str, value: Any = None) -> None:
        with self._send_lock:
            self._sender.send((kind, value))

    def emit(self, record: logging.LogRecord) -> None:
        for line in self.format(record).splitlines():
            self.send("log", line)

    def progress(self, fraction: float, message: str) -> None:
        self.send("progress", (min(1.0, max(0.0, fraction)), message))


def _work(request: StepRequest, sender: Connection) -> None:
    """Run a step; the worker process starts here."""
    if hasattr(os, "setpgrp"):
        os.setpgrp()  # so that processes a library starts can end with this one
    threading.Thread(target=_leave_with_parent, name="parent", daemon=True).start()
    signal.signal(signal.SIGINT, signal.SIG_IGN)  # Ctrl+C is for the server
    reporter = _Reporter(sender)
    logging.basicConfig(level=logging.INFO, handlers=[reporter])
    logging.captureWarnings(True)
    try:
        reporter.progress(0.0, "Starting")
        step = get_step(request.step)
        dataset = open_dataset(request.dataset, table=request.table)
        try:
            execute_step(
                AnalysisRun(request.run),
                dataset,
                step,
                step.params.model_validate(request.params),
                seed=request.seed,
                memory_budget_bytes=request.memory_budget_bytes,
                progress=reporter.progress,
            )
        finally:
            dataset.close()
    except Exception as error:  # reported to the user, not raised
        logger.exception("step %s failed", request.step)
        reporter.send("failed", str(error) or type(error).__name__)
    else:
        reporter.send("done")


def _leave_with_parent() -> None:
    """End this process soon after the server's ends."""
    parent = mp.parent_process()
    while parent is not None and parent.is_alive():
        parent.join(PARENT_CHECK_SECONDS)
    _end_group(os.getpid())
    os._exit(1)


def _end_group(pid: int | None) -> None:
    """End what is left of a worker's process group.

    Windows has no such groups; there, helper processes end when they have
    waited some minutes for work.
    """
    if sys.platform == "win32" or pid is None:
        return
    # There is no group if the worker ended before it could make one.
    with contextlib.suppress(ProcessLookupError, PermissionError):
        os.killpg(pid, signal.SIGKILL)

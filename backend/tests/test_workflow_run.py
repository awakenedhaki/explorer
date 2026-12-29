"""Tests of analysis runs, step execution and the overlay."""

import shutil
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from tessellum import __version__
from tessellum.data.dataset import Dataset, open_dataset
from tessellum.workflow.execute import execute_step
from tessellum.workflow.registry import get_step, steps
from tessellum.workflow.run import (
    PACKAGES,
    AnalysisRun,
    RunBusyError,
    create_run,
    list_runs,
    open_run,
)
from tessellum.workflow.step import DiagnosticSet, Step, StepContext
from tessellum.workflow.steps.noop import NOOP, NoopParams


@pytest.fixture
def dataset(small_dataset_path: Path) -> Iterator[Dataset]:
    ds = open_dataset(small_dataset_path)
    yield ds
    ds.close()


@pytest.fixture
def run(dataset: Dataset, tmp_path: Path) -> AnalysisRun:
    return create_run(dataset, "first", workspace=tmp_path)


def chained(name: str, *depends_on: str) -> Step:
    return replace(
        NOOP, name=name, depends_on=depends_on, diagnostics=lambda run: DiagnosticSet()
    )


def leftovers(run: AnalysisRun) -> list[str]:
    folders = (run.path / "steps").iterdir()
    return [p.name for p in folders if ".tmp-" in p.name or ".old-" in p.name]


def test_create_open_and_list(dataset: Dataset, tmp_path: Path) -> None:
    first = create_run(dataset, "first", workspace=tmp_path)
    second = create_run(dataset, "second", workspace=tmp_path)
    assert first.path == tmp_path / "small" / "first.analysis.zarr"
    assert list_runs(dataset, workspace=tmp_path) == [first.path, second.path]
    assert open_run(first.path).info == first.info
    assert first.info.dataset_checksum == dataset.checksum()
    with pytest.raises(FileExistsError, match="already"):
        create_run(dataset, "first", workspace=tmp_path)
    with pytest.raises(FileNotFoundError, match="no analysis run"):
        open_run(tmp_path / "none.analysis.zarr")


@pytest.mark.parametrize("name", ["", "../up", "a/b", ".hidden", "a b", "x.tmp-1"])
def test_unsafe_names_are_refused(dataset: Dataset, tmp_path: Path, name: str) -> None:
    with pytest.raises(ValueError, match="cannot be used as a name"):
        create_run(dataset, name, workspace=tmp_path)


def test_a_run_is_refused_inside_the_source(dataset: Dataset) -> None:
    with pytest.raises(ValueError, match="must not be inside the dataset"):
        create_run(dataset, "first", workspace=dataset.path)


def test_a_run_of_another_format_is_refused(
    dataset: Dataset, run: AnalysisRun, tmp_path: Path
) -> None:
    file = run.path / "run.json"
    text = file.read_text("utf-8")
    file.write_text(text.replace('"schema_version": 1', '"schema_version": 99'))
    with pytest.raises(ValueError, match="reads format 1"):
        open_run(run.path)
    readable = create_run(dataset, "second", workspace=tmp_path)
    assert list_runs(dataset, workspace=tmp_path) == [readable.path]


def test_the_record_is_complete(dataset: Dataset, run: AnalysisRun) -> None:
    seen: list[float] = []
    params = NoopParams(groups=3)
    record = execute_step(
        run, dataset, NOOP, params, seed=7, progress=lambda f, _: seen.append(f)
    )
    assert run.record("noop") == record
    assert record.parameters == {"seconds": 0.0, "groups": 3}  # defaults included
    assert (record.step, record.method, record.seed) == ("noop", "noop", 7)
    assert record.versions["tessellum"] == __version__
    assert set(record.versions) == {"tessellum", *PACKAGES}
    assert record.versions["numpy"] == np.__version__
    installed = ("numpy", "scipy", "scanpy", "anndata", "igraph")
    assert all(record.versions[name] for name in installed)
    assert record.started <= record.finished
    assert record.started.tzinfo is not None
    assert [flag.code for flag in record.flags] == ["noop"]
    assert seen == sorted(seen)
    assert seen[-1] == 1


def test_a_seed_gives_the_same_result(dataset: Dataset, run: AnalysisRun) -> None:
    def groups(seed: int) -> Any:
        execute_step(run, dataset, NOOP, NoopParams(), seed=seed)
        return run.column("noop", "noop_group").codes

    first = groups(1)
    np.testing.assert_array_equal(first, groups(1))
    assert (first != groups(2)).any()


def test_stale_marks_follow_the_chain(dataset: Dataset, run: AnalysisRun) -> None:
    a, b, c = chained("a"), chained("b", "a"), chained("c", "b")
    with pytest.raises(ValueError, match="'a' has not been run"):
        execute_step(run, dataset, b, NoopParams())
    for step in (a, b, c):
        execute_step(run, dataset, step, NoopParams())
    assert run.steps() == ["a", "b", "c"]
    assert run.record("b").inputs == {"a": run.record_hash("a")}

    execute_step(run, dataset, a, NoopParams())
    assert [run.status(s) for s in "abcd"] == ["done", "stale", "stale", "not run"]
    with pytest.raises(ValueError, match="'b' is out of date"):
        execute_step(run, dataset, c, NoopParams())
    # Both are out of date because of the first, not of each other.
    assert [run.changed_inputs(s) for s in "abc"] == [[], ["a"], ["a"]]
    execute_step(run, dataset, b, NoopParams())
    assert [run.status(s) for s in "abc"] == ["done", "done", "stale"]
    assert run.changed_inputs("c") == ["b"]
    execute_step(run, dataset, a, NoopParams())
    assert run.changed_inputs("c") == ["b"]
    shutil.rmtree(run.path / "steps" / "b")
    assert run.changed_inputs("c") == ["b"]


def test_a_failed_step_changes_nothing(dataset: Dataset, run: AnalysisRun) -> None:
    def fail(context: StepContext, params: NoopParams) -> None:
        context.out.obs("half", np.zeros(dataset.n_obs))
        raise RuntimeError("stopped half way")

    before = execute_step(run, dataset, NOOP, NoopParams())
    with pytest.raises(RuntimeError, match="half way"):
        execute_step(run, dataset, replace(NOOP, run=fail), NoopParams())
    assert run.record("noop") == before
    assert run.status("noop") == "done"
    assert [c.name for c in run.columns("noop")] == ["noop_group", "noop_value"]
    assert leftovers(run) == []


def test_opening_tidies_an_interrupted_step(dataset: Dataset, run: AnalysisRun) -> None:
    execute_step(run, dataset, NOOP, NoopParams())
    folder = run.path / "steps"
    run.temporary("noop").mkdir()
    # Stopped after the old outputs moved away, before the new ones moved in.
    (folder / "noop").rename(folder / "noop.old-1234")
    with run.lock():
        open_run(run.path)
        assert len(leftovers(run)) == 2, "a running step's folder was touched"
    assert open_run(run.path).status("noop") == "done"
    assert leftovers(run) == []


def test_one_step_runs_at_a_time(dataset: Dataset, run: AnalysisRun) -> None:
    with run.lock(), pytest.raises(RunBusyError, match="another step is running"):
        execute_step(run, dataset, NOOP, NoopParams())


def test_outputs_of_the_wrong_size_are_refused(
    dataset: Dataset, run: AnalysisRun
) -> None:
    def short(context: StepContext, params: NoopParams) -> None:
        context.out.obs("short", np.zeros(3))

    with pytest.raises(ValueError, match=r"has 3 rows; expected 10,000"):
        execute_step(run, dataset, replace(NOOP, run=short), NoopParams())


def test_the_source_is_unchanged(small_dataset_path: Path, tmp_path: Path) -> None:
    before = small_dataset_path.read_bytes()
    dataset = open_dataset(small_dataset_path)
    run = create_run(dataset, "first", workspace=tmp_path)
    execute_step(run, dataset, NOOP, NoopParams())
    dataset.close()
    assert small_dataset_path.read_bytes() == before


def test_a_changed_dataset_is_refused(
    dataset: Dataset, run: AnalysisRun, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(dataset, "checksum", lambda: "other")
    with pytest.raises(ValueError, match="another dataset"):
        execute_step(run, dataset, NOOP, NoopParams())


def test_another_table_of_the_same_store_is_refused(
    dataset: Dataset, run: AnalysisRun, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(dataset, "table", "nuclei", raising=False)
    with pytest.raises(ValueError, match="is for table None, not 'nuclei'"):
        execute_step(run, dataset, NOOP, NoopParams())


def test_misspelt_parameters_are_refused() -> None:
    with pytest.raises(ValueError, match="Extra inputs are not permitted"):
        NoopParams.model_validate({"second": 1})


def test_the_test_step_is_hidden_from_users(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TESSELLUM_TEST_STEPS", raising=False)
    assert "noop" not in steps()
    with pytest.raises(KeyError, match="no workflow step 'noop'"):
        get_step("noop")
    monkeypatch.setenv("TESSELLUM_TEST_STEPS", "1")
    assert get_step("noop") is NOOP


def files_of(run: AnalysisRun) -> dict[str, bytes]:
    found = (p for p in (run.path / "steps").rglob("*") if p.is_file())
    return {str(p.relative_to(run.path)): p.read_bytes() for p in found}


def test_a_review_changes_nothing_else(dataset: Dataset, run: AnalysisRun) -> None:
    later = chained("later", "noop")
    execute_step(run, dataset, NOOP, NoopParams())
    execute_step(run, dataset, later, NoopParams())
    before = files_of(run)
    assert run.review("noop") is None
    assert run.unreviewed_inputs("later", ["noop"]) == ["noop"]

    saved = run.save_review("noop")
    assert open_run(run.path).review("noop") == saved  # kept on disk
    assert files_of(run) == before
    assert (run.status("noop"), run.status("later")) == ("done", "done")
    assert run.unreviewed_inputs("later", ["noop"]) == []
    assert [p.name for p in (run.path / "reviews").iterdir()] == ["noop.json"]

    run.delete_review("noop")
    run.delete_review("noop")
    assert run.review("noop") is None
    assert files_of(run) == before


def test_running_again_clears_a_review(dataset: Dataset, run: AnalysisRun) -> None:
    execute_step(run, dataset, NOOP, NoopParams())
    run.save_review("noop")
    execute_step(run, dataset, NOOP, NoopParams())  # the same settings
    assert run.review("noop") is None


def test_an_input_that_was_chosen_counts_too(
    dataset: Dataset, run: AnalysisRun
) -> None:
    def reads(context: StepContext, params: NoopParams) -> None:
        context.column("noop_group")

    execute_step(run, dataset, NOOP, NoopParams())
    chooses = replace(chained("chooses"), run=reads)
    assert run.unreviewed_inputs("chooses", []) == []  # nothing chosen yet
    execute_step(run, dataset, chooses, NoopParams())
    assert run.unreviewed_inputs("chooses", []) == ["noop"]


@pytest.mark.parametrize("name", ["noop", "../run"])
def test_only_a_finished_step_is_reviewed(run: AnalysisRun, name: str) -> None:
    for action in (run.review, run.save_review, run.delete_review):
        with pytest.raises(KeyError, match="has not been run"):
            action(name)
    assert not (run.path / "reviews").exists()

"""Tests for the benchmark harness."""

import json
from pathlib import Path

import pytest

from benchmarks import guard, run, workflow


def test_run_small_writes_a_report(small_dataset_path: Path, tmp_path: Path) -> None:
    assert (
        run.main(["--size", "small", "--genes", "3", "--report-dir", str(tmp_path)])
        == 0
    )
    (report,) = tmp_path.glob("*.json")
    rows = json.loads(report.read_text())["rows"]
    assert [row["target"] for row in rows] == [*("S1", "S2", "S3", "S4", "S4", "S1")]
    by_target = {row["target"]: row for row in rows[:4]}
    for target in ("S1", "S2"):
        assert by_target[target]["status"] == "stub"
        assert by_target[target]["value"] is None
    for target in ("S3", "S4"):
        assert by_target[target]["status"] == "measured"
        assert by_target[target]["value"] > 0
    assert rows[0]["size"] == "small"
    assert rows[0]["machine"]["cpus"] > 0

    run.main(["--size", "small", "--genes", "3", "--report-dir", str(tmp_path)])
    assert len(json.loads(report.read_text())["rows"]) == 12  # appends


def test_missing_fixture_explains_how_to_make_it(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    missing = tmp_path / "nope.h5ad"
    assert run.main(["--fixture", str(missing), "--report-dir", str(tmp_path)]) == 2
    assert "make_fixtures.py" in capsys.readouterr().err


def test_guard_fails_over_twice_the_baseline(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    baselines = ["--baselines", str(tmp_path / "baselines.json")]
    monkeypatch.setattr(guard, "measure", lambda: {"open": 0.01, "rank": 1.0})
    assert guard.main(baselines) == 0  # no baseline for this platform yet
    assert "no speed baseline" in capsys.readouterr().out
    assert guard.main([*baselines, "--update"]) == 0
    monkeypatch.setattr(guard, "measure", lambda: {"open": 0.02, "rank": 2.0})
    assert guard.main(baselines) == 0
    monkeypatch.setattr(guard, "measure", lambda: {"open": 0.01, "rank": 2.1})
    assert guard.main(baselines) == 1
    assert "rank: 2.1000 s is over 2 times" in capsys.readouterr().out


def test_guard_measures_every_operation(small_dataset_path: Path) -> None:
    timings = guard.measure(small_dataset_path)
    assert all(seconds > 0 for seconds in timings.values())
    assert {"read_50_genes", "rank_all_genes"} <= timings.keys()


def test_the_workflow_is_timed_in_the_report(
    small_dataset_path: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(workflow, "STEPS", workflow.STEPS[:2])
    options = ["--size", "small", "--workflow", "--report-dir", str(tmp_path)]
    assert run.main(options) == 0
    (report,) = tmp_path.glob("*.json")
    rows = {row["metric"]: row for row in json.loads(report.read_text())["rows"]}
    total, peak = rows["workflow_seconds"], rows["workflow_peak_memory"]
    assert (total["threshold"], peak["threshold"]) == (600, 16)
    assert total["met"]
    assert peak["value"] > 0.05
    assert rows["qc_s"]["threshold"] is None
    assert total["value"] == pytest.approx(
        rows["qc_s"]["value"] + rows["sample_metadata_s"]["value"]
    )

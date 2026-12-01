"""Tests for the benchmark harness."""

import json
from pathlib import Path

import pytest

from benchmarks import run


def test_run_small_writes_a_report(small_dataset_path: Path, tmp_path: Path) -> None:
    assert (
        run.main(["--size", "small", "--genes", "3", "--report-dir", str(tmp_path)])
        == 0
    )
    (report,) = tmp_path.glob("*.json")
    rows = json.loads(report.read_text())["rows"]
    assert [row["target"] for row in rows] == ["S1", "S2", "S3", "S4"]
    by_target = {row["target"]: row for row in rows}
    for target in ("S1", "S2"):
        assert by_target[target]["status"] == "stub"
        assert by_target[target]["value"] is None
    for target in ("S3", "S4"):
        assert by_target[target]["status"] == "measured"
        assert by_target[target]["value"] > 0
    assert rows[0]["size"] == "small"
    assert rows[0]["machine"]["cpus"] > 0

    run.main(["--size", "small", "--genes", "3", "--report-dir", str(tmp_path)])
    assert len(json.loads(report.read_text())["rows"]) == 8  # appends


def test_missing_fixture_explains_how_to_make_it(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    missing = tmp_path / "nope.h5ad"
    assert run.main(["--fixture", str(missing), "--report-dir", str(tmp_path)]) == 2
    assert "make_fixtures.py" in capsys.readouterr().err


def test_full_scan_baselines_are_skipped_above_medium(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    # Label the small file as large: S3 and S4 must not attempt a full read.
    rows = run.run("large", small_dataset_path, 3, tmp_path)
    assert [(r.target, r.status) for r in rows] == [
        ("S1", "stub"),
        ("S2", "stub"),
        ("S3", "skipped"),
        ("S4", "skipped"),
    ]

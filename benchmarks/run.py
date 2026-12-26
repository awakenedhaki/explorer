"""Measure the four Phase 1 speed targets and append them to a report.

=====  ==========================================  =========  ================
ID     Target                                      Threshold  Measured from
=====  ==========================================  =========  ================
S1     First view of a prepared dataset            <= 10 s    bench.spec.ts
S2     Frames per second while panning             >= 30      bench.spec.ts
S3     Recolour by a gene, 95th percentile         <= 1 s     bench.spec.ts
S4     Backend peak memory                         <= 4 GB    this script
=====  ==========================================  =========  ================

S1 to S3 are measured in the browser by ``frontend/e2e/bench.spec.ts``, which
appends to the same report; here S1 and S2 write ``status: "stub"`` rows. This
script adds the backend's part of S3, reading one gene through the API; the
time ``tessellum launch`` takes to answer; and S4, the peak memory of a real
server during a scripted session (``benchmarks/session.py``).

Each run appends its rows to ``benchmarks/reports/<date>.json``.

Usage::

    uv run python benchmarks/run.py --size small
    uv run python benchmarks/run.py --size large   # after make_fixtures --size large
    uv run python benchmarks/run.py --size medium --workflow   # S11
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import platform
import subprocess
import sys
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
if __package__ in (None, ""):
    sys.path.insert(0, str(ROOT))

from benchmarks.make_fixtures import FIXTURE_DIR, SIZES  # noqa: E402

REPORT_DIR = ROOT / "benchmarks" / "reports"
GIB = 1024**3


@dataclass
class Row:
    """One measurement in a report.

    Attributes:
        target: Target ID, ``S1`` to ``S4``.
        metric: What was measured.
        value: The measurement, or ``None`` for a stub.
        unit: Unit of ``value`` and ``threshold``.
        threshold: The target's limit; ``None`` when it is only reported.
        better: ``"lower"`` or ``"higher"``.
        met: Whether ``value`` meets the threshold; ``None`` for a stub.
        status: ``"measured"``, or ``"stub"`` until the code it measures
            exists.
        scope: What the number covers, and what it does not yet.
        size: Fixture size name.
        fixture: Fixture path, relative to the repository when inside it.
        timestamp: When the row was written, UTC.
        commit: Git commit of the code measured, when available.
        machine: Platform, Python, CPU count and memory.
    """

    target: str
    metric: str
    value: float | None
    unit: str
    threshold: float | None
    better: str
    met: bool | None
    status: str
    scope: str
    size: str = ""
    fixture: str = ""
    timestamp: str = ""
    commit: str = ""
    machine: dict[str, Any] = field(default_factory=dict)


def _row(
    target: str,
    metric: str,
    value: float | None,
    unit: str,
    threshold: float,
    better: str,
    scope: str,
    status: str = "stub",
) -> Row:
    met = None
    if value is not None:
        met = value <= threshold if better == "lower" else value >= threshold
        status = "measured"
    return Row(target, metric, value, unit, threshold, better, met, status, scope)


def s1_first_view(path: Path) -> Row:
    """Time from opening a prepared dataset to its first drawn frame.

    Args:
        path: Fixture file.

    Returns:
        A stub row; the browser measures it (``frontend/e2e/bench.spec.ts``).
    """
    return _row(
        "S1",
        "first_view",
        None,
        "s",
        10.0,
        "lower",
        "measured in the browser by frontend/e2e/bench.spec.ts",
    )


def s2_pan_fps(path: Path) -> Row:
    """Frames per second during a scripted 5-second pan.

    Args:
        path: Fixture file.

    Returns:
        A stub row; the browser measures it (``frontend/e2e/bench.spec.ts``).
    """
    return _row(
        "S2",
        "pan_fps",
        None,
        "fps",
        30.0,
        "higher",
        "measured by frontend/e2e/bench.spec.ts",
    )


def _gene_indices(n_vars: int, n_genes: int, seed: int) -> np.ndarray:
    return np.random.default_rng(seed).choice(n_vars, size=n_genes, replace=False)


def read_genes(path: Path, n_genes: int, seed: int = 0) -> list[float]:
    """Request genes one at a time from the API and time each response.

    The app runs in process behind FastAPI's test client, so each time covers
    the route, the data layer read and the binary encoding, without network.

    Args:
        path: Dataset file or store.
        n_genes: Number of distinct genes to read.
        seed: Seed for choosing the genes.

    Returns:
        Seconds per gene, from request to decoded ``float32`` vector.
    """
    from fastapi.testclient import TestClient

    from tessellum.data.dataset import open_dataset
    from tessellum.server.app import create_app
    from tessellum.server.binary import decode

    dataset = open_dataset(path)
    client = TestClient(create_app(dataset, "bench"))
    headers = {"Authorization": "Bearer bench"}
    names = dataset.var_names()
    times = []
    for gene in _gene_indices(dataset.n_vars, n_genes, seed):
        start = time.perf_counter()
        response = client.get(f"/api/expression/{names[gene]}", headers=headers)
        values = decode(
            response.content, response.headers["x-dtype"], response.headers["x-shape"]
        )
        times.append(time.perf_counter() - start)
        if values.shape != (dataset.n_obs,):
            raise AssertionError(f"gene read returned shape {values.shape}")
    dataset.close()
    return times


def s3_recolour(path: Path, n_genes: int) -> Row:
    """95th percentile time to fetch one gene's values for recolouring.

    Args:
        path: Fixture file.
        n_genes: Number of genes to time.

    Returns:
        A measured row covering the backend read only.
    """
    p95 = float(np.percentile(read_genes(path, n_genes), 95))
    scope = (
        f"backend only: GET /api/expression in process, p95 of {n_genes} "
        f"genes; bench.spec.ts measures choice to drawn frame"
    )
    return _row("S3", "gene_recolour_p95", p95, "s", 1.0, "lower", scope)


def peak_rss_bytes() -> int:
    """Return this process's peak resident memory in bytes.

    Returns:
        Peak resident set size (peak working set on Windows).
    """
    if sys.platform == "win32":
        import psutil

        return int(psutil.Process().memory_info().peak_wset)
    import resource

    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return int(peak if sys.platform == "darwin" else peak * 1024)


def s4_backend_memory(path: Path, n_genes: int = 20) -> list[Row]:
    """Peak memory of a real server during a scripted session.

    Args:
        path: Fixture file or prepared store.
        n_genes: Number of genes the session colours by.

    Returns:
        S4 with the exploratory ranking included, the peak before the ranking,
        and the time from ``tessellum launch`` to the first answer, which adds
        to the browser's part of S1.
    """
    from benchmarks.session import scripted_session

    result = scripted_session(path, n_genes)
    scope = (
        f"psutil, every 20 ms, on `tessellum launch`: every column and sample, "
        f"{n_genes} genes, selecting every cell, composition, 10-gene summary"
    )
    peak, before = result.peak_bytes / GIB, result.peak_before_ranking_bytes / GIB
    ranked = f"{scope}, then a ranking ({result.rank_seconds:.0f} s)"
    ready = "running `tessellum launch` to the first answered request"
    return [
        _row("S4", "backend_peak_memory", peak, "GiB", 4.0, "lower", ranked),
        _row("S4", "peak_before_ranking", before, "GiB", 4.0, "lower", scope),
        _row("S1", "launch_ready", result.ready_seconds, "s", 10.0, "lower", ready),
    ]


def rank_timing(path: Path, n_selected: int = 100_000) -> list[Row]:
    """Time the exploratory ranking as a job, and how fast it cancels.

    Selection A is ``n_selected`` cells chosen with seed 0; B is every other
    cell. Run in a separate process so peak memory is the ranking's own.

    Args:
        path: Fixture file or prepared store.
        n_selected: Cells in selection A.

    Returns:
        Rows for the ranking time (limit 120 s), its peak memory, and the
        time from cancel to stop (limit 2 s).
    """
    probe = [sys.executable, __file__, "--rank-probe", str(path), str(n_selected)]
    output = subprocess.run(probe, check=True, capture_output=True, text=True).stdout
    result = json.loads(output.strip().splitlines()[-1])
    scope = f"{n_selected:,} cells against the rest, as a job, separate process"
    return [
        _row("P1-11", "rank_seconds", result["seconds"], "s", 120.0, "lower", scope),
        _row(
            "P1-11",
            "rank_peak_memory",
            result["peak_rss_bytes"] / GIB,
            "GiB",
            4.0,
            "lower",
            scope,
        ),
        _row(
            "P1-11",
            "rank_cancel_seconds",
            result["cancel_seconds"],
            "s",
            2.0,
            "lower",
            "cancel 5 s into a ranking, until the job stops",
        ),
    ]


def _rank_probe(path: Path, n_selected: int) -> dict[str, float]:
    from tessellum.data.dataset import open_dataset
    from tessellum.jobs import JobRunner
    from tessellum.summaries import rank_genes

    dataset = open_dataset(path)
    cells = np.random.default_rng(0).choice(dataset.n_obs, n_selected, replace=False)
    runner = JobRunner()

    def wait(job_id: str) -> str:
        while (state := runner.status(job_id).state) in ("queued", "running"):
            time.sleep(0.01)
        return state

    start = time.perf_counter()
    state = wait(runner.submit(rank_genes, dataset, np.sort(cells), None, None))
    seconds = time.perf_counter() - start
    if state != "done":
        raise RuntimeError(f"ranking ended {state}")
    job = runner.submit(rank_genes, dataset, np.sort(cells), None, None)
    time.sleep(5)
    start = time.perf_counter()
    runner.cancel(job)
    wait(job)
    cancel_seconds = time.perf_counter() - start
    runner.shutdown()
    return {
        "seconds": seconds,
        "cancel_seconds": cancel_seconds,
        "peak_rss_bytes": peak_rss_bytes(),
    }


def workflow_timing(path: Path) -> list[Row]:
    """Time the whole workflow, and its peak memory.

    The time has a limit at 100,000 cells (S11); above that it is reported
    only. The memory has a limit at 1 million cells (WF-N6), and is held to it
    at every size.

    Args:
        path: Fixture file or prepared store.

    Returns:
        A row for the total time, one for the peak memory, and a time and a
        peak for each step, which have no limit.
    """
    from benchmarks.workflow import MOST_SPECTRAL, run_workflow
    from tessellum.data.dataset import open_dataset

    dataset = open_dataset(path)
    n_obs = dataset.n_obs
    dataset.close()
    found = run_workflow(path)
    total = sum(each.seconds for each in found)
    peak = max(each.peak_bytes for each in found) / GIB
    start = "; UMAP starts from PCA" if n_obs > MOST_SPECTRAL else ""
    scope = (
        f"{n_obs:,} cells, 12 steps, each in its own process, defaults but for "
        f"the columns and the second UMAP{start}"
    )
    limit = 600.0 if n_obs <= SIZES["medium"][0] else math.inf
    rows = [
        _row("S11", "workflow_seconds", total, "s", limit, "lower", scope),
        _row("WF-N6", "workflow_peak_memory", peak, "GiB", 16.0, "lower", scope),
    ]
    for each in found:
        gib = each.peak_bytes / GIB
        rows += [
            _row("S11", f"{each.step}_s", each.seconds, "s", math.inf, "lower", scope),
            _row("WF-N6", f"{each.step}_gib", gib, "GiB", math.inf, "lower", scope),
        ]
    for row in rows:
        if math.isinf(row.threshold):  # JSON has no infinity
            row.threshold = row.met = None
    return rows


def _machine() -> dict[str, Any]:
    import psutil

    return {
        "platform": platform.platform(),
        "processor": platform.machine(),
        "python": platform.python_version(),
        "cpus": os.cpu_count(),
        "memory_gib": round(psutil.virtual_memory().total / GIB, 1),
    }


def _commit() -> str:
    try:
        result = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=True,
        )
    except (OSError, subprocess.CalledProcessError):
        return ""
    return result.stdout.strip()


def append_rows(rows: list[Row], report_dir: Path) -> Path:
    """Append rows to today's report, creating it if needed.

    Args:
        rows: Rows to append.
        report_dir: Directory holding reports.

    Returns:
        Path of the report.
    """
    report_dir.mkdir(parents=True, exist_ok=True)
    path = report_dir / f"{dt.date.today().isoformat()}.json"
    existing = json.loads(path.read_text())["rows"] if path.exists() else []
    record = {"rows": existing + [asdict(row) for row in rows]}
    path.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    return path


def run(
    size: str, fixture: Path, n_genes: int, report_dir: Path, *, only: str | None = None
) -> list[Row]:
    """Measure every target on one fixture and append the rows to the report.

    Args:
        size: Fixture size name, recorded in each row.
        fixture: Fixture file.
        n_genes: Number of genes for S3.
        report_dir: Directory holding reports.
        only: ``"rank"`` or ``"workflow"``, to measure that instead of S1 to S4.

    Returns:
        The rows written.
    """
    measures: list[Callable[[], list[Row]]] = (
        [lambda: rank_timing(fixture)]
        if only == "rank"
        else [lambda: workflow_timing(fixture)]
        if only == "workflow"
        else [
            lambda: [s1_first_view(fixture)],
            lambda: [s2_pan_fps(fixture)],
            lambda: [s3_recolour(fixture, n_genes)],
            lambda: s4_backend_memory(fixture),
        ]
    )
    context = {
        "size": size,
        "fixture": str(fixture.relative_to(ROOT))
        if fixture.is_relative_to(ROOT)
        else str(fixture),
        "timestamp": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
        "commit": _commit(),
        "machine": _machine(),
    }
    rows = []
    for measure in measures:
        for row in measure():
            for key, value in context.items():
                setattr(row, key, value)
            rows.append(row)
    append_rows(rows, report_dir)
    return rows


def _print(rows: list[Row]) -> None:
    for row in rows:
        value = "-" if row.value is None else f"{row.value:.3f}"
        verdict = {None: row.status, True: "met", False: "NOT MET"}[row.met]
        limit = "<=" if row.better == "lower" else ">="
        target = "no target"
        if row.threshold is not None:
            target = f"target {limit} {row.threshold:g}"
        print(
            f"{row.target}  {row.metric:<22} {value:>9} {row.unit:<4} "
            f"({target})  {verdict}"
        )


def main(argv: list[str] | None = None) -> int:
    """Run the command line.

    Args:
        argv: Arguments, without the program name.

    Returns:
        Exit status: 0 when the run completed, whether or not targets were met.
    """
    args = sys.argv[1:] if argv is None else argv
    if args[:1] == ["--rank-probe"]:
        print(json.dumps(_rank_probe(Path(args[1]), int(args[2]))))
        return 0

    parser = argparse.ArgumentParser(description="Measure the Phase 1 targets.")
    parser.add_argument("--size", choices=sorted(SIZES), default="small")
    parser.add_argument("--fixture", type=Path, help="default: fixtures/<size>.h5ad")
    parser.add_argument(
        "--genes", type=int, help="genes for S3 (default 20, 5 above medium)"
    )
    parser.add_argument("--report-dir", type=Path, default=REPORT_DIR)
    parser.add_argument(
        "--rank",
        action="store_const",
        const="rank",
        dest="only",
        help="time the exploratory ranking instead",
    )
    parser.add_argument(
        "--workflow",
        action="store_const",
        const="workflow",
        dest="only",
        help="time the whole workflow instead (S11, WF-N6)",
    )
    opts = parser.parse_args(args)

    fixture = (opts.fixture or FIXTURE_DIR / f"{opts.size}.h5ad").resolve()
    if not fixture.exists():
        print(
            f"{fixture} not found. Generate it first:\n"
            f"  uv run python benchmarks/make_fixtures.py --size {opts.size}",
            file=sys.stderr,
        )
        return 2
    n_genes = opts.genes or (20 if SIZES[opts.size][0] <= SIZES["medium"][0] else 5)
    rows = run(opts.size, fixture, n_genes, opts.report_dir, only=opts.only)
    _print(rows)
    print(f"report: {opts.report_dir / (dt.date.today().isoformat() + '.json')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

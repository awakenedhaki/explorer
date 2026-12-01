"""Measure the four Phase 1 speed targets and append them to a report.

=====  ==========================================  =========  ================
ID     Target                                      Threshold  Measured from
=====  ==========================================  =========  ================
S1     First view of a prepared dataset            <= 10 s    P1-07 (stub now)
S2     Frames per second while panning             >= 30      P1-07 (stub now)
S3     Recolour by a gene, 95th percentile         <= 1 s     backend read now
S4     Backend peak memory                         <= 4 GB    backend read now
=====  ==========================================  =========  ================

Until the front end exists, S1 and S2 write rows with ``status: "stub"`` and
no value. S3 times only the backend part of a recolour, reading one gene's
values from the source file with ``anndata`` in backed mode; S4 is the peak
resident memory of a separate process that opens the file and reads 20 genes.
Later steps replace these with the data layer and the browser.

Each run appends one row per target to ``benchmarks/reports/<date>.json``.

Usage::

    uv run python benchmarks/run.py --size small
    uv run python benchmarks/run.py --size large   # after make_fixtures --size large
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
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
        threshold: The target's limit.
        better: ``"lower"`` or ``"higher"``.
        met: Whether ``value`` meets the threshold; ``None`` for a stub.
        status: ``"measured"``; ``"stub"`` until the code it measures exists;
            ``"skipped"`` when the run would exceed the reference laptop.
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
    threshold: float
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
        A stub row until the embedding view exists (P1-07).
    """
    return _row(
        "S1", "first_view", None, "s", 10.0, "lower", "stub until P1-07 (browser)"
    )


def s2_pan_fps(path: Path) -> Row:
    """Frames per second during a scripted 5-second pan.

    Args:
        path: Fixture file.

    Returns:
        A stub row until the embedding view exists (P1-07).
    """
    return _row("S2", "pan_fps", None, "fps", 30.0, "higher", "stub until P1-07")


def _gene_indices(n_vars: int, n_genes: int, seed: int) -> np.ndarray:
    return np.random.default_rng(seed).choice(n_vars, size=n_genes, replace=False)


def read_genes(path: Path, n_genes: int, seed: int = 0) -> list[float]:
    """Read genes one at a time from a backed ``.h5ad`` and time each read.

    Args:
        path: ``.h5ad`` file.
        n_genes: Number of distinct genes to read.
        seed: Seed for choosing the genes.

    Returns:
        Seconds per gene, from request to a dense ``float32`` vector.
    """
    import anndata as ad

    adata = ad.read_h5ad(path, backed="r")
    times = []
    for gene in _gene_indices(adata.n_vars, n_genes, seed):
        start = time.perf_counter()
        column = adata.X[:, int(gene)]
        values = np.asarray(
            column.toarray() if hasattr(column, "toarray") else column, np.float32
        ).ravel()
        times.append(time.perf_counter() - start)
        if values.shape != (adata.n_obs,):
            raise AssertionError(f"gene read returned shape {values.shape}")
    adata.file.close()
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
        f"backend only: one gene from the source .h5ad via anndata backed mode, "
        f"p95 of {n_genes} genes; colouring and drawing arrive in P1-08"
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


def s4_backend_memory(path: Path, n_genes: int = 20) -> Row:
    """Peak memory of a fresh process that opens the file and reads genes.

    Args:
        path: Fixture file.
        n_genes: Number of genes the process reads.

    Returns:
        A measured row, in GiB.
    """
    probe = [sys.executable, __file__, "--memory-probe", str(path), str(n_genes)]
    output = subprocess.run(probe, check=True, capture_output=True, text=True).stdout
    peak = json.loads(output.strip().splitlines()[-1])["peak_rss_bytes"] / GIB
    scope = (
        f"separate process: import, open the source .h5ad backed and read "
        f"{n_genes} genes; the server arrives in P1-05"
    )
    return _row("S4", "backend_peak_memory", peak, "GiB", 4.0, "lower", scope)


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


def run(size: str, fixture: Path, n_genes: int, report_dir: Path) -> list[Row]:
    """Measure every target on one fixture and append the rows to the report.

    Args:
        size: Fixture size name, recorded in each row.
        fixture: Fixture file.
        n_genes: Number of genes for S3.
        report_dir: Directory holding reports.

    Returns:
        The rows written.
    """
    measures: list[Callable[[], Row]] = [
        lambda: s1_first_view(fixture),
        lambda: s2_pan_fps(fixture),
        lambda: s3_recolour(fixture, n_genes),
        lambda: s4_backend_memory(fixture),
    ]
    if SIZES[size][0] > SIZES["medium"][0]:
        # anndata reads a gene from a row-compressed file by loading the whole
        # matrix, about 16 GB at the large size: more than the reference laptop
        # has. The prepared store (P1-04) makes these reads cheap.
        reason = "skipped above medium until the prepared store (P1-04)"
        measures[2:] = [
            lambda: _row(
                "S3", "gene_recolour_p95", None, "s", 1.0, "lower", reason, "skipped"
            ),
            lambda: _row(
                "S4",
                "backend_peak_memory",
                None,
                "GiB",
                4.0,
                "lower",
                reason,
                "skipped",
            ),
        ]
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
        row = measure()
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
        print(
            f"{row.target}  {row.metric:<22} {value:>9} {row.unit:<4} "
            f"(target {limit} {row.threshold:g})  {verdict}"
        )


def main(argv: list[str] | None = None) -> int:
    """Run the command line.

    Args:
        argv: Arguments, without the program name.

    Returns:
        Exit status: 0 when the run completed, whether or not targets were met.
    """
    args = sys.argv[1:] if argv is None else argv
    if args[:1] == ["--memory-probe"]:
        read_genes(Path(args[1]), int(args[2]))
        print(json.dumps({"peak_rss_bytes": peak_rss_bytes()}))
        return 0

    parser = argparse.ArgumentParser(description="Measure the Phase 1 targets.")
    parser.add_argument("--size", choices=sorted(SIZES), default="small")
    parser.add_argument("--fixture", type=Path, help="default: fixtures/<size>.h5ad")
    parser.add_argument(
        "--genes", type=int, help="genes for S3 (default 20, 5 above medium)"
    )
    parser.add_argument("--report-dir", type=Path, default=REPORT_DIR)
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
    rows = run(opts.size, fixture, n_genes, opts.report_dir)
    _print(rows)
    print(f"report: {opts.report_dir / (dt.date.today().isoformat() + '.json')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

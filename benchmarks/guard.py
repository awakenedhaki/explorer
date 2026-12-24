"""Fail when a backend timing on the small fixture is over twice its baseline.

Baselines are kept per platform in ``benchmarks/baselines.json``, because a
continuous-integration machine and a laptop differ by more than the limit.
Where a platform has none, the timings are printed as an entry to commit, and
the check passes.

Usage::

    uv run python benchmarks/guard.py            # check
    uv run python benchmarks/guard.py --update   # record this platform's
"""

from __future__ import annotations

import argparse
import json
import platform
import sys
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "benchmarks" / "fixtures" / "small.h5ad"
BASELINES = ROOT / "benchmarks" / "baselines.json"
LIMIT = 2.0
REPEATS = 7


def platform_key() -> str:
    """Name this kind of machine, for example ``linux-x86_64``."""
    return f"{platform.system()}-{platform.machine()}".lower()


def best_of(fn: Callable[[], object], repeats: int = REPEATS) -> float:
    """Return the fastest of several runs, which other load disturbs least.

    Args:
        fn: What to time.
        repeats: Number of runs.

    Returns:
        Seconds.
    """
    times = []
    for _ in range(repeats):
        start = time.perf_counter()
        fn()
        times.append(time.perf_counter() - start)
    return min(times)


def measure(fixture: Path = FIXTURE) -> dict[str, float]:
    """Time the operations behind the speed targets, on a prepared store.

    Args:
        fixture: The dataset to prepare and time.

    Returns:
        Seconds by name.
    """
    from tessellum.data.dataset import open_dataset
    from tessellum.data.store import write_store
    from tessellum.jobs import JobContext
    from tessellum.selection import select_points
    from tessellum.summaries import expression_summary, rank_genes

    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "small.tessellum.zarr"
        source = open_dataset(fixture)
        started = time.perf_counter()
        write_store(source, path)  # type: ignore[arg-type]
        prepare = time.perf_counter() - started
        source.close()
        ds = open_dataset(path)
        genes = [str(g) for g in ds.var_names()[:50]]
        cells = np.arange(ds.n_obs // 10)
        coords = ds.embedding("X_umap")
        angle = np.linspace(0, 2 * np.pi, 500, endpoint=False)
        lasso = np.column_stack([20 * np.cos(angle), 20 * np.sin(angle)]).tolist()
        timings = {
            "prepare": prepare,
            "open": best_of(lambda: open_dataset(path).obs_names()),
            "read_50_genes": best_of(lambda: [ds.expression(g) for g in genes]),
            "lasso_select": best_of(lambda: select_points(coords, lasso)),
            "summarise_50_genes": best_of(
                lambda: expression_summary(ds, genes, "cluster")
            ),
            "rank_all_genes": best_of(
                lambda: rank_genes(JobContext(), ds, cells, None, None), 3
            ),
        }
        ds.close()
    return timings


def slower(timings: dict[str, float], baseline: dict[str, float]) -> list[str]:
    """List the timings over the limit.

    Args:
        timings: Seconds by name.
        baseline: Baseline seconds by name.

    Returns:
        One message per timing that is over ``LIMIT`` times its baseline, or
        that has no baseline.
    """
    messages = []
    for name, seconds in timings.items():
        if name not in baseline:
            messages.append(f"{name}: no baseline; run with --update")
        elif seconds > LIMIT * baseline[name]:
            messages.append(
                f"{name}: {seconds:.4f} s is over {LIMIT:g} times the baseline "
                f"of {baseline[name]:.4f} s"
            )
    return messages


def main(argv: list[str] | None = None) -> int:
    """Run the command line.

    Args:
        argv: Arguments, without the program name.

    Returns:
        Exit status: 1 when a timing is over the limit.
    """
    parser = argparse.ArgumentParser(description="Check for slower code.")
    parser.add_argument("--update", action="store_true", help="record new baselines")
    parser.add_argument("--baselines", type=Path, default=BASELINES)
    opts = parser.parse_args(argv)

    file: Path = opts.baselines
    baselines = json.loads(file.read_text()) if file.exists() else {}
    key = platform_key()
    timings = {name: round(seconds, 5) for name, seconds in measure().items()}
    entry = json.dumps({key: timings}, indent=2)
    if opts.update:
        baselines[key] = timings
        file.write_text(json.dumps(baselines, indent=2, sort_keys=True) + "\n")
        print(f"recorded {entry}")
        return 0
    print(entry)
    if key not in baselines:
        print(f"::warning::no speed baseline for {key}; add the entry to {file.name}")
        return 0
    problems = slower(timings, baselines[key])
    for problem in problems:
        print(f"::error::{problem}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

"""Run the whole workflow on one dataset, timing each step and its memory.

Each step runs in a process of its own, as in the interface, so a step's time
includes starting Python. Memory is that of the process and those it starts,
sampled with psutil; it is resident memory, so pages the system has compressed
or swapped out are not in it.
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psutil

SAMPLE_SECONDS = 0.05
MOST_SPECTRAL = 250_000
"""Above this many cells UMAP's default start does not fit in a step's memory."""

#: Every step in order, with the parameters that differ from the defaults.
STEPS: list[tuple[str, dict[str, Any]]] = [
    (
        "sample_metadata",
        {"samples": {"file": "donors.csv", "key": "id", "dataset_key": "sample"}},
    ),
    ("qc", {"sample_column": "sample"}),
    ("normalise", {}),
    ("features", {}),
    ("pca", {}),
    ("neighbours", {}),
    ("umap_a", {}),
    ("umap_b", {"min_dist": 0.1}),
    ("clustering", {"sample_column": "sample"}),
    ("markers", {"group_column": "leiden_r1"}),
    ("labels_manual", {}),  # every cluster of leiden_r1 is given a name
    (
        "de",
        {
            "group_column": "cell_label",
            "sample_column": "sample",
            "condition_column": "condition",
            "reference": "control",
            "test": "treated",
        },
    ),
]


@dataclass
class StepTime:
    """What one step took.

    Attributes:
        step: The step's name.
        seconds: From starting its process to its end.
        peak_bytes: Peak resident memory of the process and its children.
    """

    step: str
    seconds: float
    peak_bytes: int


def run_workflow(dataset: Path) -> list[StepTime]:
    """Run every step but regions, which need outlines, in a temporary run.

    UMAP starts from the principal components above ``MOST_SPECTRAL`` cells.

    Args:
        dataset: Dataset file or prepared store.

    Returns:
        What each step took, in order.

    Raises:
        RuntimeError: If a step fails.
    """
    from tessellum.workflow import api

    with tempfile.TemporaryDirectory(prefix="tessellum-bench-") as folder:
        table = Path(folder, "donors.csv")
        rows = [f"s{i + 1},d{i % 3 + 1}" for i in range(6)]
        table.write_text("\n".join(["id,donor", *rows]) + "\n", "utf-8")
        run = api.create_run(dataset, "bench", workspace=folder)
        api.add_table(run, table)
        found = []
        for step, params in STEPS:
            if step == "labels_manual":
                groups = run.column("clustering", "leiden_r1").categories or []
                labels = {str(name): f"type {name}" for name in groups}
                params = {"groups": {"column": "leiden_r1", "labels": labels}}
            if step.startswith("umap") and run.info.n_obs > MOST_SPECTRAL:
                params = {**params, "start": "pca"}
            took = _measure(step, params, run.path)
            print(
                f"{step:16} {took.seconds:8.1f} s {took.peak_bytes / 2**30:6.2f} GiB",
                flush=True,
            )
            found.append(took)
        return found


def _measure(step: str, params: dict[str, Any], run: Path) -> StepTime:
    command = [sys.executable, "-m", "benchmarks.workflow", str(run), step]
    start, peak = time.perf_counter(), 0
    process = psutil.Popen([*command, json.dumps(params)])
    while process.poll() is None:
        peak = max(peak, _resident(process))
        time.sleep(SAMPLE_SECONDS)
    if process.returncode != 0:
        raise RuntimeError(f"{step} ended with status {process.returncode}")
    return StepTime(step, time.perf_counter() - start, peak)


def _resident(process: psutil.Process) -> int:
    total = 0
    try:
        for each in [process, *process.children(recursive=True)]:
            total += each.memory_info().rss
    except psutil.Error:  # one ended since it was listed
        pass
    return total


def _main() -> None:
    parser = argparse.ArgumentParser(description="Run one step of a run.")
    parser.add_argument("run", type=Path)
    parser.add_argument("step")
    parser.add_argument("params", type=json.loads)
    args = parser.parse_args()
    from tessellum.workflow import api

    api.run_step(api.open_run(args.run), args.step, args.params)


if __name__ == "__main__":
    _main()

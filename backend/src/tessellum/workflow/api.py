"""The workflow from Python: what the interface does, without the interface.

    from tessellum.workflow import api

    run = api.create_run("pbmc.tessellum.zarr", "first")
    api.run_step(run, "qc")

Steps run in the current process. Interrupt one (Ctrl+C) to cancel it; it
leaves nothing behind.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

from tessellum.data.dataset import open_dataset
from tessellum.workflow import execute, registry
from tessellum.workflow import run as runs
from tessellum.workflow.run import AnalysisRun, StepRecord
from tessellum.workflow.step import MEMORY_BUDGET

__all__ = ["create_run", "open_run", "run_step"]


def create_run(
    dataset: str | Path,
    name: str,
    *,
    workspace: str | Path | None = None,
    table: str | None = None,
) -> AnalysisRun:
    """Create an empty run of a dataset.

    Args:
        dataset: Path of the dataset, which is only read.
        name: Run name: letters, digits, ``.``, ``-`` and ``_``.
        workspace: Folder for runs; the user data directory when None.
        table: For SpatialData stores with several tables, the one to use.

    Returns:
        The run.

    Raises:
        FileExistsError: If the dataset has a run of that name.
    """
    source = open_dataset(dataset, table=table)
    try:
        folder = None if workspace is None else Path(workspace)
        return runs.create_run(source, name, workspace=folder)
    finally:
        source.close()


def open_run(path: str | Path) -> AnalysisRun:
    """Open a run made here or in the interface.

    Args:
        path: The run's ``.analysis.zarr`` folder.

    Returns:
        The run.
    """
    return runs.open_run(Path(path))


def run_step(
    run: AnalysisRun,
    step: str,
    params: dict[str, Any] | None = None,
    *,
    seed: int = 0,
    memory_budget_bytes: int = MEMORY_BUDGET,
    progress: Callable[[float, str], None] = lambda fraction, message: None,
) -> StepRecord:
    """Run one step and wait for it.

    Args:
        run: The run.
        step: The step's name.
        params: Parameters that differ from their defaults.
        seed: Seed for anything random; it is recorded.
        memory_budget_bytes: Memory to plan for.
        progress: Receives the fraction done and a message.

    Returns:
        The step's record.

    Raises:
        KeyError: If there is no such step.
        ValueError: If a parameter is not valid, an earlier step is missing
            or stale, or the dataset has changed.
    """
    chosen = registry.get_step(step)
    checked = chosen.params.model_validate(params or {})
    dataset = open_dataset(run.info.dataset_path, table=run.info.dataset_table)
    try:
        return execute.execute_step(
            run,
            dataset,
            chosen,
            checked,
            seed=seed,
            memory_budget_bytes=memory_budget_bytes,
            progress=progress,
        )
    finally:
        dataset.close()

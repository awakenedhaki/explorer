"""Run one step to completion, in the current process."""

from __future__ import annotations

import datetime as dt
import shutil
from collections.abc import Callable

from filelock import Timeout

from tessellum.data.dataset import Dataset
from tessellum.workflow.run import (
    AnalysisRun,
    RunBusyError,
    StepRecord,
    StepWriter,
    package_versions,
)
from tessellum.workflow.step import MEMORY_BUDGET, Step, StepContext, StepParams

LOCK_SECONDS = 1.0
"""Opening a run holds its lock for a moment, which must not fail a step."""


def execute_step(
    run: AnalysisRun,
    dataset: Dataset,
    step: Step,
    params: StepParams,
    *,
    seed: int = 0,
    memory_budget_bytes: int = MEMORY_BUDGET,
    progress: Callable[[float, str], None] = lambda fraction, message: None,
) -> StepRecord:
    """Run a step, compute its diagnostic and put its outputs in place.

    Args:
        run: The run to write to.
        dataset: The dataset the run is for.
        step: The step.
        params: Its parameters.
        seed: Seed for anything random.
        memory_budget_bytes: Memory to plan for.
        progress: Receives the fraction done and a message.

    Returns:
        The step's record.

    Raises:
        RunBusyError: If another step is running in this run.
        ValueError: If the dataset is another one, or an input step is missing
            or stale.
    """
    try:
        with run.lock().acquire(timeout=LOCK_SECONDS):
            run.check_dataset(dataset)
            run.clear_unfinished()
            return _execute(
                run, dataset, step, params, seed, memory_budget_bytes, progress
            )
    except Timeout as error:
        raise RunBusyError(f"run {run.name!r}: another step is running") from error


def _execute(
    run: AnalysisRun,
    dataset: Dataset,
    step: Step,
    params: StepParams,
    seed: int,
    memory_budget_bytes: int,
    progress: Callable[[float, str], None],
) -> StepRecord:
    run.input_hashes(step.depends_on)  # refuses missing and stale ones
    started = dt.datetime.now(dt.UTC)
    folder = run.temporary(step.name)
    try:
        out = StepWriter(folder, dataset.n_obs, dataset.n_vars)
        context = StepContext(
            dataset, run, out, seed, memory_budget_bytes, progress, step.name
        )
        step.run(context, params)
        diagnostic = step.diagnostics(run.with_pending(step.name, folder))
        record = StepRecord(
            step=step.name,
            method=str(getattr(params, "method", step.name)),
            parameters=params.model_dump(mode="json"),
            seed=seed,
            memory_budget_bytes=memory_budget_bytes,
            versions=package_versions(),
            started=started,
            finished=dt.datetime.now(dt.UTC),
            inputs=run.input_hashes([*step.depends_on, *sorted(context.inputs)]),
            flags=diagnostic.flags,
        )
        text = record.model_dump_json(indent=2) + "\n"
        (folder / "record.json").write_text(text, "utf-8")
        run.commit(step.name, folder)
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    return record

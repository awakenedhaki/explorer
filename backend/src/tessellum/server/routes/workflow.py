"""Analysis runs and their steps."""

from __future__ import annotations

import datetime as dt
from pathlib import Path
from typing import Annotated, Any, Literal

import numpy as np
from fastapi import APIRouter, Body, Query, Request, Response
from pydantic import BaseModel, Field, ValidationError

from tessellum.server.deps import DatasetDep, RunDep, read
from tessellum.server.routes.summaries import JobStatus, step_status
from tessellum.workflow.jobs import ACTIVE, StepJob, StepRequest, StepRunner
from tessellum.workflow.registry import get_step, steps
from tessellum.workflow.run import (
    AnalysisRun,
    StepRecord,
    StepReview,
    create_run,
    list_runs,
    table_of,
)
from tessellum.workflow.script import run_script
from tessellum.workflow.step import SMALLEST_BUDGET, Check, Flag, Step, StepParams
from tessellum.workflow.steps.markers import (
    EFFECTS,
    Effect,
    Summary,
    marker_table,
    ranked,
)
from tessellum.workflow.tables import check_table, table_columns

router = APIRouter()


class StepInfo(BaseModel):
    """A workflow step: what it needs, and the JSON schema of its parameters.

    ``random`` says whether the seed matters.
    """

    name: str
    title: str
    depends_on: list[str]
    parameters: dict[str, Any]
    random: bool


class RunSummary(BaseModel):
    """One run of the open dataset."""

    name: str
    created: dt.datetime
    path: str


class NewRun(BaseModel):
    """The name of a run to create."""

    name: str


class StepState(BaseModel):
    """How a step stands.

    ``outputs`` says whether there are outputs to show, which there can be
    while the step is ``running`` again or after a rerun ``failed``.
    ``changed_inputs`` is what stale ones read that was made again since: steps,
    and transforms with ``transform:`` before the image's name. ``reviewed`` is
    when its flags were marked as reviewed, and ``unreviewed_inputs`` the steps it
    reads whose flags were not.
    """

    name: str
    status: Literal["not run", "running", "done", "stale", "failed"]
    outputs: Literal["done", "stale"] | None
    changed_inputs: list[str]
    flags: list[Flag]
    reviewed: dt.datetime | None
    unreviewed_inputs: list[str]
    finished: dt.datetime | None
    job: JobStatus | None = Field(description="The step's last job since launch.")


class RunState(BaseModel):
    """A run and the state of every step."""

    name: str
    steps: list[StepState]


class StartStep(BaseModel):
    """Parameters that differ from their defaults, and the seed."""

    params: dict[str, Any] = {}
    seed: int = Field(default=0, ge=0, le=2**32 - 1)
    memory_budget_bytes: int | None = Field(
        default=None, ge=SMALLEST_BUDGET, description="The server's if omitted."
    )


class Diagnostic(BaseModel):
    """What a step's diagnostic shows, and everything it looked at."""

    data: dict[str, Any]
    checks: list[Check]


class Table(BaseModel):
    """A table to keep with the run."""

    name: str = Field(description="File name, ending in .csv or .tsv.")
    text: str


class TableInfo(BaseModel):
    """A table kept with the run, and its columns."""

    name: str
    columns: list[str]


class MarkerRow(BaseModel):
    """One gene in one group, against the other groups. Effect sizes only.

    The effect sizes are the chosen summary; None where it is not finite.
    """

    gene: str
    average_self: float
    average_other: float
    fraction_self: float
    fraction_other: float
    auc: float | None
    cohen: float | None
    mean: float | None
    detected: float | None


@router.get("/workflow/steps")
async def workflow_steps() -> list[StepInfo]:
    """Every step, in order, with what its form needs."""
    return [
        StepInfo(
            name=step.name,
            title=step.title,
            depends_on=list(step.depends_on),
            parameters=step.params.model_json_schema(),
            random=step.random,
        )
        for step in steps().values()
    ]


@router.get("/runs")
async def runs(request: Request, ds: DatasetDep) -> list[RunSummary]:
    """The runs of the open dataset, oldest first."""
    workspace: Path | None = request.app.state.workspace
    paths = await read(request, lambda: list_runs(ds, workspace=workspace))
    return [_summary(AnalysisRun(path)) for path in paths]


@router.post("/runs")
async def new_run(
    request: Request, ds: DatasetDep, body: Annotated[NewRun, Body()]
) -> RunSummary:
    """Create an empty run."""
    workspace: Path | None = request.app.state.workspace
    return _summary(
        await read(request, lambda: create_run(ds, body.name, workspace=workspace))
    )


@router.get("/runs/{run}")
async def run_state(request: Request, run: RunDep) -> RunState:
    """The state of every step of a run."""
    runner: StepRunner = request.app.state.steps
    return await read(request, _run_state, run, runner.latest(run.path))


@router.get("/runs/{run}/script", response_class=Response)
async def script(request: Request, run: RunDep) -> Response:
    """A Python script that repeats the run as a new one."""
    text = await read(request, lambda: run_script(run))
    return Response(text, media_type="text/x-python")


@router.post("/runs/{run}/steps/{step}")
async def start_step(
    request: Request,
    ds: DatasetDep,
    run: RunDep,
    step: str,
    body: Annotated[StartStep, Body()],
) -> JobStatus:
    """Start a step in a worker process; poll ``GET /api/jobs/{id}`` for it."""
    chosen = get_step(step)
    params = _parameters(chosen, body.params)
    run.check_dataset(ds)
    run.input_hashes(chosen.depends_on)  # the worker checks again
    runner: StepRunner = request.app.state.steps
    job = await read(
        request,
        runner.submit,
        StepRequest(
            run=run.path,
            dataset=ds.path,
            step=step,
            params=params.model_dump(mode="json"),
            seed=body.seed,
            memory_budget_bytes=body.memory_budget_bytes
            or request.app.state.step_memory,
            table=table_of(ds),
        ),
    )
    return step_status(job)


@router.get("/runs/{run}/steps/{step}/diagnostics")
async def step_diagnostics(request: Request, run: RunDep, step: str) -> Diagnostic:
    """The diagnostic of a finished step."""
    chosen = get_step(step)
    run.record(step)
    found = await read(request, chosen.diagnostics, run)
    return Diagnostic(data=found.data, checks=found.checks)


@router.get("/runs/{run}/steps/{step}/record")
async def step_record(run: RunDep, step: str) -> StepRecord:
    """How a step's outputs were made."""
    return run.record(step)


@router.put("/runs/{run}/steps/{step}/review")
async def review_step(request: Request, run: RunDep, step: str) -> StepReview:
    """Mark the flags of a step's present results as reviewed."""
    return await read(request, run.save_review, step)


@router.delete("/runs/{run}/steps/{step}/review", status_code=204)
async def delete_review(request: Request, run: RunDep, step: str) -> None:
    """Take the review of a step back."""
    await read(request, run.delete_review, step)


@router.get("/runs/{run}/markers")
async def markers(
    request: Request,
    run: RunDep,
    group: str,
    effect: Effect = "auc",
    summary: Summary = "mean",
    limit: Annotated[int, Query(ge=1, le=1000)] = 50,
) -> list[MarkerRow]:
    """The genes that best mark a group, by one summary of one effect size."""

    def rows() -> list[MarkerRow]:
        table = ranked(marker_table(run, group), effect, summary).head(limit)
        columns = {f"{name}_{summary}": name for name in EFFECTS}
        table = table.rename(columns=columns)[list(MarkerRow.model_fields)]
        finite = table.astype(object).where(
            ~table.isin([np.inf, -np.inf, np.nan]), None
        )
        return [MarkerRow.model_validate(row) for row in finite.to_dict("records")]

    return await read(request, rows)


@router.get("/runs/{run}/markers.csv", response_class=Response)
async def markers_csv(
    request: Request,
    run: RunDep,
    group: str,
    effect: Effect = "auc",
    summary: Summary = "mean",
) -> Response:
    """Every gene and every summary for a group, as a CSV file, sorted.

    The first line, after a ``#``, says what the table is.
    """

    def text() -> str:
        table = ranked(marker_table(run, group), effect, summary)
        column = run.data("markers", "facts")["column"]
        source = " ".join(f"Group {group} of {column}, run {run.name}".split())
        return (
            f"# {source}, against each other group. Effect sizes, not tests.\n"
            f"{table.to_csv(index=False)}"
        )

    return Response(await read(request, text), media_type="text/csv")


@router.get("/runs/{run}/tables")
async def tables(request: Request, run: RunDep) -> list[TableInfo]:
    """The tables kept with the run."""
    return await read(request, lambda: [_table_info(path) for path in run.tables()])


@router.post("/runs/{run}/tables")
async def upload_table(
    request: Request, run: RunDep, body: Annotated[Table, Body()]
) -> TableInfo:
    """Keep a copy of a sample or region table with the run."""
    check_table(body.text, body.name)
    return _table_info(await read(request, run.save_table, body.name, body.text))


def _table_info(path: Path) -> TableInfo:
    return TableInfo(name=path.name, columns=table_columns(path))


def _summary(run: AnalysisRun) -> RunSummary:
    return RunSummary(name=run.name, created=run.info.created, path=str(run.path))


def _run_state(run: AnalysisRun, jobs: dict[str, StepJob]) -> RunState:
    return RunState(
        name=run.name, steps=[_step_state(run, s, jobs.get(s)) for s in steps()]
    )


def _step_state(run: AnalysisRun, step: str, job: StepJob | None) -> StepState:
    # The job is read first: a step that finishes meanwhile shows as running,
    # never as not run.
    state = None if job is None else job.state
    outputs = run.status(step)
    record = None if outputs == "not run" else run.record(step)
    review = None if record is None else run.review(step)
    status: Literal["not run", "running", "done", "stale", "failed"] = outputs
    if state in ACTIVE:
        status = "running"
    elif state == "failed":
        status = "failed"
    return StepState(
        name=step,
        status=status,
        outputs=None if outputs == "not run" else outputs,
        changed_inputs=run.changed_inputs(step) if outputs == "stale" else [],
        flags=[] if record is None else record.flags,
        reviewed=None if review is None else review.reviewed,
        unreviewed_inputs=run.unreviewed_inputs(step, get_step(step).depends_on),
        finished=None if record is None else record.finished,
        job=None if job is None else step_status(job),
    )


def _parameters(step: Step, given: dict[str, Any]) -> StepParams:
    try:
        return step.params.model_validate(given)
    except ValidationError as error:
        problems = [
            f"{'.'.join(map(str, e['loc'])) or step.name}: {e['msg']}"
            for e in error.errors()
        ]
        raise ValueError("; ".join(problems)) from error

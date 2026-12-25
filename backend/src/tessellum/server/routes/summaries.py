"""Selection summaries and the exploratory gene ranking."""

from __future__ import annotations

from typing import Annotated, Literal

import numpy as np
from fastapi import APIRouter, Body, Request
from pydantic import BaseModel, Field

from tessellum.jobs import Job, JobRunner
from tessellum.server.deps import DatasetDep, ViewDep, read
from tessellum.summaries import (
    Composition,
    ExpressionSummary,
    Ranking,
    composition,
    expression_summary,
    rank_genes,
)
from tessellum.workflow.jobs import StepJob, StepRunner

router = APIRouter()
MAX_GENES = 50

Cells = Annotated[list[int], Field(description="Cell indices.")]


class CompositionRequest(BaseModel):
    """Count a selection's cells in each category of a column."""

    column: str
    cells: Cells


class ExpressionRequest(BaseModel):
    """Summarise up to 50 genes across the groups of a categorical column."""

    genes: list[str] = Field(min_length=1, max_length=MAX_GENES)
    group_column: str
    cells: Cells | None = Field(default=None, description="All cells when omitted.")
    layer: str | None = None
    bins: int = Field(default=64, ge=2, le=256)


class RankRequest(BaseModel):
    """Rank genes between selection A and B (every other cell when omitted)."""

    a: Cells
    b: Cells | None = None
    layer: str | None = None


class JobStatus(BaseModel):
    """A job's state and progress.

    ``result`` is set once a ranking is done; ``log`` holds a workflow step's
    last lines.
    """

    id: str
    state: Literal["queued", "running", "done", "failed", "cancelled"]
    progress: float
    message: str
    error: str | None
    result: Ranking | None = None
    log: list[str] = []


def status_of(job: Job) -> JobStatus:
    """Describe a job.

    Args:
        job: The job.

    Returns:
        Its state, progress and, when done, result.
    """
    return JobStatus(
        id=job.id,
        state=job.state,
        progress=job.context.progress,
        message=job.context.message,
        error=job.error,
        result=job.result if job.state == "done" else None,
    )


@router.post("/summaries/composition")
async def summary_composition(
    request: Request, ds: ViewDep, body: Annotated[CompositionRequest, Body()]
) -> Composition:
    """Cells per category, for the selection and for all cells."""
    return await read(request, composition, ds, np.asarray(body.cells), body.column)


@router.post("/summaries/expression")
async def summary_expression(
    request: Request, ds: ViewDep, body: Annotated[ExpressionRequest, Body()]
) -> ExpressionSummary:
    """Mean, fraction above zero and histograms per group and gene."""
    cells = None if body.cells is None else np.asarray(body.cells)
    return await read(
        request,
        expression_summary,
        ds,
        body.genes,
        body.group_column,
        cells,
        body.bins,
        body.layer,
    )


@router.post("/summaries/rank")
async def summary_rank(
    request: Request, ds: DatasetDep, body: Annotated[RankRequest, Body()]
) -> JobStatus:
    """Start an exploratory ranking; poll ``GET /api/jobs/{id}`` for it."""
    runner: JobRunner = request.app.state.jobs
    b = None if body.b is None else np.asarray(body.b)
    job_id = runner.submit(rank_genes, ds, np.asarray(body.a), b, body.layer)
    return status_of(runner.status(job_id))


def step_status(job: StepJob) -> JobStatus:
    """Describe a workflow step's job as any other job.

    Args:
        job: The job.

    Returns:
        Its state, progress and log.
    """
    return JobStatus(
        id=job.id,
        state=job.state,
        progress=job.progress,
        message=job.message,
        error=job.error,
        log=list(job.log),
    )


@router.get("/jobs/{job_id}")
async def job_status(job_id: str, request: Request) -> JobStatus:
    """A job's state, progress and, when done, result."""
    steps: StepRunner = request.app.state.steps
    if job_id in steps:
        return step_status(steps.status(job_id))
    return status_of(request.app.state.jobs.status(job_id))


@router.delete("/jobs/{job_id}")
async def job_cancel(job_id: str, request: Request) -> JobStatus:
    """Ask a job to stop; it is ``cancelled`` once it has."""
    steps: StepRunner = request.app.state.steps
    if job_id in steps:
        return step_status(steps.cancel(job_id))
    return status_of(request.app.state.jobs.cancel(job_id))

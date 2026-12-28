"""What this server offers, and choosing a dataset from its data folder."""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Body, Request, Response
from pydantic import BaseModel, Field

from tessellum.data.dataset import open_dataset
from tessellum.server.catalog import (
    DatasetEntry,
    find_datasets,
    prepare_into,
    ready_store,
    resolve_inside,
)
from tessellum.server.deps import OpenDatasets, read
from tessellum.server.routes.summaries import JobStatus, status_of
from tessellum.session import data_dir

public = APIRouter()
router = APIRouter()


class ServerInfo(BaseModel):
    """What this server offers.

    ``choose`` says whether datasets are chosen from a folder.
    """

    choose: bool
    step_memory_bytes: int


class Readiness(BaseModel):
    """Whether the server can do its work, and what is in the way."""

    ready: bool
    problems: list[str]


class OpenRequest(BaseModel):
    """The dataset to open."""

    path: str = Field(description="Relative to the data folder.")
    prepare: bool = Field(
        default=True,
        description="Prepare it first if needed. Without, it opens as it is: "
        "slower by gene, but with every layer.",
    )
    again: bool = Field(
        default=False,
        description="Prepare it even if there is an up-to-date copy, which is "
        "replaced. Leave it out when opening the dataset after the job.",
    )


class Opened(BaseModel):
    """An open dataset, or the job that prepares it.

    ``dataset`` goes in the ``X-Tessellum-Dataset`` header of every request
    about it. When a ``job`` is given instead, open the dataset again once it
    is done.
    """

    dataset: str | None = None
    job: JobStatus | None = None


@public.get("/ready", responses={503: {"model": Readiness}})
async def ready(request: Request, response: Response) -> Readiness:
    """Whether the data folder is readable and the workspace writable. No token."""
    problems = await read(request, _problems, request.app.state.data_dir)
    if problems:
        response.status_code = 503
    return Readiness(ready=not problems, problems=problems)


@router.get("/server")
async def server_info(request: Request) -> ServerInfo:
    """What this server offers."""
    state = request.app.state
    return ServerInfo(
        choose=state.desktop or state.data_dir is not None,
        step_memory_bytes=state.step_memory,
    )


@router.get("/datasets")
async def datasets(request: Request) -> list[DatasetEntry]:
    """The datasets in the data folder, to a depth of 3."""
    if request.app.state.desktop and request.app.state.data_dir is None:
        return []
    return await read(request, find_datasets, _folder(request), data_dir())


@router.post("/datasets/open")
async def open_from_folder(
    request: Request, body: Annotated[OpenRequest, Body()]
) -> Opened:
    """Open a dataset of the data folder, or start preparing it."""
    folder, state = _folder(request), request.app.state
    opened: OpenDatasets = state.datasets
    if body.prepare:
        path = await read(request, ready_store, folder, data_dir(), body.path)
        if path is None or body.again:
            job_id = state.jobs.submit_once(
                f"prepare {resolve_inside(folder, body.path)}",
                prepare_into,
                folder,
                data_dir(),
                body.path,
                state.step_memory,
            )
            return Opened(job=status_of(state.jobs.status(job_id)))
    else:
        path = resolve_inside(folder, body.path)
    return Opened(
        dataset=await read(request, lambda: opened.add(path, open_dataset(path)))
    )


def _folder(request: Request) -> Path:
    folder: Path | None = request.app.state.data_dir
    if folder is None:
        raise FileNotFoundError("this server was started for one dataset")
    return folder


def _problems(folder: Path | None) -> list[str]:
    # Without paths, since the route needs no token.
    problems = []
    try:
        if folder is not None:
            next(folder.iterdir(), None)
    except OSError:
        problems.append("the data folder cannot be read")
    try:
        data_dir().mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryFile(dir=data_dir()):
            pass
    except OSError:
        problems.append("the workspace cannot be written to")
    return problems

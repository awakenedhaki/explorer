"""Health and dataset description."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Request
from pydantic import BaseModel

from tessellum import __version__
from tessellum.data.dataset import Dataset
from tessellum.server.deps import DatasetDep, ViewDep, read
from tessellum.workflow.overlay import OverlayDataset

public = APIRouter()
router = APIRouter()
desktop = APIRouter(include_in_schema=False)
"""For the desktop app itself, not for the interface."""


class Health(BaseModel):
    """Liveness."""

    status: Literal["ok"]
    version: str


class ColumnModel(BaseModel):
    """One cell metadata column; ``step`` names the workflow step that wrote it."""

    name: str
    kind: Literal["categorical", "continuous", "unsupported"]
    n_categories: int | None = None
    reason: str | None = None
    step: str | None = None


class DatasetInfo(BaseModel):
    """What the open dataset holds, with a run's outputs when one was named.

    ``embedding_steps`` gives the workflow step that wrote an embedding, for
    those the run added.
    """

    name: str
    n_obs: int
    n_vars: int
    checksum: str
    prepared: bool
    columns: list[ColumnModel]
    embeddings: list[str]
    embedding_steps: dict[str, str]
    samples: list[str]
    layers: list[str]


@public.get("/health")
def health() -> Health:
    """Report that the server is up. Needs no token."""
    return Health(status="ok", version=__version__)


@desktop.post("/shutdown", status_code=202)
def shutdown(request: Request, tasks: BackgroundTasks) -> None:
    """Stop the workflow steps, then the server."""
    tasks.add_task(request.app.state.stop)  # once this is answered


def _describe(ds: Dataset, source: Dataset) -> DatasetInfo:
    from tessellum.data.store import PreparedStore

    return DatasetInfo(
        name=ds.path.name,
        n_obs=ds.n_obs,
        n_vars=ds.n_vars,
        checksum=ds.checksum(),
        prepared=isinstance(source, PreparedStore),
        columns=[ColumnModel(**vars(c)) for c in ds.obs_columns()],
        embeddings=ds.embeddings(),
        embedding_steps=(
            ds.embedding_steps() if isinstance(ds, OverlayDataset) else {}
        ),
        samples=ds.samples(),
        layers=ds.layers(),
    )


@router.get("/dataset")
async def dataset_info(
    request: Request, ds: ViewDep, source: DatasetDep
) -> DatasetInfo:
    """Describe the open dataset: counts, columns, embeddings, samples, layers."""
    return await read(request, _describe, ds, source)

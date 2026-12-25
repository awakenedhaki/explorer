"""Health and dataset description."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel

from tessellum import __version__
from tessellum.data.dataset import Dataset
from tessellum.server.deps import DatasetDep, ViewDep, read

public = APIRouter()
router = APIRouter()


class Health(BaseModel):
    """Liveness."""

    status: Literal["ok"]
    version: str


class ColumnModel(BaseModel):
    """One cell metadata column."""

    name: str
    kind: Literal["categorical", "continuous", "unsupported"]
    n_categories: int | None = None
    reason: str | None = None


class DatasetInfo(BaseModel):
    """What the open dataset holds."""

    name: str
    n_obs: int
    n_vars: int
    checksum: str
    prepared: bool
    columns: list[ColumnModel]
    embeddings: list[str]
    samples: list[str]
    layers: list[str]


@public.get("/health")
def health() -> Health:
    """Report that the server is up. Needs no token."""
    return Health(status="ok", version=__version__)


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
        samples=ds.samples(),
        layers=ds.layers(),
    )


@router.get("/dataset")
async def dataset_info(
    request: Request, ds: ViewDep, source: DatasetDep
) -> DatasetInfo:
    """Describe the open dataset: counts, columns, embeddings, samples, layers."""
    return await read(request, _describe, ds, source)

"""Per-cell data: metadata columns, embeddings and spatial coordinates."""

from __future__ import annotations

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel

from explorer.data.dataset import Column
from explorer.server.binary import BINARY_RESPONSE, array_response
from explorer.server.deps import DatasetDep, read

router = APIRouter()


class Categories(BaseModel):
    """Labels of a categorical column, indexed by code; code -1 is missing."""

    name: str
    categories: list[str]


@router.get("/obs/{name}", response_class=Response, responses=BINARY_RESPONSE)
async def obs_column(name: str, request: Request, ds: DatasetDep) -> Response:
    """One cell column: ``int32`` codes (-1 missing) or ``float32`` (NaN missing)."""
    column: Column = await read(request, ds.obs_column, name)
    values = column.codes if column.codes is not None else column.values
    assert values is not None
    return array_response(values, request)


@router.get("/obs/{name}/categories")
async def obs_categories(name: str, request: Request, ds: DatasetDep) -> Categories:
    """The labels of a categorical column, so codes can be named."""
    column: Column = await read(request, ds.obs_column, name)
    if not column.is_categorical:
        raise ValueError(f"{ds.path}: column {name!r} is continuous, not categorical")
    return Categories(name=name, categories=column.categories)


@router.get("/embeddings/{name}", response_class=Response, responses=BINARY_RESPONSE)
async def embedding(name: str, request: Request, ds: DatasetDep) -> Response:
    """An embedding as ``float32``, shape ``(n_obs, 2)``."""
    return array_response(await read(request, ds.embedding, name), request)


@router.get("/spatial/{sample}", response_class=Response, responses=BINARY_RESPONSE)
async def spatial_coords(sample: str, request: Request, ds: DatasetDep) -> Response:
    """A sample's positions as ``float32``, shape ``(n, 2)``, x then y."""
    coords = await read(request, ds.spatial, sample)
    return array_response(coords.coords, request)


@router.get(
    "/spatial/{sample}/indices", response_class=Response, responses=BINARY_RESPONSE
)
async def spatial_indices(sample: str, request: Request, ds: DatasetDep) -> Response:
    """The cell each of a sample's positions belongs to, ``int32``, shape ``(n,)``."""
    coords = await read(request, ds.spatial, sample)
    return array_response(coords.indices, request)

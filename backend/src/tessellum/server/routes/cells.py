"""Per-cell data: metadata columns, embeddings and spatial coordinates."""

from __future__ import annotations

from typing import Literal

import numpy as np
from fastapi import APIRouter, Request, Response
from pydantic import BaseModel

from tessellum.data.dataset import Column, Dataset
from tessellum.data.spatial_info import spatial_info
from tessellum.server.binary import BINARY_RESPONSE, array_response
from tessellum.server.deps import DatasetDep, OpenDep, ViewDep, read

router = APIRouter()


class Categories(BaseModel):
    """Labels of a categorical column, indexed by code, with cell counts.

    ``missing`` counts cells with code -1.
    """

    name: str
    categories: list[str]
    counts: list[int]
    missing: int


class Cell(BaseModel):
    """One cell's identity."""

    index: int
    name: str


@router.get("/obs/{name}", response_class=Response, responses=BINARY_RESPONSE)
async def obs_column(name: str, request: Request, ds: ViewDep) -> Response:
    """One cell column: ``int32`` codes (-1 missing) or ``float32`` (NaN missing)."""
    column: Column = await read(request, ds.obs_column, name)
    values = column.codes if column.codes is not None else column.values
    assert values is not None
    return array_response(values, request)


@router.get("/obs/{name}/categories")
async def obs_categories(name: str, request: Request, ds: ViewDep) -> Categories:
    """The labels of a categorical column, so codes can be named."""
    column: Column = await read(request, ds.obs_column, name)
    if not column.is_categorical:
        raise ValueError(f"{ds.path}: column {name!r} is continuous, not categorical")
    assert column.codes is not None
    counts = np.bincount(column.codes + 1, minlength=len(column.categories) + 1)
    return Categories(
        name=name,
        categories=column.categories,
        counts=[int(c) for c in counts[1:]],
        missing=int(counts[0]),
    )


@router.get("/cells/{index}")
async def cell(index: int, opened: OpenDep) -> Cell:
    """The name of the cell at ``index``, for tooltips."""
    names = opened.obs_names
    if not 0 <= index < len(names):
        raise KeyError(f"no cell {index}; there are {len(names)}")
    return Cell(index=index, name=str(names[index]))


@router.get("/lod", response_class=Response, responses=BINARY_RESPONSE)
async def lod_order(request: Request, ds: DatasetDep) -> Response:
    """Every cell in a seeded random order, ``uint32``; an overview draws the first."""
    return array_response(await read(request, ds.lod_order), request)


@router.get("/embeddings/{name}", response_class=Response, responses=BINARY_RESPONSE)
async def embedding(name: str, request: Request, ds: ViewDep) -> Response:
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


class SampleInfo(BaseModel):
    """How to draw one spatial sample.

    ``bounds`` is ``[x_min, y_min, x_max, y_max]``; ``radius`` is a
    suggested point radius in coordinate units. ``units`` is ``"µm"`` when
    ``microns_per_unit`` is known, otherwise ``"units"``. ``images`` names
    the tissue images that ``/api/images/{sample}`` has, the default first.
    """

    sample: str
    kind: Literal["spots", "bins", "cells"]
    n: int
    bounds: list[float]
    units: Literal["µm", "units"]
    microns_per_unit: float | None
    radius: float
    images: list[str]


def describe_sample(ds: Dataset, sample: str) -> SampleInfo:
    """Describe a sample from its positions and scale factors.

    Args:
        ds: The open dataset.
        sample: A spatial sample name.

    Returns:
        Kind, bounds, units and a suggested radius.
    """
    coords = ds.spatial(sample).coords
    info = spatial_info(coords, ds.scalefactors(sample))
    return SampleInfo(
        sample=sample,
        kind=info.kind,
        n=len(coords),
        bounds=list(info.bounds),
        units="units" if info.microns_per_unit is None else "µm",
        microns_per_unit=info.microns_per_unit,
        radius=info.radius,
        images=ds.images(sample),
    )


@router.get("/spatial/{sample}/info")
async def spatial_sample_info(
    sample: str, request: Request, opened: OpenDep
) -> SampleInfo:
    """A sample's kind, bounds, units and suggested point radius."""
    cache: dict[str, SampleInfo] = opened.samples
    if sample not in cache:
        cache[sample] = await read(request, describe_sample, opened.dataset, sample)
    return cache[sample]

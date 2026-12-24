"""Selecting cells with a drawn polygon."""

from __future__ import annotations

from typing import Annotated, Literal

import numpy as np
from fastapi import APIRouter, Body, Request, Response
from pydantic import BaseModel, Field

from tessellum.data.dataset import Dataset
from tessellum.selection import MAX_VERTICES, select_points
from tessellum.server.binary import BINARY_RESPONSE, array_response
from tessellum.server.deps import DatasetDep, read

router = APIRouter()


class Selection(BaseModel):
    """A polygon drawn in one view, in that view's data coordinates."""

    space: Literal["embedding", "spatial"]
    name: str = Field(description="The embedding, or the spatial sample.")
    polygon: list[Annotated[list[float], Field(min_length=2, max_length=2)]] = Field(
        max_length=MAX_VERTICES, description="Vertices [[x, y], ...], in order."
    )


def select_cells(ds: Dataset, selection: Selection) -> np.ndarray:
    """Return the cells whose points fall inside the polygon.

    Args:
        ds: The open dataset.
        selection: The view, its embedding or sample, and the polygon.

    Returns:
        Sorted, unique ``uint32`` cell indices.
    """
    if selection.space == "embedding":
        cells = select_points(ds.embedding(selection.name), selection.polygon)
    else:
        sample = ds.spatial(selection.name)
        found = select_points(sample.coords, selection.polygon)
        cells = np.unique(sample.indices[found])
    return cells.astype(np.uint32)


@router.post("/select", response_class=Response, responses=BINARY_RESPONSE)
async def select(
    request: Request, ds: DatasetDep, selection: Annotated[Selection, Body()]
) -> Response:
    """Cells inside a polygon, ``uint32``, sorted. Points on the edge count."""
    return array_response(await read(request, select_cells, ds, selection), request)

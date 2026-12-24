"""The saved session, and selection sets as CSV."""

from __future__ import annotations

from typing import Annotated, Any

import numpy as np
from fastapi import APIRouter, Body, HTTPException, Request, Response
from pydantic import BaseModel, Field

from tessellum.data.dataset import Dataset
from tessellum.export import annotations_csv, cell_ids_csv
from tessellum.server.deps import DatasetDep, read
from tessellum.session import (
    MAX_SETS,
    CellSet,
    ChecksumMismatchError,
    Session,
    check_session,
    decode_mask,
    load_session,
    save_session,
)

router = APIRouter()

CSV_RESPONSE: dict[int | str, dict[str, Any]] = {
    200: {
        "content": {"text/csv": {"schema": {"type": "string"}}},
        "description": "CSV text, UTF-8.",
    }
}


class Annotations(BaseModel):
    """Selection sets to write as one boolean column each."""

    sets: list[CellSet] = Field(min_length=1, max_length=MAX_SETS)


def _load(ds: Dataset) -> Session | None:
    return load_session(ds.checksum(), ds.n_obs)


def _save(ds: Dataset, session: Session) -> Session:
    check_session(session, ds.checksum(), ds.n_obs)
    return save_session(session)


@router.get("/session")
async def get_session(request: Request, ds: DatasetDep) -> Session | None:
    """The session last saved for the open dataset; null when there is none."""
    return await read(request, _load, ds)


@router.put("/session", responses={409: {"description": "Another dataset's session."}})
async def put_session(
    request: Request, ds: DatasetDep, session: Annotated[Session, Body()]
) -> Session:
    """Save a session, from the interface or from a session file.

    Returns it with the package version and the time it was saved. Refused with
    both checksums when it belongs to another dataset.
    """
    try:
        return await read(request, _save, ds, session)
    except ChecksumMismatchError as error:
        raise HTTPException(409, str(error)) from error


def _csv(text: str) -> Response:
    return Response(text, media_type="text/csv")


@router.post("/export/cells", response_class=Response, responses=CSV_RESPONSE)
async def export_cells(
    request: Request, ds: DatasetDep, cell_set: Annotated[CellSet, Body()]
) -> Response:
    """One set's cell identifiers as CSV, column ``cell_id``."""
    names: np.ndarray = request.app.state.obs_names
    mask = decode_mask(cell_set.cells, ds.n_obs)
    return _csv(await read(request, cell_ids_csv, names, mask))


@router.post("/export/annotations", response_class=Response, responses=CSV_RESPONSE)
async def export_annotations(
    request: Request, ds: DatasetDep, annotations: Annotated[Annotations, Body()]
) -> Response:
    """Every cell as CSV: ``cell_id``, then TRUE or FALSE for each set."""
    names: np.ndarray = request.app.state.obs_names
    masks: dict[str, np.ndarray] = {}
    for cell_set in annotations.sets:
        if cell_set.name in masks:
            raise ValueError(
                f"two selection sets are named {cell_set.name!r}; rename one to export"
            )
        masks[cell_set.name] = decode_mask(cell_set.cells, ds.n_obs)
    return _csv(await read(request, annotations_csv, names, masks))

"""Results of the differential expression step."""

from __future__ import annotations

from typing import Annotated

import numpy as np
import pandas as pd
from fastapi import APIRouter, Query, Request, Response
from pydantic import BaseModel

from tessellum.server.deps import RunDep, read
from tessellum.workflow.steps.de import de_table, describe, dispersion_table

router = APIRouter()


class DeRow(BaseModel):
    """The test of one gene. None where PyDESeq2 gives no value."""

    gene: str
    base_mean: float
    log2_fold_change: float | None
    lfc_se: float | None
    stat: float | None
    p_value: float | None
    p_adjusted: float | None


class DeGenes(BaseModel):
    """What the MA and dispersion plots show, a value per gene in each list."""

    gene: list[str]
    base_mean: list[float]
    log2_fold_change: list[float | None]
    p_adjusted: list[float | None]
    genewise: list[float | None]
    fitted: list[float | None]
    final: list[float | None]


@router.get("/runs/{run}/de")
async def results(
    request: Request,
    run: RunDep,
    group: str,
    limit: Annotated[int, Query(ge=1, le=1000)] = 50,
) -> list[DeRow]:
    """The genes of one group with the lowest p-values."""

    def rows() -> list[DeRow]:
        table = _finite(de_table(run, group).head(limit))
        return [DeRow.model_validate(row) for row in table.to_dict("records")]

    return await read(request, rows)


@router.get("/runs/{run}/de/genes")
async def genes(request: Request, run: RunDep, group: str) -> DeGenes:
    """Every gene of one group, for its plots."""

    def lists() -> DeGenes:
        table = de_table(run, group).sort_index()
        dispersions = dispersion_table(run, group).drop(columns="gene")
        joined = _finite(table.join(dispersions))
        return DeGenes(**{name: joined[name].tolist() for name in DeGenes.model_fields})

    return await read(request, lists)


@router.get("/runs/{run}/de.csv", response_class=Response)
async def results_csv(request: Request, run: RunDep, group: str) -> Response:
    """Every gene of one group, as a CSV file, by p-value.

    The first lines, each after a ``#``, give the design and the samples.
    """

    def text() -> str:
        table = de_table(run, group).to_csv(index=False)
        return "".join(f"# {line}\n" for line in describe(run, group)) + str(table)

    return Response(await read(request, text), media_type="text/csv")


def _finite(table: pd.DataFrame) -> pd.DataFrame:
    missing = table.isin([np.inf, -np.inf, np.nan])
    return table.astype(object).where(~missing, None)

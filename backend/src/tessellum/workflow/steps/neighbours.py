"""The graph that links each cell to those most like it."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, Literal

import numpy as np
import scipy.sparse as sp
from pydantic import Field
from scipy.sparse.csgraph import connected_components

from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.step import DiagnosticSet, Step, StepContext, StepParams

NAME = "neighbours"
type GraphName = Literal["connectivities", "distances"]
GRAPHS: tuple[GraphName, ...] = ("connectivities", "distances")


class NeighboursParams(StepParams, frozen=True):
    """Parameters of the neighbour graph."""

    n_pcs: int = Field(
        default=30,
        ge=2,
        title="Components to use",
        description="How many principal components to compare cells by. The plot of "
        "variance explained, under Principal components, shows where more add little.",
    )
    n_neighbors: int = Field(
        default=15,
        ge=2,
        le=200,
        title="Neighbours",
        description="Size of each cell's neighbourhood, itself included. Fewer show "
        "finer detail; more show broader structure.",
    )
    metric: Literal["euclidean", "cosine", "correlation", "manhattan"] = Field(
        default="euclidean",
        title="Distance",
        description="How the difference between two cells is measured, for UMAP and "
        "clustering alike. euclidean: straight-line distance. cosine: the angle "
        "between them, whatever their size. correlation: as cosine, after taking away "
        "each cell's own mean. manhattan: the sum of the differences, which a single "
        "component sways less.",
    )


def metric_of(run: AnalysisRun) -> str:
    """Return the distance the ``neighbours`` step compared cells by.

    Args:
        run: A run whose ``neighbours`` step is done.

    Returns:
        The metric; runs made before there was a choice used ``euclidean``.
    """
    return str(run.record(NAME).parameters.get("metric", "euclidean"))


def graph(run: AnalysisRun, name: GraphName) -> sp.csr_matrix:
    """Return a matrix the ``neighbours`` step wrote.

    Args:
        run: A run whose ``neighbours`` step is done.
        name: ``connectivities``, symmetric weights from 0 to 1; or
            ``distances``, from each cell to its own neighbours.

    Returns:
        A row and a column per cell that passed quality control, in the
        dataset's order.
    """
    parts = [
        run.array(NAME, f"{name}_{part}") for part in ("data", "indices", "indptr")
    ]
    n = len(parts[2]) - 1
    return sp.csr_matrix(tuple(parts), (n, n))


def with_graph(run: AnalysisRun) -> Any:
    """Return an AnnData of passing cells with the graph where scanpy reads it.

    Args:
        run: A run whose ``neighbours`` step is done.

    Returns:
        ``X_pca`` in ``obsm``, both matrices in ``obsp`` and the parameters in
        ``uns``; no expression values.
    """
    import anndata as ad

    params = run.record(NAME).parameters
    scores = run.embedding("pca", "X_pca")[run.mask("qc", "qc_pass")]
    data = ad.AnnData(shape=(len(scores), 0), obsm={"X_pca": scores})
    for name in GRAPHS:
        data.obsp[name] = graph(run, name)
    data.uns["neighbors"] = {
        "connectivities_key": "connectivities",
        "distances_key": "distances",
        "params": {
            **params,
            "method": "umap",
            "metric": metric_of(run),
            "use_rep": "X_pca",
        },
    }
    return data


@contextmanager
def _one_thread() -> Iterator[None]:
    """Make scanpy search for neighbours with one thread.

    The graph depends on the number of threads, so it must not follow scanpy's
    default, which is 1 up to version 1.12 and 4 after it.
    """
    import scanpy as sc

    before = sc.settings.n_jobs
    sc.settings.n_jobs = 1
    try:
        yield
    finally:
        sc.settings.n_jobs = before


def _run(context: StepContext, params: NeighboursParams) -> None:
    import anndata as ad
    import scanpy as sc

    run, out = context.run, context.out
    scores = run.embedding("pca", "X_pca")[run.mask("qc", "qc_pass")]
    if params.n_pcs > scores.shape[1]:
        raise ValueError(
            f"{params.n_pcs} components were asked for, but the principal component "
            f"step computed {scores.shape[1]}"
        )
    if params.n_neighbors >= len(scores):
        raise ValueError(
            f"{params.n_neighbors} neighbours need more than {params.n_neighbors} "
            f"cells; {len(scores)} passed quality control"
        )
    context.progress(0.05, "Finding neighbours")
    data = ad.AnnData(shape=(len(scores), 0), obsm={"X_pca": scores})
    with _one_thread():
        sc.pp.neighbors(
            data,
            n_neighbors=params.n_neighbors,
            n_pcs=params.n_pcs,
            use_rep="X_pca",
            metric=params.metric,
            random_state=context.seed,
        )
    context.progress(0.9, "Saving the graph")
    for name in GRAPHS:
        matrix = sp.csr_matrix(data.obsp[name])
        out.uns(f"{name}_data", matrix.data.astype(np.float32))
        out.uns(f"{name}_indices", matrix.indices)
        out.uns(f"{name}_indptr", matrix.indptr)
    weights = sp.csr_matrix(data.obsp["connectivities"])
    pieces, piece_of = connected_components(weights, directed=False)
    out.data(
        "facts",
        {
            "cells": len(scores),
            "metric": params.metric,
            "links": int(weights.nnz // 2),
            "pieces": int(pieces),
            "largest_piece": int(np.bincount(np.asarray(piece_of)).max()),
        },
    )


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    return DiagnosticSet({"facts": run.data(NAME, "facts")})


NEIGHBOURS = Step(
    NAME, "Neighbour graph", NeighboursParams, ("qc", "pca"), _run, _diagnostics
)

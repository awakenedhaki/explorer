"""UMAP: two dimensions that keep neighbouring cells together."""

from __future__ import annotations

from functools import partial
from typing import Literal

import numpy as np
from pydantic import Field

from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.step import Check, DiagnosticSet, Step, StepContext, StepParams
from tessellum.workflow.steps.neighbours import metric_of, with_graph

LABELS = ("a", "b")
"""Each is a step of its own, so that two settings can be compared."""

FLAG = "umap_distances"

SMALL = 50_000
"""Up to this many cells, a spectral start needs under 100 MB."""

BASE_BYTES = 2 << 30
"""Memory for the program, the graph and the layout, whatever the start."""


class UmapParams(StepParams, frozen=True):
    """Parameters of a UMAP."""

    min_dist: float = Field(
        default=0.5,
        ge=0,
        le=10,
        title="Minimum distance",
        description="How close together cells may be drawn. Lower values give tighter "
        "groups.",
    )
    spread: float = Field(
        default=1.0,
        gt=0,
        le=10,
        title="Spread",
        description="How far apart cells are drawn overall. It must be at least the "
        "minimum distance.",
    )
    start: Literal["spectral", "pca"] = Field(
        default="spectral",
        title="Start from",
        description="Where cells are before they are moved. spectral: a layout of the "
        "graph, as scanpy does. pca: the first two principal components, which needs "
        "far less memory for many cells.",
    )


def _run(context: StepContext, params: UmapParams, *, label: str) -> None:
    import scanpy as sc

    if params.min_dist > params.spread:
        raise ValueError("the minimum distance must not be larger than the spread")
    passes = context.run.mask("qc", "qc_pass")
    if params.start == "spectral":
        _check_memory(int(passes.sum()), context.memory_budget_bytes)
    context.progress(0.05, "Reading the graph")
    data = with_graph(context.run)
    context.progress(0.1, "Placing cells; for many cells this takes minutes")
    sc.tl.umap(
        data,
        min_dist=params.min_dist,
        spread=params.spread,
        # As numbers: scanpy 1.13 no longer takes "pca" by name.
        init_pos=data.obsm["X_pca"][:, :2] if params.start == "pca" else "spectral",
        random_state=context.seed,
    )
    context.progress(0.95, "Saving positions")
    placed = np.full((context.dataset.n_obs, 2), np.nan, np.float32)
    placed[passes] = data.obsm["X_umap"]
    context.out.obsm(f"X_umap_{label}", placed)
    facts = {
        "cells": data.n_obs,
        "embedding": f"X_umap_{label}",
        "metric": metric_of(context.run),
    }
    context.out.data("facts", facts)


def _check_memory(n_cells: int, budget: int) -> None:
    """Refuse a spectral start that does not fit.

    umap-learn solves it with a vector of 8-byte numbers per square root of the
    number of cells, each as long as the number of cells.
    """
    needed = int(n_cells**0.5) * n_cells * 8 + BASE_BYTES
    if n_cells > SMALL and needed > budget:
        raise ValueError(
            f"a spectral start for {n_cells:,} cells needs about "
            f"{needed / 2**30:.0f} GB of memory. Start from pca instead, or allow "
            "this step more"
        )


def _diagnostics(run: AnalysisRun, *, label: str) -> DiagnosticSet:
    others = [f"umap_{other}" for other in LABELS if other != label]
    told = {
        flag.code
        for step in others
        if run.status(step) != "not run"
        for flag in run.record(step).flags
    }
    data = {"facts": run.data(f"umap_{label}", "facts")}
    return DiagnosticSet(data, [distances_check(told=FLAG in told)])


def distances_check(*, told: bool) -> Check:
    """Say what a UMAP cannot show.

    Args:
        told: Whether the other UMAP of the run is flagged for it already.

    Returns:
        The check; flagged once in a run is enough.
    """
    message = (
        "Distances between groups in a UMAP are not meaningful, nor are "
        "the sizes of groups. It shows which cells are alike, not how different "
        "the others are."
    )
    if told:
        title = "Distances: the note on the other UMAP holds here too"
        return Check(code=FLAG, title=title, message=message)
    title = "Distances in a UMAP say little"
    return Check(code=FLAG, level="info", title=title, message=message)


UMAPS = tuple(
    Step(
        f"umap_{label}",
        f"UMAP {label.upper()}",
        UmapParams,
        ("qc", "pca", "neighbours"),
        partial(_run, label=label),
        partial(_diagnostics, label=label),
    )
    for label in LABELS
)

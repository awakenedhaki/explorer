"""Clusters of the neighbour graph at several resolutions."""

from __future__ import annotations

import random
from types import SimpleNamespace
from typing import Any, Literal

import numpy as np
import pandas as pd
import scipy.sparse as sp
from pydantic import Field, field_validator

from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.separation import (
    cluster_weights,
    modularity,
    neighbourhood_purity,
)
from tessellum.workflow.step import Check, DiagnosticSet, Step, StepContext, StepParams
from tessellum.workflow.steps.neighbours import graph, metric_of
from tessellum.workflow.steps.sample_metadata import CELL_COLUMN, cell_groups

NAME = "clustering"
MOST_CLUSTERS = 100
"""With more clusters than this, how each pair is linked is not reported."""

CLOSEST_PAIRS = 5
PURITY_BINS = 20
ONE_SAMPLE = 0.8
FEWEST_SAMPLES = 3


class ClusteringParams(StepParams, frozen=True):
    """Parameters of the clustering step."""

    method: Literal["leiden", "louvain"] = Field(
        default="leiden",
        title="Method",
        description="Both look for groups with more links inside than expected by "
        "chance. leiden: also makes sure that each cluster is connected.",
    )
    resolutions: tuple[float, ...] = Field(
        default=(0.25, 0.5, 1.0, 1.5, 2.0),
        min_length=1,
        max_length=10,
        title="Resolution",
        description="Higher values give more, smaller clusters. Each gives a cell "
        "column, such as leiden_r1.",
    )
    n_iterations: int = Field(
        default=2,
        ge=1,
        le=100,
        title="Iterations",
        description="For leiden: times to refine the clusters.",
    )
    sample_column: str | None = Field(
        default=None,
        title="Sample column",
        description="Cell column with the sample, to show which samples each cluster "
        "comes from. It does not change the clusters.",
        json_schema_extra=CELL_COLUMN,
    )
    purity_neighbors: int = Field(
        default=50,
        ge=5,
        le=500,
        title="Neighbours for purity",
        description="Sets how far around a cell to look for cells of other clusters. "
        "It does not change the clusters.",
    )

    @field_validator("resolutions")
    @classmethod
    def _distinct(cls, values: tuple[float, ...]) -> tuple[float, ...]:
        if min(values) <= 0:
            raise ValueError("a resolution must be above 0")
        if len({f"{value:g}" for value in values}) < len(values):
            raise ValueError("each resolution may be given once")
        return values


def _run(context: StepContext, params: ClusteringParams) -> None:
    run, out = context.run, context.out
    passes = run.mask("qc", "qc_pass")
    samples = None
    if params.sample_column is not None:
        samples = cell_groups(context, params.sample_column)
    context.progress(0.02, "Reading the graph")
    links = graph(run, "connectivities")
    names = [f"{params.method}_r{value:g}" for value in params.resolutions]
    labellings = _clusters(context, params, links)
    for name, labels in zip(names, labellings, strict=True):
        codes = np.full(context.dataset.n_obs, -1, np.int32)
        codes[passes] = labels
        categories = pd.Index([str(i) for i in range(labels.max() + 1)])
        out.obs(name, pd.Categorical.from_codes(codes, categories))

    n_pcs = run.record("neighbours").parameters["n_pcs"]
    cells, purities = neighbourhood_purity(
        run.embedding("pca", "X_pca")[passes][:, :n_pcs],
        labellings,
        params.purity_neighbors,
        metric=metric_of(run),
        seed=context.seed,
        progress=lambda done: context.progress(0.5 + 0.45 * done, "Checking purity"),
    )
    context.progress(0.95, "Summarising")
    results = []
    for name, resolution, labels, purity in zip(
        names, params.resolutions, labellings, purities, strict=True
    ):
        result: dict[str, Any] = {"name": name, "resolution": resolution}
        result |= _separation(links, labels)
        result["purity"] = _purity(labels[cells], purity, len(result["sizes"]))
        result["samples"] = None
        if samples is not None:
            pair = labels * len(samples.labels) + samples.codes[passes]
            shape = (len(result["sizes"]), len(samples.labels))
            counts = np.bincount(pair, minlength=shape[0] * shape[1])
            result["samples"] = counts.reshape(shape).tolist()
        results.append(result)
    out.data("results", results)
    out.data(
        "facts",
        {
            "cells": len(labellings[0]),
            "purity_cells": len(cells),
            "purity_neighbors": params.purity_neighbors,
            "samples": None if samples is None else samples.labels,
        },
    )


def _clusters(
    context: StepContext, params: ClusteringParams, links: sp.csr_matrix
) -> list[np.ndarray]:
    """Return the cluster of each cell, for each resolution.

    Leiden gives the labels of ``sc.tl.leiden(flavor="igraph", directed=False)``.
    They depend on igraph being given each link in both directions, as scanpy
    does. Louvain is given each link once, which is quicker.
    """
    import igraph as ig

    pairs = (links if params.method == "leiden" else sp.triu(links)).tocoo()
    weights = pairs.data
    edges = np.column_stack([pairs.row, pairs.col]).astype(np.int64)
    network = ig.Graph(n=links.shape[0], edges=edges, directed=False)
    del edges, pairs
    found = []
    for i, resolution in enumerate(params.resolutions):
        context.progress(
            0.1 + 0.4 * i / len(params.resolutions),
            f"Clustering at resolution {resolution:g}",
        )
        ig.set_random_number_generator(_generator(context.seed))
        try:
            if params.method == "leiden":
                clusters = network.community_leiden(
                    objective_function="modularity",
                    weights=weights,
                    resolution=resolution,
                    n_iterations=params.n_iterations,
                )
            else:
                clusters = network.community_multilevel(
                    weights=weights, resolution=resolution
                )
        finally:
            ig.set_random_number_generator(random)
        found.append(np.array(clusters.membership, np.int64))
    return found


def _generator(seed: int) -> Any:
    """Return random numbers for igraph, the same as scanpy gives it."""
    numbers = np.random.RandomState(seed)
    return SimpleNamespace(
        getrandbits=lambda k: numbers.tomaxint() & ((1 << k) - 1),
        randint=lambda a, b: numbers.randint(a, b + 1),
        random=numbers.random,
        gauss=numbers.normal,
    )


# Diagnostics ------------------------------------------------------------------


def _separation(links: sp.csr_matrix, labels: np.ndarray) -> dict[str, Any]:
    """Return sizes, modularity, and how each pair of clusters is linked."""
    sizes = np.bincount(labels)
    found: dict[str, Any] = {
        "sizes": sizes.tolist(),
        "modularity": modularity(links, labels),
        "ratio": None,
        "closest": [],
    }
    if len(sizes) > MOST_CLUSTERS:
        return found
    weights = cluster_weights(links, labels)
    with np.errstate(divide="ignore", invalid="ignore"):
        ratio = np.log2(weights.observed / weights.expected)
    # None: no links at all.
    found["ratio"] = [[float(v) if np.isfinite(v) else None for v in r] for r in ratio]
    rows, columns = np.triu_indices(len(sizes), 1)
    linked = np.isfinite(ratio[rows, columns])
    rows, columns = rows[linked], columns[linked]
    for i in np.argsort(-ratio[rows, columns], kind="stable")[:CLOSEST_PAIRS]:
        pair = (int(rows[i]), int(columns[i]))
        found["closest"].append({"pair": pair, "ratio": float(ratio[pair])})
    return found


def _purity(labels: np.ndarray, purity: np.ndarray, n: int) -> list[dict[str, Any]]:
    """Return the distribution of purity in each cluster."""
    found = []
    for cluster in range(n):
        values = purity[labels == cluster]
        counts, _ = np.histogram(values, PURITY_BINS, (0, 1))
        quartiles = None
        if len(values) > 0:
            quartiles = np.percentile(values, [25, 50, 75]).tolist()
        found.append(
            {
                "cells": len(values),
                "histogram": counts.tolist(),
                "quartiles": quartiles,
            }
        )
    return found


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    data = {name: run.data(NAME, name) for name in ("results", "facts")}
    return DiagnosticSet(data, sample_checks(data["results"], data["facts"]["samples"]))


def sample_checks(
    results: list[dict[str, Any]], samples: list[str] | None
) -> list[Check]:
    """Say which clusters come mostly from one sample.

    Args:
        results: The step's results, a clustering each.
        samples: Names of the samples; None when none were given.

    Returns:
        One check, or none: with fewer than 3 samples a large share says little.
    """
    if samples is None or len(samples) < FEWEST_SAMPLES:
        return []
    found, largest = [], 0.0
    for result in results:
        counts = np.array(result["samples"])
        share = counts.max(axis=1) / counts.sum(axis=1)
        largest = max(largest, float(share.max()))
        clusters = [
            f"{i} ({share[i]:.0%} {samples[counts[i].argmax()]})"
            for i in np.flatnonzero(share > ONE_SAMPLE)
        ]
        if clusters:
            more = f" and {len(clusters) - 5} more" if len(clusters) > 5 else ""
            found.append(f"{result['name']}: {', '.join(clusters[:5])}{more}")
    if not found:
        return [
            Check(
                code="one_sample_clusters",
                title="No cluster comes mostly from one sample",
                message=f"The largest share of a cluster from one sample is "
                f"{largest:.0%}. Those over {ONE_SAMPLE:.0%} are flagged.",
            )
        ]
    return [
        Check(
            code="one_sample_clusters",
            level="info",
            title="Clusters mostly from one sample",
            message=f"Clusters with over {ONE_SAMPLE:.0%} of cells from one sample. "
            f"{'; '.join(found)}. This can be a technical artefact, or real biology.",
        )
    ]


CLUSTERING = Step(
    NAME,
    "Clustering",
    ClusteringParams,
    ("qc", "pca", "neighbours"),
    _run,
    _diagnostics,
)

"""Reference values from R, and the inputs they were computed from.

``benchmarks/r_reference`` holds both; ``make_reference.R`` there lists every
argument used. Give the same inputs to this package's diagnostics and compare.
"""

import json
from functools import cache
from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import scipy.sparse as sp

from benchmarks.r_reference.export_inputs import FIXTURE, HERE, log_normalise

INPUTS, OUTPUTS = HERE / "inputs", HERE / "out"
EFFECTS = ("logFC.cohen", "AUC", "logFC.detected")

MODULARITY_RTOL = 1e-6
"""Relative tolerance for modularity and edge weights."""
EFFECT_ATOL = 1e-4
"""Absolute tolerance for marker effect sizes and neighbourhood purity."""


@cache
def _table(path: Path) -> pd.DataFrame:
    return pd.read_csv(path)


def clusters() -> np.ndarray:
    """Return the cluster of each cell, from 1."""
    return _table(INPUTS / "clusters.csv.gz")["cluster"].to_numpy()


def pca() -> np.ndarray:
    """Return the coordinates given to ``bluster::neighborPurity``."""
    return _table(INPUTS / "pca.csv.gz").to_numpy()


def graph() -> sp.csr_matrix:
    """Return the weighted neighbour graph, symmetric, without self-edges."""
    edges, n = _table(INPUTS / "graph.csv.gz"), len(clusters())
    at = (edges["from"] - 1, edges["to"] - 1)
    upper = sp.csr_matrix((edges["weight"], at), shape=(n, n))
    return sp.csr_matrix(upper + upper.T)


def logcounts() -> ad.AnnData:
    """Return the values given to ``scran::scoreMarkers``, cells by genes."""
    adata = ad.read_h5ad(FIXTURE)
    logged = log_normalise(sp.csr_matrix(adata.X))
    return ad.AnnData(logged, obs=adata.obs[[]], var=adata.var[[]])


def markers() -> pd.DataFrame:
    """Return ``scoreMarkers`` summaries, a row per cluster and gene."""
    return _table(OUTPUTS / "markers.csv.gz").set_index(["cluster", "gene"])


def marker_pairs() -> pd.DataFrame:
    """Return effect sizes per ordered pair of clusters, for every tenth gene."""
    keys = ["cluster", "other", "gene"]
    return _table(OUTPUTS / "marker_pairs.csv.gz").set_index(keys)


def purity() -> pd.DataFrame:
    """Return ``neighborPurity`` with ``k = 50``, weighted, a row per cell."""
    return _table(OUTPUTS / "purity.csv.gz").set_index("cell")


def pairwise_modularity() -> pd.DataFrame:
    """Return ``pairwiseModularity``: ratio, observed and expected weights."""
    table = _table(OUTPUTS / "pairwise_modularity.csv.gz")
    return table.set_index(["cluster", "other"])


def modularity() -> float:
    """Return ``igraph::modularity`` of the graph and clusters."""
    return float(_table(OUTPUTS / "modularity.csv.gz")["modularity"].iloc[0])


def parameters() -> dict[str, float]:
    """Return the parameters the inputs were made with."""
    record = json.loads((INPUTS / "parameters.json").read_text("utf-8"))
    return dict(record["parameters"])


def assert_modularity_close(actual: object, expected: object) -> None:
    """Compare modularity or edge weights, to ``MODULARITY_RTOL``."""
    np.testing.assert_allclose(actual, expected, rtol=MODULARITY_RTOL, atol=1e-12)


def assert_effects_close(actual: object, expected: object) -> None:
    """Compare effect sizes or purity, to ``EFFECT_ATOL``."""
    np.testing.assert_allclose(actual, expected, rtol=0, atol=EFFECT_ATOL)

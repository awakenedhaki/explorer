"""How well separated clusters are, as the R package ``bluster`` measures it."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass

import numpy as np
import scipy.sparse as sp

EXACT_CELLS = 200_000
"""Up to this many cells, purity is computed for every one."""

SAMPLED_CELLS = 50_000
"""Cells to compute purity for when there are more; still against all of them."""

QUERIES = 1_000
"""Cells whose neighbours are found at a time."""

DISTANCE_MARGIN = 1e-9
"""Share added to the distance, so that rounding leaves no neighbour out."""


@dataclass(frozen=True)
class Weights:
    """Edge weight within and between clusters, each edge counted once.

    Attributes:
        observed: Symmetric; the diagonal is within a cluster.
        expected: What random links would give, for cells with the same totals.
    """

    observed: np.ndarray
    expected: np.ndarray


def modularity(graph: sp.csr_matrix, labels: np.ndarray) -> float:
    """Return the modularity of clusters, at resolution 1.

    Args:
        graph: Symmetric weights without self-links.
        labels: The cluster of each cell, from 0.

    Returns:
        The share of weight within clusters, less that expected by chance.
    """
    links = graph.tocoo()
    weight = links.data.astype(np.float64)
    within = weight[labels[links.row] == labels[links.col]].sum()
    share = np.bincount(labels[links.row], weight) / weight.sum()
    return float(within / weight.sum() - (share**2).sum())


def cluster_weights(graph: sp.csr_matrix, labels: np.ndarray) -> Weights:
    """Return what ``bluster::pairwiseModularity`` compares.

    Args:
        graph: Symmetric weights without self-links.
        labels: The cluster of each cell, from 0, none empty.

    Returns:
        Observed and expected weights. ``observed / expected`` is the ratio
        that function gives with ``as.ratio = TRUE``.
    """
    n = int(labels.max()) + 1
    links = graph.tocoo()
    pair = labels[links.row].astype(np.int64) * n + labels[links.col]
    weight = links.data.astype(np.float64)
    observed = np.bincount(pair, weight, n * n).reshape(n, n)
    # The matrix holds each edge twice; within a cluster both are counted.
    observed[np.diag_indices(n)] /= 2
    total = np.triu(observed).sum()
    share = observed.sum(axis=1) + np.diag(observed)
    share /= share.sum()
    expected = 2 * np.outer(share, share) * total
    expected[np.diag_indices(n)] /= 2
    return Weights(observed, expected)


def neighbourhood_purity(
    points: np.ndarray,
    labellings: Sequence[np.ndarray],
    k: int,
    *,
    metric: str = "euclidean",
    seed: int = 0,
    progress: Callable[[float], None] = lambda done: None,
) -> tuple[np.ndarray, list[np.ndarray]]:
    """Return ``bluster::neighborPurity`` with ``weighted = TRUE``.

    A cell's neighbourhood is every cell, itself included, within the median
    distance to the ``k``th neighbour. Purity is the share of it in the cell's
    own cluster, when every cluster has the same total weight. Neighbours are
    exact. ``bluster`` has the Euclidean distance only.

    Args:
        points: Coordinates, a row per cell.
        labellings: For each clustering, the cluster of each cell, from 0.
        k: Neighbours that set the distance.
        metric: ``euclidean``, ``cosine``, ``correlation`` or ``manhattan``.
        seed: Seed of the sample taken when there are over ``EXACT_CELLS``.
        progress: Told the fraction done.

    Returns:
        The cells measured, in order; and their purity for each clustering.
    """
    from sklearn.neighbors import NearestNeighbors

    n = len(points)
    cells = np.arange(n)
    if n > EXACT_CELLS:
        chosen = np.random.default_rng(seed).choice(n, SAMPLED_CELLS, replace=False)
        cells = np.sort(chosen)
    points = points.astype(np.float64)
    if metric in ("cosine", "correlation"):
        points = _directions(points, centred=metric == "correlation")
        metric = "euclidean"
    search = NearestNeighbors(algorithm="brute", metric=metric).fit(points)
    groups = [cells[at : at + QUERIES] for at in range(0, len(cells), QUERIES)]
    furthest = []
    for i, group in enumerate(groups):
        progress(i / len(groups) / 2)
        # The nearest is the cell itself.
        distances, _ = search.kneighbors(points[group], n_neighbors=min(k + 1, n))
        furthest.append(distances[:, -1])
    radius = float(np.median(np.concatenate(furthest))) * (1 + DISTANCE_MARGIN)

    weights = [1 / np.bincount(labels)[labels] for labels in labellings]
    found: list[list[np.ndarray]] = [[] for _ in labellings]
    for i, group in enumerate(groups):
        progress(0.5 + i / len(groups) / 2)
        near = search.radius_neighbors(points[group], radius, return_distance=False)
        row = np.repeat(np.arange(len(group)), [len(cell) for cell in near])
        other = np.concatenate(near)
        for labels, weight, purity in zip(labellings, weights, found, strict=True):
            own = labels[other] == labels[group][row]
            inside = np.bincount(row, weight[other] * own, len(group))
            purity.append(inside / np.bincount(row, weight[other], len(group)))
    return cells, [np.concatenate(purity) for purity in found]


def _directions(points: np.ndarray, *, centred: bool) -> np.ndarray:
    """Return points at distance 1 from the origin.

    The straight-line distance between them puts cells in the same order as the
    cosine distance or, when centred, the correlation distance.
    """
    if centred:
        points = points - points.mean(axis=1, keepdims=True)
    lengths = np.linalg.norm(points, axis=1, keepdims=True)
    # A cell at the origin has no direction, and stays there.
    scaled: np.ndarray = points / np.where(lengths > 0, lengths, 1)
    return scaled

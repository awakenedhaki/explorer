"""Effect sizes between groups of cells, defined as in ``scran::scoreMarkers``.

Clusters are found in the same data, so p-values between them would mean
nothing. There are none here.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from functools import cache
from typing import Any

import numpy as np
from scipy.stats import rankdata

SUMMARIES = ("mean", "min", "median", "max", "rank")
"""How a gene's comparisons with every other group are summarised."""


@dataclass(frozen=True)
class GroupStats:
    """What is known of each gene in each group, enough for all but the AUC.

    Attributes:
        cells: Cells per group.
        total: Sum of the values, groups by genes.
        squares: Sum of their squares, groups by genes.
        detected: Cells with a value above zero, groups by genes.
    """

    cells: np.ndarray
    total: np.ndarray
    squares: np.ndarray
    detected: np.ndarray

    @property
    def mean(self) -> np.ndarray:
        """Mean value, groups by genes."""
        return np.asarray(self.total / self.cells[:, None])

    @property
    def variance(self) -> np.ndarray:
        """Sample variance, groups by genes. Groups need at least 2 cells."""
        cells = self.cells[:, None]
        spread = self.squares - self.total**2 / cells
        return np.asarray(np.maximum(spread, 0) / (cells - 1))

    @property
    def fraction(self) -> np.ndarray:
        """Fraction of cells above zero, groups by genes."""
        return np.asarray(self.detected / self.cells[:, None])


def cohens_d(mean: np.ndarray, variance: np.ndarray, group: int) -> np.ndarray:
    """Return the difference in mean in units of standard deviation.

    The variance is the plain average of the two groups', whatever their sizes.

    Args:
        mean: Groups by genes.
        variance: Groups by genes.
        group: The group compared with each other one.

    Returns:
        Other groups, in order, by genes. 0 where the means are equal, and
        infinite where they differ but neither group varies.
    """
    difference = _against(mean, group, np.subtract)
    pooled = _against(variance, group, np.add) / 2
    with np.errstate(divide="ignore", invalid="ignore"):
        found = difference / np.sqrt(pooled)
    return np.where(difference == 0, 0.0, found)


def mean_difference(mean: np.ndarray, group: int) -> np.ndarray:
    """Return the difference in mean.

    Args:
        mean: Groups by genes.
        group: The group compared with each other one.

    Returns:
        Other groups, in order, by genes.
    """
    return _against(mean, group, np.subtract)


def detected_change(detected: np.ndarray, cells: np.ndarray, group: int) -> np.ndarray:
    """Return the log2 fold change in the fraction of cells detected.

    A pseudocount, larger for the larger group, keeps it finite, and at 0 for
    genes that neither group detects.

    Args:
        detected: Cells above zero, groups by genes.
        cells: Cells per group.
        group: The group compared with each other one.

    Returns:
        Other groups, in order, by genes.
    """
    others = np.delete(np.arange(len(cells)), group)
    smaller = np.minimum(cells[group], cells[others])[:, None]

    def fraction(groups: Any) -> np.ndarray:
        n = cells[groups]
        n = n[:, None] if np.ndim(n) else n
        pseudo = n / smaller
        return np.asarray((detected[groups] + pseudo) / (n + 2 * pseudo))

    return np.asarray(np.log2(fraction(group) / fraction(others)))


def _against(values: np.ndarray, group: int, combine: Callable[..., Any]) -> np.ndarray:
    return np.asarray(combine(values[group], np.delete(values, group, axis=0)))


def summarise(effects: np.ndarray) -> np.ndarray:
    """Summarise each gene's effect sizes over the other groups.

    Args:
        effects: Other groups by genes.

    Returns:
        ``SUMMARIES`` by genes. The rank is the best that the gene has in any
        comparison: genes ranked 1 to 5 are the top 5 of each comparison.
    """
    # Some genes are tied exactly, such as those that a single cell expresses.
    # Rounding keeps errors in the last digits from putting them in an order.
    ranks = rankdata(-np.round(effects, 10), method="min", axis=1).min(axis=0)
    with np.errstate(invalid="ignore"):  # infinite in both directions
        middle = [effects.mean(0), effects.min(0), np.median(effects, 0)]
        return np.stack([*middle, effects.max(0), ranks])


# The AUC ----------------------------------------------------------------------


def pair_index(first: int, second: int, n: int) -> int:
    """Return where ``count_above`` puts a pair of groups.

    Args:
        first: The lower group.
        second: The higher group.
        n: Groups.

    Returns:
        Position among the pairs (0, 1), (0, 2), ... (1, 2), ...
    """
    return first * (2 * n - first - 1) // 2 + second - first - 1


def auc(wins: np.ndarray, cells: np.ndarray, group: int) -> np.ndarray:
    """Return the chance that a cell of one group exceeds a cell of another.

    Ties count one half.

    Args:
        wins: What ``count_above`` found, pairs by genes.
        cells: Cells per group that it was given.
        group: The group compared with each other one.

    Returns:
        Other groups, in order, by genes.
    """
    n, found = len(cells), []
    for other in range(n):
        if other == group:
            continue
        pair = wins[pair_index(min(group, other), max(group, other), n)]
        share = pair / (2 * int(cells[group]) * int(cells[other]))
        found.append(share if group < other else 1 - share)
    return np.stack(found)


def count_above(
    starts: np.ndarray, groups: np.ndarray, values: np.ndarray, cells: np.ndarray
) -> np.ndarray:
    """Count, for each pair of groups, how often a cell of the first is higher.

    Args:
        starts: Where each gene's values start, and the end of the last.
        groups: Group of each value.
        values: Values above zero, by gene. Every other cell has zero.
        cells: Cells per group.

    Returns:
        ``uint32``, genes by pairs, in the order of ``pair_index``: 2 for each
        higher cell and 1 for each tie.
    """
    counts: np.ndarray = _kernel()(
        starts.astype(np.int64),
        groups.astype(np.int64),
        values.astype(np.float64),
        cells.astype(np.int64),
    )
    return counts


@cache
def _kernel() -> Callable[..., Any]:
    """Compile the kernel, once, when it is first needed."""
    import numba

    return numba.njit(nogil=True)(_count_above)


def _count_above(
    starts: np.ndarray, groups: np.ndarray, values: np.ndarray, cells: np.ndarray
) -> np.ndarray:  # pragma: no cover - compiled
    n = len(cells)
    out = np.empty((len(starts) - 1, n * (n - 1) // 2), np.uint32)
    for gene in range(len(starts) - 1):
        start, end = starts[gene], starts[gene + 1]
        order = start + np.argsort(values[start:end])
        # Cells lower than the present value: at first, those with zero.
        below = cells.copy()
        for at in range(start, end):
            below[groups[at]] -= 1
        wins = np.empty((n, n), np.int64)
        for i in range(n):
            for j in range(n):
                wins[i, j] = below[i] * below[j]
        first = 0
        while first < len(order):
            last = first
            tied = np.zeros(n, np.int64)
            while last < len(order) and values[order[last]] == values[order[first]]:
                tied[groups[order[last]]] += 1
                last += 1
            for i in range(n):
                if tied[i] > 0:
                    for j in range(n):
                        wins[i, j] += tied[i] * (2 * below[j] + tied[j])
            below += tied
            first = last
        pair = 0
        for i in range(n):
            for j in range(i + 1, n):
                out[gene, pair] = wins[i, j]
                pair += 1
    return out

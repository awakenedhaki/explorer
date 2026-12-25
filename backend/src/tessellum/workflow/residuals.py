"""Analytic Pearson residuals of counts (Lause et al., 2021), as scanpy has them.

The expected count of a cell and gene is ``cell total * gene total / total``,
and the variance around it is that of a negative binomial with ``theta``.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

import numpy as np

from tessellum.data.dataset import Dataset
from tessellum.workflow.matrix import Passing, passing_blocks

ZERO_BLOCK = 1 << 22
"""Residuals of zero counts computed at a time."""


@dataclass(frozen=True)
class Totals:
    """Sums of the counts of passing cells and genes.

    Attributes:
        cells: Counts of each cell; 0 for cells left out.
        detected: Genes detected in each cell.
        genes: Counts per group of cells and gene.
        group_cells: Passing cells in each group.
    """

    cells: np.ndarray
    detected: np.ndarray
    genes: np.ndarray
    group_cells: np.ndarray


def sum_counts(
    dataset: Dataset,
    kept: Passing,
    codes: np.ndarray,
    entries: int,
    progress: Callable[[float], None],
) -> Totals:
    """Sum the counts of passing cells and genes in one pass.

    Args:
        dataset: The source.
        kept: What passed quality control.
        codes: The group of each cell.
        entries: Stored values to read at a time.
        progress: Told the fraction done.

    Returns:
        The totals.
    """
    n_groups = int(codes.max()) + 1
    cells, detected = np.zeros(dataset.n_obs), np.zeros(dataset.n_obs)
    genes = np.zeros(n_groups * dataset.n_vars)
    for done, block in passing_blocks(dataset, kept, entries):
        progress(done)
        cells += np.bincount(block.cells, block.values, dataset.n_obs)
        detected += np.bincount(block.cells, minlength=dataset.n_obs)
        flat = codes[block.cells] * dataset.n_vars + block.genes
        genes += np.bincount(flat, block.values, len(genes))
    return Totals(
        cells,
        detected,
        genes.reshape(n_groups, dataset.n_vars),
        np.bincount(codes[kept.cells], minlength=n_groups),
    )


def residuals(
    counts: np.ndarray, expected: np.ndarray, theta: float, clip: float
) -> np.ndarray:
    """Return the Pearson residuals of counts.

    Args:
        counts: Observed counts.
        expected: Expected counts, of a shape that broadcasts with them.
        theta: Overdispersion; larger is closer to Poisson.
        clip: Largest absolute residual.

    Returns:
        The residuals; 0 where nothing is expected.
    """
    spread = np.sqrt(expected + expected**2 / theta)
    found = np.divide(
        counts - expected, spread, out=np.zeros(spread.shape), where=spread > 0
    )
    limited: np.ndarray = np.clip(found, -clip, clip)
    return limited


def residual_variances(
    dataset: Dataset,
    kept: Passing,
    codes: np.ndarray,
    totals: Totals,
    theta: float,
    clip: float,
    entries: int,
    progress: Callable[[float], None],
) -> np.ndarray:
    """Return the variance of each gene's residuals within each group of cells.

    The residuals are never held. A zero count's residual depends only on the
    totals of its gene and cell, so cells with the same total are summed
    together, as if every count were 0. One pass over the stored counts then
    corrects those sums. This is exact, not an approximation.

    Args:
        dataset: The source.
        kept: What passed quality control.
        codes: The group of each cell.
        totals: What ``sum_counts`` returned for the same groups.
        theta: Overdispersion.
        clip: Largest absolute residual.
        entries: Stored values to read at a time.
        progress: Told the fraction done.

    Returns:
        A row per group and a column per gene of the dataset; 0 for genes
        without counts.
    """
    n_groups, n_vars = totals.genes.shape
    group_totals = totals.genes.sum(axis=1)
    first, second = np.zeros((n_groups, n_vars)), np.zeros((n_groups, n_vars))
    for group in range(n_groups):
        if group_totals[group] == 0:
            continue
        cells = totals.cells[kept.cells & (codes == group)]
        sizes, times = np.unique(cells, return_counts=True)
        genes = np.flatnonzero(totals.genes[group])
        for some in np.array_split(genes, len(genes) * len(sizes) // ZERO_BLOCK + 1):
            share = totals.genes[group, some] / group_totals[group]
            zeros = residuals(np.zeros(1), np.outer(share, sizes), theta, clip)
            first[group, some] = zeros @ times
            second[group, some] = zeros**2 @ times

    shape, gene_totals = (n_groups, n_vars), totals.genes.ravel()
    for done, block in passing_blocks(dataset, kept, entries):
        progress(done)
        groups = codes[block.cells]
        flat = groups * n_vars + block.genes
        expected = totals.cells[block.cells] * gene_totals[flat] / group_totals[groups]
        seen = residuals(block.values, expected, theta, clip)
        as_zero = residuals(np.zeros(1), expected, theta, clip)
        change = np.bincount(flat, seen - as_zero, n_groups * n_vars)
        first += change.reshape(shape)
        change = np.bincount(flat, seen**2 - as_zero**2, n_groups * n_vars)
        second += change.reshape(shape)
    n = totals.group_cells[:, None]
    variances: np.ndarray = np.maximum(second / n - (first / n) ** 2, 0)
    return variances

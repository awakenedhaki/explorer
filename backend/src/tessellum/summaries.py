"""Descriptive summaries of selections, and an exploratory gene ranking.

Nothing here is a statistical test. Cells are not independent replicates,
so the ranking reports effect sizes only: differences in mean and in the
fraction of cells detected, and the AUC. It never reports p-values.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

import numpy as np

from tessellum.data.anndata_reader import AnnDataReader
from tessellum.data.dataset import Dataset
from tessellum.data.store import PreparedStore
from tessellum.jobs import JobContext

logger = logging.getLogger(__name__)

RANK_BLOCK = 256
"""Genes read together."""

RANK_THREADS = 4
"""Parts of each block ranked at once; numpy's sort releases the GIL."""

CAVEAT = (
    "Exploratory ranking. Cells are not independent replicates, so these "
    "numbers are not evidence of differential expression."
)


@dataclass(frozen=True)
class Composition:
    """Cells per category, for a selection and for all cells.

    ``missing`` counts cells without a category, last in each list.
    """

    column: str
    categories: list[str]
    selected: list[int]
    total: list[int]
    selected_missing: int
    total_missing: int


def composition(dataset: Dataset, indices: np.ndarray, column: str) -> Composition:
    """Count a selection's cells in each category of a column.

    Args:
        dataset: The open dataset.
        indices: Selected cell indices.
        column: A categorical cell column.

    Returns:
        Counts for the selection and for all cells.

    Raises:
        ValueError: If the column is not categorical.
    """
    col = dataset.obs_column(column)
    if col.codes is None:
        raise ValueError(f"column {column!r} is continuous, not categorical")
    n = len(col.categories)
    total = np.bincount(col.codes + 1, minlength=n + 1)
    selected = np.bincount(
        col.codes[_check_cells(indices, dataset.n_obs)] + 1, minlength=n + 1
    )
    return Composition(
        column=column,
        categories=list(col.categories),
        selected=[int(c) for c in selected[1:]],
        total=[int(c) for c in total[1:]],
        selected_missing=int(selected[0]),
        total_missing=int(total[0]),
    )


@dataclass(frozen=True)
class ExpressionSummary:
    """Per group and gene: cells, mean, fraction above zero and a histogram.

    Arrays are indexed ``[group][gene]``; ``counts`` adds a bin axis, and
    ``edges[gene]`` are the bin edges that gene's histograms share.
    """

    groups: list[str]
    genes: list[str]
    layer: str | None
    n_cells: list[int]
    mean: list[list[float]]
    fraction: list[list[float]]
    edges: list[list[float]]
    counts: list[list[list[int]]]


def expression_summary(
    dataset: Dataset,
    genes: list[str],
    group_column: str,
    indices: np.ndarray | None = None,
    bins: int = 64,
    layer: str | None = None,
) -> ExpressionSummary:
    """Summarise genes across the groups of a categorical column.

    Groups with no cells (after restricting to ``indices``) are left out;
    cells with no category are not summarised.

    Args:
        dataset: The open dataset.
        genes: Gene names.
        group_column: A categorical cell column.
        indices: Cells to include; all when None.
        bins: Histogram bins, shared by all groups for a gene.
        layer: Expression layer; the main matrix when None.

    Returns:
        The summary.

    Raises:
        ValueError: If the column is not categorical.
    """
    col = dataset.obs_column(group_column)
    if col.codes is None:
        raise ValueError(f"column {group_column!r} is continuous, not categorical")
    cells = (
        np.arange(dataset.n_obs)
        if indices is None
        else _check_cells(indices, dataset.n_obs)
    )
    codes = col.codes[cells]
    present = [g for g in range(len(col.categories)) if np.any(codes == g)]
    members = [cells[codes == g] for g in present]
    mean = [[0.0] * len(genes) for _ in present]
    fraction = [[0.0] * len(genes) for _ in present]
    counts = [[[0] * bins for _ in genes] for _ in present]
    edges: list[list[float]] = []
    for j, gene in enumerate(genes):
        values = dataset.expression(gene, layer)
        kept = values[cells[codes >= 0]]
        low = float(kept.min()) if len(kept) else 0.0
        high = float(kept.max()) if len(kept) else 1.0
        gene_edges = np.linspace(low, high if high > low else low + 1.0, bins + 1)
        edges.append(gene_edges.tolist())
        for i, rows in enumerate(members):
            v = values[rows].astype(np.float64)
            mean[i][j] = float(v.mean())
            fraction[i][j] = float(np.count_nonzero(v > 0) / len(v))
            counts[i][j] = np.histogram(v, gene_edges)[0].astype(int).tolist()
    return ExpressionSummary(
        groups=[col.categories[g] for g in present],
        genes=genes,
        layer=layer,
        n_cells=[len(m) for m in members],
        mean=mean,
        fraction=fraction,
        edges=edges,
        counts=counts,
    )


@dataclass(frozen=True)
class Ranking:
    """Per gene effect sizes between selections A and B. No p-values."""

    genes: list[str]
    layer: str | None
    n_a: int
    n_b: int
    mean_a: list[float]
    mean_b: list[float]
    mean_difference: list[float]
    fraction_a: list[float]
    fraction_b: list[float]
    fraction_difference: list[float]
    auc: list[float]
    exploratory: bool = True
    caveat: str = CAVEAT


def rank_genes(
    ctx: JobContext,
    dataset: Dataset,
    idx_a: np.ndarray,
    idx_b: np.ndarray | None,
    layer: str | None = None,
) -> Ranking:
    """Rank every gene by how it differs between two selections.

    For each gene: the mean in A and B and their difference; the fraction of
    cells above zero in A and B and its difference; and the AUC, the chance
    a random cell from A has a higher value than one from B, ties counting
    half (the Mann-Whitney U over the number of pairs).

    One pass over the gene-major matrix, ``RANK_BLOCK`` genes at a time.
    Zeros are counted, not ranked, so the cost follows the stored values.

    Args:
        ctx: The job context, for progress and cancelling.
        dataset: The open dataset.
        idx_a: Cells in A.
        idx_b: Cells in B; every cell not in A when None.
        layer: Expression layer; the main matrix when None.

    Returns:
        The ranking, labelled exploratory.

    Raises:
        ValueError: If A or B is empty, or they share cells.
    """
    group = np.zeros(dataset.n_obs, np.int8)
    group[_check_cells(idx_a, dataset.n_obs)] = 1
    if idx_b is None:
        group[group == 0] = 2
    else:
        b = _check_cells(idx_b, dataset.n_obs)
        if np.any(group[b] == 1):
            raise ValueError("selections A and B share cells")
        group[b] = 2
    n_a, n_b = int(np.count_nonzero(group == 1)), int(np.count_nonzero(group == 2))
    if n_a == 0 or n_b == 0:
        raise ValueError("both selections need at least one cell")

    n_vars = dataset.n_vars
    sums = np.zeros((2, n_vars))
    positive = np.zeros((2, n_vars))
    u = np.zeros(n_vars)
    blocks = -(-n_vars // RANK_BLOCK)
    with ThreadPoolExecutor(RANK_THREADS) as pool:
        for done, (first, indptr, rows, values) in enumerate(
            gene_blocks(dataset, layer)
        ):
            ctx.check()
            cells = group[rows]

            def rank_part(
                part: tuple[int, int, int, np.ndarray],
                cells: np.ndarray = cells,
                values: np.ndarray = values,
            ) -> tuple[int, tuple[np.ndarray, np.ndarray, np.ndarray]]:
                g0, start, end, offsets = part
                stats = _rank_block(
                    cells[start:end], values[start:end], offsets, n_a, n_b
                )
                return g0, stats

            for g0, (part_sums, part_pos, part_u) in pool.map(
                rank_part, _split(indptr, RANK_THREADS)
            ):
                span = slice(first + g0, first + g0 + len(part_u))
                sums[:, span], positive[:, span], u[span] = part_sums, part_pos, part_u
            last = first + len(indptr) - 1
            ctx.report((done + 1) / blocks, f"{last:,} of {n_vars:,} genes")

    mean = sums / np.array([[n_a], [n_b]])
    frac = positive / np.array([[n_a], [n_b]])
    return Ranking(
        genes=[str(g) for g in dataset.var_names()],
        layer=layer,
        n_a=n_a,
        n_b=n_b,
        mean_a=mean[0].tolist(),
        mean_b=mean[1].tolist(),
        mean_difference=(mean[0] - mean[1]).tolist(),
        fraction_a=frac[0].tolist(),
        fraction_b=frac[1].tolist(),
        fraction_difference=(frac[0] - frac[1]).tolist(),
        auc=(u / (n_a * n_b)).tolist(),
    )


def _rank_block(
    group: np.ndarray, values: np.ndarray, indptr: np.ndarray, n_a: int, n_b: int
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Sums, counts above zero and Mann-Whitney U for a block of genes.

    Args:
        group: 1 (A), 2 (B) or 0 (neither) for each stored value's cell.
        values: Stored values, gene by gene.
        indptr: Offsets of each gene's values.
        n_a: Cells in A.
        n_b: Cells in B.

    Returns:
        Sums and counts above zero, each shape ``(2, k)``, and U, shape ``(k,)``.
    """
    k = len(indptr) - 1
    gene = np.repeat(np.arange(k), np.diff(indptr))
    keep = (group > 0) & (values != 0)  # stored zeros are zeros
    gene, v = gene[keep], values[keep].astype(np.float64)
    side = group[keep].astype(np.int64) - 1

    slot = side * k + gene
    sums = np.bincount(slot, weights=v, minlength=2 * k).reshape(2, k)
    positive = np.bincount(slot[v > 0], minlength=2 * k).reshape(2, k).astype(float)
    nonzero = np.bincount(slot, minlength=2 * k).reshape(2, k).astype(float)
    negative_b = np.bincount(gene[(side == 1) & (v < 0)], minlength=k)

    # Average ranks of the non-zero values within each gene. One sort on a
    # 64-bit key: the gene above the value's float32 bits, flipped so that
    # unsigned order is numeric order. Equal keys are ties.
    bits = v.astype(np.float32).view(np.uint32)
    ordered = np.where(bits >> 31, ~bits, bits | np.uint32(1 << 31))
    key = (gene.astype(np.uint64) << np.uint64(32)) | ordered.astype(np.uint64)
    order = np.argsort(key)
    sorted_key, g = key[order], gene[order]
    starts = np.flatnonzero(np.r_[True, sorted_key[1:] != sorted_key[:-1]])
    ends = np.r_[starts[1:], len(g)]
    gene_start = np.searchsorted(g, np.arange(k))
    tie_rank = (starts + ends + 1) / 2 - gene_start[g[starts]]
    rank = np.repeat(tie_rank, ends - starts)
    in_a = side[order] == 0
    rank_sum_a = np.bincount(g[in_a], weights=rank[in_a], minlength=k)

    nz_a, nz_b = nonzero
    zeros_a, zeros_b = n_a - nz_a, n_b - nz_b
    u = (
        rank_sum_a
        - nz_a * (nz_a + 1) / 2  # non-zero A against non-zero B
        + zeros_b * positive[0]  # non-zero A above B's zeros
        + zeros_a * negative_b  # A's zeros above B's negative values
        + 0.5 * zeros_a * zeros_b  # zero against zero: a tie
    )
    return sums, positive, u


def _split(
    indptr: np.ndarray, parts: int
) -> Iterator[tuple[int, int, int, np.ndarray]]:
    """Split a block's genes into up to ``parts`` runs of genes.

    Args:
        indptr: Offsets of each gene's values in the block.
        parts: Runs wanted.

    Yields:
        Each run's first gene within the block, the start and end of its
        values, and its offsets from 0.
    """
    for genes in np.array_split(np.arange(len(indptr) - 1), parts):
        if len(genes) == 0:
            continue
        g0, g1 = int(genes[0]), int(genes[-1]) + 1
        start, end = int(indptr[g0]), int(indptr[g1])
        yield g0, start, end, indptr[g0 : g1 + 1] - start


def gene_blocks(
    dataset: Dataset, layer: str | None, size: int = RANK_BLOCK
) -> Iterator[tuple[int, np.ndarray, np.ndarray, np.ndarray]]:
    """Yield the matrix ``size`` genes at a time, gene by gene.

    Gene-major matrices (prepared stores, CSC files) are read in one pass.
    Row-stored files are scanned once per block, with a warning; `tessellum
    prepare` avoids that.

    Args:
        dataset: The open dataset.
        layer: Expression layer; the main matrix when None.
        size: Genes per block.

    Yields:
        The block's first gene, offsets of each gene's values (from 0), the
        cell of each value and the values.

    Raises:
        TypeError: For a dataset type that cannot be read by gene.
    """
    n_vars = dataset.n_vars
    gene_major = isinstance(dataset, PreparedStore) or (
        isinstance(dataset, AnnDataReader)
        and dataset.matrix_encoding(layer) == "csc_matrix"
    )
    if gene_major:
        assert isinstance(dataset, PreparedStore | AnnDataReader)
        indptr, indices, data = dataset.csc_parts(layer)
        for first in range(0, n_vars, size):
            last = min(first + size, n_vars)
            start, end = int(indptr[first]), int(indptr[last])
            yield (
                first,
                indptr[first : last + 1] - start,
                np.asarray(indices[start:end], np.int64),
                np.asarray(data[start:end], np.float32),
            )
        return
    if not isinstance(dataset, AnnDataReader):
        raise TypeError(f"cannot read {type(dataset).__name__} by gene")
    logger.warning(
        "%s stores expression by cell, so ranking scans it once per %d genes; "
        "run `tessellum prepare` to make this one pass",
        dataset.path,
        size,
    )
    for first in range(0, n_vars, size):
        last = min(first + size, n_vars)
        rows_parts, gene_parts, value_parts = [], [], []
        for row0, block in dataset.row_blocks(layer):
            sub = block[:, first:last].tocoo()
            rows_parts.append(sub.row + row0)
            gene_parts.append(sub.col)
            value_parts.append(sub.data)
        rows = np.concatenate(rows_parts) if rows_parts else np.zeros(0, np.int64)
        genes = np.concatenate(gene_parts) if gene_parts else np.zeros(0, np.int64)
        values = np.concatenate(value_parts) if value_parts else np.zeros(0, np.float32)
        order = np.argsort(genes, kind="stable")
        counts = np.bincount(genes, minlength=last - first)
        yield (
            first,
            np.r_[0, np.cumsum(counts)],
            rows[order].astype(np.int64),
            values[order].astype(np.float32),
        )


def _check_cells(indices: np.ndarray, n_obs: int) -> np.ndarray:
    cells = np.unique(np.asarray(indices, dtype=np.int64))
    if len(cells) and (cells[0] < 0 or cells[-1] >= n_obs):
        raise ValueError(f"cell indices must be between 0 and {n_obs - 1}")
    return cells

"""Reading the matrix in blocks, in bounded memory."""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass

import numpy as np

from tessellum.data.anndata_reader import AnnDataReader
from tessellum.data.dataset import Dataset
from tessellum.data.store import PreparedStore
from tessellum.workflow.run import AnalysisRun

BLOCK_VALUES = 1 << 24
"""Stored values read at a time, at most: a prepared store's chunk."""

PIECE_VALUES = 1 << 20
"""Values computed with at a time: each needs far more memory than when stored."""

BYTES_PER_VALUE = 64
"""Memory a value costs while it is used, with room to spare."""


def block_size(memory_budget_bytes: int) -> int:
    """Return how many stored values to read at a time.

    Args:
        memory_budget_bytes: Memory the step may plan for.

    Returns:
        A number of values, for ``blocks``.
    """
    return max(1, min(BLOCK_VALUES, memory_budget_bytes // BYTES_PER_VALUE))


@dataclass(frozen=True)
class Block:
    """Some of the matrix's stored values, with the cell and gene of each."""

    cells: np.ndarray
    genes: np.ndarray
    values: np.ndarray

    def part(self, at: slice | np.ndarray) -> Block:
        """Return some of the values.

        Args:
            at: Which ones: a slice, a mask or indices.

        Returns:
            They, with their cells and genes.
        """
        return Block(self.cells[at], self.genes[at], self.values[at])


def joined(parts: list[Block]) -> Block:
    """Return blocks put together.

    Args:
        parts: The blocks, at least one.

    Returns:
        One block.
    """
    return Block(
        np.concatenate([part.cells for part in parts]),
        np.concatenate([part.genes for part in parts]),
        np.concatenate([part.values for part in parts]),
    )


def by_gene(dataset: Dataset, layer: str | None) -> bool:
    """Say whether ``blocks`` yields a matrix gene by gene.

    Args:
        dataset: The source.
        layer: Expression layer; the main matrix when None.

    Returns:
        False when it is stored cell by cell.
    """
    return (
        not isinstance(dataset, AnnDataReader)
        or dataset.matrix_encoding(layer) == "csc_matrix"
    )


def count_blocks(
    dataset: Dataset, layer: str | None, entries: int
) -> Iterator[tuple[float, Block]]:
    """Yield the matrix in one pass, refusing values that are not counts.

    Args:
        dataset: The source.
        layer: Expression layer; the main matrix when None.
        entries: Stored values to read at a time.

    Yields:
        The fraction done, and a block.

    Raises:
        ValueError: If a value is negative or not a whole number.
    """
    for done, block in blocks(dataset, layer, entries):
        values = block.values
        if not ((values >= 0) & (values == np.rint(values))).all():
            layers = dataset.layers()
            where = (
                f"choose the layer with the counts, of {layers}"
                if layers
                else "prepare the dataset again with the counts, as in "
                "`tessellum prepare --layer counts`"
            )
            raise ValueError(
                f"{layer or 'the main matrix'} does not hold raw counts: some values "
                f"are negative or not whole numbers. If the dataset has them, {where}"
            )
        yield done, block


def blocks(
    dataset: Dataset, layer: str | None, entries: int
) -> Iterator[tuple[float, Block]]:
    """Yield the matrix in one pass, by gene or by cell as it is stored.

    Args:
        dataset: The source.
        layer: Expression layer; the main matrix when None.
        entries: Stored values to read at a time.

    Yields:
        The fraction done, and a block.

    Raises:
        TypeError: For a dataset type that cannot be read in blocks.
    """
    if not isinstance(dataset, PreparedStore | AnnDataReader):
        raise TypeError(f"cannot read {type(dataset).__name__} in blocks")
    if isinstance(dataset, AnnDataReader) and not by_gene(dataset, layer):
        for row, rows in dataset.row_blocks(layer, entries):
            cells = np.repeat(np.arange(row, row + rows.shape[0]), np.diff(rows.indptr))
            yield row / dataset.n_obs, Block(cells, rows.indices, rows.data)
        return
    indptr, indices, data = dataset.csc_parts(layer)
    total, chunk = int(indptr[-1]), (data.chunks or (1,))[0]
    # Whole chunks, so that none is decompressed twice.
    step = entries - entries % chunk if entries >= chunk else entries
    for start in range(0, total, step):
        end = min(start + step, total)
        genes = np.repeat(
            np.arange(dataset.n_vars, dtype=np.int32),
            np.diff(np.clip(indptr, start, end)),
        )
        values = np.asarray(data[start:end], np.float32)
        yield start / total, Block(np.asarray(indices[start:end]), genes, values)
        del genes, values  # before the next block is read


@dataclass(frozen=True)
class Passing:
    """What quality control kept.

    Attributes:
        cells: True for each cell that passes.
        genes: True for each gene that passes.
        layer: The matrix with the counts; the main one when None.
    """

    cells: np.ndarray
    genes: np.ndarray
    layer: str | None


def passing(run: AnalysisRun) -> Passing:
    """Return the cells and genes that passed quality control.

    Args:
        run: A run whose ``qc`` step is done.

    Returns:
        The masks, and the layer they were computed from.

    Raises:
        ValueError: If no cell or no gene passes.
    """
    found = Passing(
        cells=run.mask("qc", "qc_pass"),
        genes=run.mask("qc", "gene_pass", "var"),
        layer=run.record("qc").parameters["layer"],
    )
    if not found.cells.any() or not found.genes.any():
        raise ValueError("no cells or no genes passed quality control")
    return found


def passing_blocks(
    dataset: Dataset, kept: Passing, entries: int
) -> Iterator[tuple[float, Block]]:
    """Yield the counts of passing cells and genes.

    Args:
        dataset: The source.
        kept: What passed quality control.
        entries: Stored values to read at a time.

    Yields:
        The fraction done, and at most ``PIECE_VALUES`` values. Cells and genes
        keep their indices in the dataset.
    """
    for done, block in blocks(dataset, kept.layer, entries):
        for start in range(0, len(block.values), PIECE_VALUES):
            at = slice(start, start + PIECE_VALUES)
            cells, genes, values = block.cells[at], block.genes[at], block.values[at]
            keep = kept.cells[cells] & kept.genes[genes] & (values > 0)
            yield done, Block(cells[keep], genes[keep], values[keep])
        del block, cells, genes, values  # before the next block is read

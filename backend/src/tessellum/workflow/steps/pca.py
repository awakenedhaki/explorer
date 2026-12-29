"""Principal components of the selected genes."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from dataclasses import dataclass
from itertools import pairwise
from typing import Any

import numpy as np
import scipy.linalg
import scipy.sparse as sp
import scipy.stats
from pydantic import Field

from tessellum.workflow.matrix import (
    Block,
    Passing,
    block_size,
    passing,
    passing_blocks,
)
from tessellum.workflow.residuals import residuals, sum_counts
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.step import Check, DiagnosticSet, Step, StepContext, StepParams

NAME = "pca"
HELD_SHARE = 0.4
"""Part of the memory budget for the counts held; reading and solving need the rest."""

DENSE_CELLS = 1024
"""Cells whose values are held, zeros included, at a time."""

LOADING_COMPONENTS = 10
LOADING_GENES = 10
METRIC_COMPONENTS = 20
METRICS = {
    "total_counts": "Counts",
    "n_genes": "Genes detected",
    "percent_mt": "Mitochondrial %",
    "size_factor": "Size factor",
}
FLAGGED_COMPONENTS = 5
HIGH_CORRELATION = 0.5


class PcaParams(StepParams, frozen=True):
    """Parameters of the principal component step."""

    n_comps: int = Field(
        default=50,
        ge=2,
        le=500,
        title="Components",
        description="Number of principal components to compute. Later steps choose "
        "how many of them to use.",
    )
    scale: bool = Field(
        default=True,
        title="Scale genes",
        description="For log-normalised values: divide each gene by its standard "
        "deviation, so that highly expressed genes do not dominate. Many tutorials "
        "also limit scaled values to 10; this step does not. Pearson residuals are "
        "never scaled.",
    )


@dataclass(frozen=True)
class _Components:
    """A decomposition; ``scores`` has a row per passing cell."""

    scores: np.ndarray
    loadings: np.ndarray
    variance: np.ndarray
    total_variance: float


def _run(context: StepContext, params: PcaParams) -> None:
    run, out = context.run, context.out
    kept = passing(run)
    genes = np.flatnonzero(run.mask("features", "highly_variable", "var"))
    n_cells = int(kept.cells.sum())
    if params.n_comps >= min(n_cells, len(genes)):
        raise ValueError(
            f"{params.n_comps} components need more than {params.n_comps} cells and "
            f"genes; there are {n_cells:,} cells and {len(genes):,} selected genes"
        )
    if 3 * 8 * len(genes) ** 2 > context.memory_budget_bytes / 2:
        raise ValueError(
            f"comparing {len(genes):,} genes needs more memory than this step may "
            "use. Allow it more, or select fewer genes"
        )
    normalised = run.record("normalise").parameters
    residual = normalised["method"] == "pearson_residuals"
    transform = (
        _to_residuals(context, kept, genes, normalised["theta"])
        if residual
        else _to_log_values(run, kept)
    )
    counts = _SelectedCounts(context, kept, genes)
    scale = params.scale and not residual
    found = _decompose(context, counts, transform, params.n_comps, scale)
    del counts
    context.progress(0.95, "Summarising")
    # A cell left out has no position; 0 would put it among the others.
    scores = np.full((context.dataset.n_obs, params.n_comps), np.nan, np.float32)
    scores[kept.cells] = found.scores
    ratio = found.variance / found.total_variance
    out.obsm("X_pca", scores)
    out.uns("genes", genes)
    out.uns("loadings", found.loadings.astype(np.float32))
    out.uns("variance", found.variance)
    out.uns("variance_ratio", ratio)
    out.data("variance_ratio", ratio.tolist())
    names = [str(name) for name in context.dataset.var_names()[genes]]
    out.data("loadings", _top_loadings(found.loadings, names))
    out.data("correlations", _correlations(run, kept.cells, found.scores))
    out.data(
        "facts",
        {
            "cells": n_cells,
            "genes": len(genes),
            "values": "Pearson residuals" if residual else "log-normalised values",
            "scaled": scale,
        },
    )


class _SelectedCounts:
    """The counts of the selected genes in passing cells, read cell by cell.

    As many cells as fit ``HELD_SHARE`` of the memory budget are held at a time.
    For each such group the source is read again,
    because a prepared store keeps its values by gene. A group that holds every
    cell is read once.
    """

    def __init__(self, context: StepContext, kept: Passing, genes: np.ndarray):
        self._dataset, self._kept = context.dataset, kept
        self._entries = block_size(context.memory_budget_bytes)
        self._selected = np.zeros(context.dataset.n_vars, bool)
        self._selected[genes] = True
        self.shape = (int(kept.cells.sum()), len(genes))
        self._row_of = np.cumsum(kept.cells) - 1
        self._column_of = np.cumsum(self._selected) - 1

        per_cell, highest = np.zeros(self.shape[0], np.int64), 0.0
        for done, block in self._blocks(kept.cells):
            context.progress(0.1 + 0.1 * done, "Reading the selected genes")
            per_cell += np.bincount(self._row_of[block.cells], minlength=len(per_cell))
            highest = max(highest, block.values.max(initial=0))
        self._starts = np.r_[0, np.cumsum(per_cell)]
        # Quality control made sure that these are whole numbers.
        dtype = np.dtype(np.uint16 if highest < 2**16 else np.uint32)
        value_bytes = dtype.itemsize + 2
        limit = int(context.memory_budget_bytes * HELD_SHARE) // value_bytes
        ends = [0]
        while ends[-1] < self.shape[0]:
            fits = np.searchsorted(
                self._starts, self._starts[ends[-1]] + limit, "right"
            )
            ends.append(max(int(fits) - 1, ends[-1] + 1))
        self.groups = [slice(a, b) for a, b in pairwise(ends)]
        # One buffer for every group, so that two are never in memory.
        largest = max(self._starts[g.stop] - self._starts[g.start] for g in self.groups)
        self._values: np.ndarray = np.empty(largest, dtype)
        self._columns = np.empty(largest, np.uint16)
        self._held: slice | None = None

    def _blocks(self, cells: np.ndarray) -> Iterator[tuple[float, Block]]:
        chosen = Passing(cells, self._selected, self._kept.layer)
        return passing_blocks(self._dataset, chosen, self._entries)

    def _hold(self, group: slice, progress: Callable[[float], None]) -> None:
        """Read a group's values, putting each straight in its place.

        Turning a matrix stored by gene round in memory would hold it twice.
        """
        starts = self._starts[group.start : group.stop + 1] - self._starts[group.start]
        free = starts[:-1].copy()
        rows = self._row_of
        cells = self._kept.cells & (rows >= group.start) & (rows < group.stop)
        for done, block in self._blocks(cells):
            progress(done)
            where = (rows[block.cells] - group.start, self._column_of[block.genes])
            piece = sp.csr_matrix((block.values, where), (len(free), self.shape[1]))
            sizes = np.diff(piece.indptr)
            place = np.repeat(free - piece.indptr[:-1], sizes) + np.arange(piece.nnz)
            self._values[place] = piece.data
            self._columns[place] = piece.indices
            free += sizes
        self._held = group

    def chunks(
        self, progress: Callable[[float], None]
    ) -> Iterator[tuple[slice, np.ndarray]]:
        """Yield the counts of a few cells at a time, zeros included.

        Args:
            progress: Told the fraction done.

        Yields:
            Positions among the passing cells, and their counts.
        """
        for i, group in enumerate(self.groups):
            if self._held != group:
                self._hold(group, lambda f, i=i: progress((i + f) / len(self.groups)))  # type: ignore[misc]
            offset = self._starts[group.start]
            for start in range(group.start, group.stop, DENSE_CELLS):
                cells = slice(start, min(start + DENSE_CELLS, group.stop))
                starts = self._starts[cells.start : cells.stop + 1] - offset
                at = slice(starts[0], starts[-1])
                columns = self._columns[at].astype(np.int32)
                parts = (self._values[at], columns, starts - starts[0])
                shape = (len(starts) - 1, self.shape[1])
                yield cells, sp.csr_matrix(parts, shape).toarray().astype(np.float32)


type _Transform = Callable[[slice, np.ndarray], np.ndarray]
"""Turns the counts of some passing cells into the values to decompose."""


def _to_log_values(run: AnalysisRun, kept: Passing) -> _Transform:
    factors = run.column("normalise", "size_factor").values
    assert factors is not None
    factors = factors[kept.cells].astype(np.float32)
    return lambda cells, counts: np.log1p(counts / factors[cells, None])


def _to_residuals(
    context: StepContext, kept: Passing, genes: np.ndarray, theta: float
) -> _Transform:
    dataset = context.dataset
    totals = sum_counts(
        dataset,
        kept,
        np.zeros(dataset.n_obs, np.int64),
        block_size(context.memory_budget_bytes),
        lambda done: context.progress(0.1 * done, "Adding up counts"),
    )
    cell_totals = totals.cells[kept.cells]
    share = totals.genes[0, genes] / totals.genes.sum()
    clip = context.run.data("normalise", "facts")["clip"]
    return lambda cells, counts: residuals(
        counts, np.outer(cell_totals[cells], share), theta, clip
    )


def _decompose(
    context: StepContext,
    counts: _SelectedCounts,
    transform: _Transform,
    n_comps: int,
    scale: bool,
) -> _Components:
    """Find the components through the covariance of the genes.

    It has a row and a column per selected gene, however many cells there are,
    and is summed over a few cells at a time. This is exact and uses no
    randomness. The result equals ``sc.pp.scale(zero_center=False)``, if asked,
    and ``sc.pp.pca``.
    """
    n_cells, n_genes = counts.shape
    total, products = np.zeros(n_genes), np.zeros((n_genes, n_genes))
    for cells, chunk in counts.chunks(
        lambda done: context.progress(0.2 + 0.4 * done, "Comparing genes")
    ):
        values = transform(cells, chunk)
        total += values.sum(axis=0, dtype=np.float64)
        products += values.T @ values
    mean = total / n_cells
    covariance = (products - n_cells * np.outer(mean, mean)) / (n_cells - 1)
    del products
    spread = np.ones(n_genes)
    if scale:
        spread = np.sqrt(np.maximum(np.diag(covariance), 0))
        spread[spread == 0] = 1
        covariance /= np.outer(spread, spread)

    context.progress(0.6, "Computing components")
    variance, loadings = scipy.linalg.eigh(
        covariance, subset_by_index=[n_genes - n_comps, n_genes - 1]
    )
    variance, loadings = np.maximum(variance[::-1], 0), loadings[:, ::-1]
    # Either sign is right; scikit-learn makes the largest loading positive.
    largest = np.abs(loadings).argmax(axis=0)
    loadings = loadings * np.sign(loadings[largest, np.arange(n_comps)])

    scores = np.empty((n_cells, n_comps), np.float32)
    weights = loadings / spread[:, None]
    for cells, chunk in counts.chunks(
        lambda done: context.progress(0.65 + 0.3 * done, "Placing cells")
    ):
        scores[cells] = (transform(cells, chunk) - mean) @ weights
    return _Components(scores, loadings, variance, float(np.trace(covariance)))


# Diagnostics ------------------------------------------------------------------


def _top_loadings(loadings: np.ndarray, names: list[str]) -> list[dict[str, Any]]:
    """Return the genes with the largest loadings of each sign, largest first."""
    components = []
    for values in loadings.T[:LOADING_COMPONENTS]:
        order = np.argsort(values)
        low = [i for i in order[:LOADING_GENES] if values[i] < 0]
        high = [i for i in order[::-1][:LOADING_GENES] if values[i] > 0]
        components.append(
            {
                sign: {
                    "gene": [names[i] for i in chosen],
                    "loading": [float(values[i]) for i in chosen],
                }
                for sign, chosen in (("positive", high), ("negative", low))
            }
        )
    return components


def _correlations(
    run: AnalysisRun, cells: np.ndarray, scores: np.ndarray
) -> dict[str, Any]:
    """Return Spearman's correlation of each component with each quality metric.

    None where a metric is the same in every cell.
    """
    rows = {}
    leading = _ranks(scores[:, :METRIC_COMPONENTS])
    for name, title in METRICS.items():
        step = "normalise" if name == "size_factor" else "qc"
        values = run.column(step, name).values
        assert values is not None
        metric, known = values[cells], ~np.isnan(values[cells])
        ranks = leading if known.all() else _ranks(scores[known, :METRIC_COMPONENTS])
        own = _ranks(metric[known, None])
        if known.sum() < 2 or not own.any():
            rows[title] = [None] * leading.shape[1]
        else:
            rows[title] = (own.T @ ranks)[0].tolist()
    return {"metrics": list(rows), "values": list(rows.values())}


def _ranks(values: np.ndarray) -> np.ndarray:
    """Return each column's ranks with mean 0 and length 1; 0 if all are equal."""
    scaled = np.zeros(values.shape, np.float32)
    for i, column in enumerate(values.T):
        ranks = scipy.stats.rankdata(column)
        ranks -= ranks.mean()
        length = np.linalg.norm(ranks)
        if length > 0:
            scaled[:, i] = ranks / length
    return scaled


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    names = ("variance_ratio", "loadings", "correlations", "facts")
    data = {name: run.data(NAME, name) for name in names}
    return DiagnosticSet(data, checks(data))


def checks(data: dict[str, Any]) -> list[Check]:
    """Look at how the first components follow the quality of cells.

    Args:
        data: The step's diagnostic data.

    Returns:
        One check; none if no measure could be compared.
    """
    correlations = data["correlations"]
    found = [
        (abs(value), f"component {i + 1} with {title.lower()} ({value:.2f})")
        for title, values in zip(
            correlations["metrics"], correlations["values"], strict=True
        )
        for i, value in enumerate(values[:FLAGGED_COMPONENTS])
        if value is not None
    ]
    if not found:
        return []
    code = "component_tracks_quality"
    tracked = [text for size, text in found if size > HIGH_CORRELATION]
    if not tracked:
        return [
            Check(
                code=code,
                title="No early component follows cell quality closely",
                message=f"The strongest correlation of the first {FLAGGED_COMPONENTS} "
                f"is {max(found)[1]}. Those above {HIGH_CORRELATION} are flagged.",
            )
        ]
    return [
        Check(
            code=code,
            level="info",
            title="Components follow cell quality",
            message=f"Correlated: {', '.join(tracked)}. These components may "
            "reflect cell quality or sequencing depth as well as biology.",
        )
    ]


PCA = Step(
    NAME,
    "Principal components",
    PcaParams,
    ("qc", "normalise", "features"),
    _run,
    _diagnostics,
    random=False,
)

"""Normalisation: a size factor per cell, or Pearson residuals."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any, Literal

import numpy as np
from pydantic import Field

from tessellum.data.anndata_reader import ranges_by_entries
from tessellum.data.dataset import Dataset
from tessellum.workflow.bins import log_density, log_histogram
from tessellum.workflow.matrix import (
    Block,
    block_size,
    by_gene,
    joined,
    passing,
    passing_blocks,
)
from tessellum.workflow.residuals import residual_variances, sum_counts
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.step import Check, DiagnosticSet, Step, StepContext, StepParams
from tessellum.workflow.steps.sample_metadata import cell_groups

NAME = "normalise"


class NormaliseParams(StepParams, frozen=True):
    """Parameters of the normalisation step."""

    method: Literal["log_library_size", "pearson_residuals"] = Field(
        default="log_library_size",
        description="What the principal components are computed from. "
        "log_library_size: log1p of the count divided by the cell's size factor. "
        "pearson_residuals: how far each count lies from what its gene and cell "
        "would give by chance. Size factors are computed either way, because "
        "markers and cell identification always use log-normalised values.",
    )
    target_sum: float | None = Field(
        default=None,
        gt=0,
        title="Counts per cell",
        description="Total that each cell is scaled to. Without one, the median "
        "total of the passing cells is used.",
    )
    theta: float = Field(
        default=100.0,
        gt=0,
        description="For residuals: overdispersion of the counts. Larger is closer "
        "to Poisson.",
    )
    clip: float | None = Field(
        default=None,
        ge=0,
        title="Largest residual",
        description="For residuals: larger ones, and smaller than its negative, are "
        "set to it. Without one, the square root of the number of cells is used.",
    )


def _run(context: StepContext, params: NormaliseParams) -> None:
    dataset, out = context.dataset, context.out
    kept = passing(context.run)
    entries = block_size(context.memory_budget_bytes)
    residual = params.method == "pearson_residuals"
    share = 0.45 if residual else 0.9
    one_group = np.zeros(dataset.n_obs, np.int64)
    totals = sum_counts(
        dataset,
        kept,
        one_group,
        entries,
        lambda done: context.progress(share * done, "Adding up counts"),
    )
    has_counts = totals.cells > 0
    if not has_counts.any():
        raise ValueError("the passing cells have no counts")
    target = params.target_sum or float(np.median(totals.cells[has_counts]))
    factors = np.where(kept.cells, totals.cells / target, np.nan)
    out.obs("size_factor", factors)

    n_cells = int(kept.cells.sum())
    clip = np.sqrt(n_cells) if params.clip is None else params.clip
    if residual:
        variances = residual_variances(
            dataset,
            kept,
            one_group,
            totals,
            params.theta,
            clip,
            entries,
            lambda done: context.progress(0.45 + 0.45 * done, "Computing residuals"),
        )[0]
        means = totals.genes[0] / n_cells
        out.var("mean_counts", np.where(kept.genes, means, np.nan))
        out.var("residual_variance", np.where(kept.genes, variances, np.nan))
        shown = kept.genes & (means > 0)
        out.data(
            "residual_variance",
            {"mean": means[shown].tolist(), "variance": variances[shown].tolist()},
        )

    context.progress(0.95, "Summarising")
    column = context.run.record("qc").parameters["sample_column"]
    samples = cell_groups(context, column)
    out.data("samples", samples.labels)
    out.data(
        "size_factors", log_histogram(factors, samples.codes, len(samples.labels), 0)
    )
    out.data("density", log_density(factors, totals.detected, x_offset=0)[0])
    out.data(
        "facts",
        {
            "method": params.method,
            "layer": kept.layer,
            "cells": n_cells,
            "genes": int(kept.genes.sum()),
            "target_sum": target,
            "clip": float(clip) if residual else None,
            "empty_cells": int((kept.cells & ~has_counts).sum()),
        },
    )


def log_normalised_blocks(
    dataset: Dataset, run: AnalysisRun, entries: int
) -> Iterator[tuple[float, Block]]:
    """Yield the log-normalised values of passing cells and genes.

    They are computed from the counts as they are read, never stored.

    Args:
        dataset: The source.
        run: A run whose ``normalise`` step is done.
        entries: Stored values to read at a time.

    Yields:
        The fraction done, and a block with ``log1p(count / size factor)``.
    """
    factors = run.column(NAME, "size_factor").values
    assert factors is not None
    for done, block in passing_blocks(dataset, passing(run), entries):
        values = np.log1p(block.values / factors[block.cells].astype(np.float64))
        yield done, Block(block.cells, block.genes, values)


def log_normalised_genes(
    dataset: Dataset, run: AnalysisRun, entries: int
) -> Iterator[tuple[float, Block]]:
    """Yield the log-normalised values gene by gene, each gene whole.

    A matrix stored by cell is read once for every ``entries`` values it holds;
    one stored by gene, only once.

    Args:
        dataset: The source.
        run: A run whose ``normalise`` step is done.
        entries: Stored values to read, and to hold, at a time.

    Yields:
        The fraction done, and a block of whole genes, in the dataset's order.
        Genes without values are left out.
    """
    if by_gene(dataset, passing(run).layer):
        rest: Block | None = None
        for done, block in log_normalised_blocks(dataset, run, entries):
            block = joined([block] if rest is None else [rest, block])
            if len(block.genes) == 0:
                continue
            # The last gene may go on in the next block.
            whole = int(np.searchsorted(block.genes, block.genes[-1]))
            if whole > 0:
                yield done, block.part(slice(whole))
            rest = block.part(slice(whole, None))
        if rest is not None:
            yield 1.0, rest
        return
    values = run.column("qc", "n_cells", "var").values
    assert values is not None
    ends = np.concatenate([[0], np.cumsum(values, dtype=np.int64)])
    ranges = list(ranges_by_entries(ends, entries))
    for i, (first, last) in enumerate(ranges):
        parts = [
            block.part((block.genes >= first) & (block.genes < last))
            for _, block in log_normalised_blocks(dataset, run, entries)
        ]
        block = joined(parts)
        yield i / len(ranges), block.part(np.argsort(block.genes, kind="stable"))


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    names = ["samples", "size_factors", "density", "facts"]
    data: dict[str, Any] = {name: run.data(NAME, name) for name in names}
    if data["facts"]["method"] == "pearson_residuals":
        data["residual_variance"] = run.data(NAME, "residual_variance")
    return DiagnosticSet(data, checks(data["facts"]))


def checks(facts: dict[str, Any]) -> list[Check]:
    """Look for cells without any count.

    Args:
        facts: The step's facts.

    Returns:
        One check.
    """
    empty = facts["empty_cells"]
    if not empty:
        title = "Every passing cell has counts"
        message = "0 passing cells are without counts in the passing genes."
        return [Check(code="empty_cells", title=title, message=message)]
    return [
        Check(
            code="empty_cells",
            level="warning",
            title="Cells without counts",
            message=f"{empty:,} passing cells have no counts in the passing "
            "genes, so all their values are 0. Consider removing them in "
            "quality control.",
        )
    ]


NORMALISE = Step(
    NAME,
    "Normalisation",
    NormaliseParams,
    ("qc",),
    _run,
    _diagnostics,
    random=False,
)

"""Feature selection: the genes that vary most, as scanpy chooses them."""

from __future__ import annotations

from typing import Any, Literal

import numpy as np
import pandas as pd
from pydantic import Field

from tessellum.workflow.matrix import block_size, passing
from tessellum.workflow.residuals import residual_variances, sum_counts
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.step import Check, DiagnosticSet, Step, StepContext, StepParams
from tessellum.workflow.steps.normalise import log_normalised_blocks
from tessellum.workflow.steps.sample_metadata import (
    CELL_COLUMN,
    CellKeys,
    cell_groups,
)

NAME = "features"
MEAN_BINS = 20
"""Bins of mean expression in which dispersions are compared, as in scanpy."""

LABELLED = 20
HIGH_TECHNICAL = 0.05


class FeaturesParams(StepParams, frozen=True):
    """Parameters of the feature selection step."""

    flavour: Literal["seurat", "pearson_residuals"] = Field(
        default="seurat",
        title="Rank genes by",
        description="seurat: dispersion of the normalised values, compared with "
        "genes of similar expression. pearson_residuals: variance of the Pearson "
        "residuals.",
    )
    n_top_genes: int = Field(
        default=2000, ge=1, title="Genes to select", description="Number of genes."
    )
    batch_key: str | None = Field(
        default=None,
        title="Batch column",
        description="Cell column of batches or samples. Genes are ranked within "
        "each, and those selected in most are taken first, so that differences "
        "between batches do not drive the selection.",
        json_schema_extra=CELL_COLUMN,
    )
    theta: float = Field(
        default=100.0,
        gt=0,
        description="For pearson_residuals: overdispersion of the counts.",
    )
    clip: float | None = Field(
        default=None,
        ge=0,
        title="Largest residual",
        description="For pearson_residuals. Without one, the square root of the "
        "number of cells is used; with batches, of the first batch, as in scanpy.",
    )


def _run(context: StepContext, params: FeaturesParams) -> None:
    kept = passing(context.run)
    batches = _batches(context, params.batch_key, kept.cells)
    if params.flavour == "seurat":
        table = _by_dispersion(context, params, batches, kept.genes)
    else:
        table = _by_residuals(context, params, batches, kept.genes)
    table.index = pd.Index(np.flatnonzero(kept.genes))
    selected = table["selected"].to_numpy(bool)

    out, n_vars = context.out, context.dataset.n_vars
    chosen = np.zeros(n_vars, bool)
    chosen[table.index[selected]] = True
    out.var("highly_variable", chosen)
    names = ["mean", "score", "n_batches"]
    for name in names:
        values = np.full(n_vars, np.nan)
        values[table.index] = table[name]
        out.var(name, values)

    context.progress(0.95, "Summarising")
    technical = context.run.mask("qc", "mitochondrial", "var")
    technical = technical | context.run.mask("qc", "ribosomal", "var")
    shown = table[np.isfinite(table["score"])]
    best = shown[shown["selected"] > 0].sort_values("rank")[:LABELLED]
    gene_names = context.dataset.var_names()
    out.data(
        "genes",
        {
            "mean": shown["mean"].tolist(),
            "score": shown["score"].tolist(),
            "selected": shown["selected"].astype(int).tolist(),
        },
    )
    out.data(
        "top",
        {
            "gene": [str(name) for name in gene_names[best.index]],
            "mean": best["mean"].tolist(),
            "score": best["score"].tolist(),
        },
    )
    out.data(
        "facts",
        {
            "flavour": params.flavour,
            "genes": len(table),
            "selected": int(selected.sum()),
            "requested": params.n_top_genes,
            "technical": int((chosen & technical).sum()),
            "batches": batches.labels if params.batch_key else None,
        },
    )


def _batches(context: StepContext, column: str | None, cells: np.ndarray) -> CellKeys:
    """Return the batch of each cell, counting only batches with passing cells."""
    found = cell_groups(context, column)
    sizes = np.bincount(found.codes[cells], minlength=len(found.labels))
    small = [found.labels[i] for i in np.flatnonzero(sizes == 1)]
    if small:
        raise ValueError(
            f"{', '.join(small)}: only one cell passed quality control, so variation "
            "cannot be measured. Choose another batch column, or none"
        )
    present = np.flatnonzero(sizes)
    codes = np.zeros(len(sizes), np.int64)
    codes[present] = np.arange(len(present))
    return CellKeys(codes[found.codes], [found.labels[i] for i in present])


def _by_dispersion(
    context: StepContext, params: FeaturesParams, batches: CellKeys, genes: np.ndarray
) -> pd.DataFrame:
    """Select as ``scanpy.pp.highly_variable_genes(flavor="seurat")``."""
    dataset, n_batches = context.dataset, len(batches.labels)
    size = n_batches * dataset.n_vars
    first, second, seen = np.zeros(size), np.zeros(size), np.zeros(size)
    entries = block_size(context.memory_budget_bytes)
    for done, block in log_normalised_blocks(dataset, context.run, entries):
        context.progress(0.9 * done, "Measuring variation")
        flat = batches.codes[block.cells] * dataset.n_vars + block.genes
        values = np.expm1(block.values)  # the method's dispersion is not of logs
        first += np.bincount(flat, values, size)
        second += np.bincount(flat, values**2, size)
        seen += np.bincount(flat, minlength=size)
    cells = np.bincount(
        batches.codes[context.run.mask("qc", "qc_pass")], minlength=n_batches
    )

    tables = []
    for batch, n in enumerate(cells):
        at = slice(batch * dataset.n_vars, (batch + 1) * dataset.n_vars)
        mean = first[at][genes] / n
        variance = (second[at][genes] / n - mean**2) * n / (n - 1)
        # With batches, genes without counts in one are not ranked there.
        ranked = seen[at][genes] > 0 if params.batch_key else np.ones(len(mean), bool)
        table = pd.DataFrame(0.0, np.arange(len(mean)), ["mean", "score", "selected"])
        table.loc[ranked] = _dispersions(
            mean[ranked], variance[ranked], params.n_top_genes
        ).to_numpy(float)
        tables.append(table)
    if params.batch_key is None:
        [table] = tables
        return table.assign(
            n_batches=table["selected"], rank=table["score"].rank(ascending=False)
        )
    grouped = pd.concat(tables).groupby(level=0)
    table = grouped.agg({"mean": "mean", "score": "mean", "selected": "sum"})
    table = table.rename(columns={"selected": "n_batches"})
    return _take_first(table, "score", ascending=False, n=params.n_top_genes)


def _dispersions(mean: np.ndarray, variance: np.ndarray, n_top: int) -> pd.DataFrame:
    """Score genes by dispersion relative to genes of similar mean."""
    mean = np.where(mean == 0, 1e-12, mean)
    dispersion = variance / mean
    # Rounding leaves a trace of variance in genes that have none.
    dispersion[dispersion <= 1e-12 * mean] = np.nan
    table = pd.DataFrame({"mean": np.log1p(mean), "dispersion": np.log(dispersion)})
    bins = table.groupby(pd.cut(table["mean"], MEAN_BINS), observed=True)["dispersion"]
    centre, spread = bins.transform("mean"), bins.transform("std")
    alone = spread.isna()  # the only gene in its bin scores 1
    spread = spread.where(~alone, centre)
    centre = centre.where(~alone, 0)
    score = ((table["dispersion"] - centre) / spread).to_numpy()
    known = np.sort(score[~np.isnan(score)])[::-1]
    if len(known) == 0:
        raise ValueError("no gene varies between the passing cells")
    limit = known[min(n_top, len(known)) - 1]
    selected = np.nan_to_num(score, nan=-np.inf, posinf=np.inf) >= limit
    return pd.DataFrame({"mean": table["mean"], "score": score, "selected": selected})


def _by_residuals(
    context: StepContext, params: FeaturesParams, batches: CellKeys, genes: np.ndarray
) -> pd.DataFrame:
    """Select as ``scanpy.experimental.pp.highly_variable_genes``."""
    dataset, kept = context.dataset, passing(context.run)
    entries = block_size(context.memory_budget_bytes)
    totals = sum_counts(
        dataset,
        kept,
        batches.codes,
        entries,
        lambda done: context.progress(0.45 * done, "Adding up counts"),
    )
    clip = params.clip
    if clip is None:
        # scanpy takes the first batch's size, in alphabetical order, for all.
        first = batches.labels.index(min(batches.labels))
        clip = float(np.sqrt(totals.group_cells[first]))
    variances = residual_variances(
        dataset,
        kept,
        batches.codes,
        totals,
        params.theta,
        clip,
        entries,
        lambda done: context.progress(0.45 + 0.45 * done, "Computing residuals"),
    )[:, genes]
    ranks = np.argsort(np.argsort(-variances, axis=1), axis=1).astype(float)
    ranks[ranks >= params.n_top_genes] = np.nan
    table = pd.DataFrame(
        {
            "mean": totals.genes.sum(axis=0)[genes] / kept.cells.sum(),
            "score": variances.mean(axis=0),
            "n_batches": (~np.isnan(ranks)).sum(axis=0),
            "median_rank": pd.DataFrame(ranks).median(axis=0),
        }
    )
    return _take_first(table, "median_rank", ascending=True, n=params.n_top_genes)


def _take_first(
    table: pd.DataFrame, by: str, *, ascending: bool, n: int
) -> pd.DataFrame:
    """Select genes chosen in most batches first, then by a column."""
    order = table.sort_values(
        ["n_batches", by], ascending=[False, ascending], na_position="last"
    ).index
    rank = pd.Series(np.arange(len(order)), index=order)
    return table.assign(rank=rank, selected=rank < n)


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    data: dict[str, Any] = {
        name: run.data(NAME, name) for name in ("genes", "top", "facts")
    }
    return DiagnosticSet(data, checks(data["facts"]))


def checks(facts: dict[str, Any]) -> list[Check]:
    """Look at which genes were selected, and how many.

    Args:
        facts: The step's facts.

    Returns:
        Two checks.
    """
    technical = (
        f"{facts['technical']:,} of {facts['selected']:,} selected "
        "genes are mitochondrial or ribosomal."
    )
    if facts["technical"] > HIGH_TECHNICAL * facts["selected"]:
        first = Check(
            code="technical_genes",
            level="info",
            title="Many selected genes are technical",
            message=f"{technical} Technical variation may be driving the selection.",
        )
    else:
        first = Check(
            code="technical_genes",
            title="Few selected genes are technical",
            message=f"{technical} More than {HIGH_TECHNICAL:.0%} is flagged.",
        )
    if facts["selected"] < facts["requested"]:
        second = Check(
            code="fewer_genes",
            level="info",
            title="Fewer genes than asked for",
            message=f"Only {facts['selected']:,} genes could be selected of the "
            f"{facts['requested']:,} asked for.",
        )
    else:
        second = Check(
            code="fewer_genes",
            title="As many genes as asked for",
            message=f"{facts['selected']:,} genes were selected.",
        )
    return [first, second]


FEATURES = Step(
    NAME,
    "Feature selection",
    FeaturesParams,
    ("qc", "normalise"),
    _run,
    _diagnostics,
    random=False,
)

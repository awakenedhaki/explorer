"""Quality control of cells: metrics, thresholds per sample, and who failed."""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any, Literal

import numpy as np
from pydantic import Field
from pydantic.config import JsonDict

from tessellum.data.dataset import Dataset
from tessellum.session import CellSet, decode_mask
from tessellum.workflow.bins import bin_medians, log_density, log_histogram
from tessellum.workflow.matrix import block_size, count_blocks
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.step import Check, DiagnosticSet, Step, StepContext, StepParams
from tessellum.workflow.steps.sample_metadata import NO_SAMPLE, CellKeys, cell_groups
from tessellum.workflow.tables import read_table

NAME = "qc"
MAD_SCALE = 1.4826
"""Makes the deviation estimate a standard deviation, as R's ``mad()`` does."""

HIGH_LOSS = 0.3

TABLE: JsonDict = {"widget": "table"}
TABLE_COLUMN: JsonDict = {"widget": "table-column"}
CELL_COLUMN: JsonDict = {"widget": "cell-column"}
LAYER: JsonDict = {"widget": "layer"}
CELL_SET: JsonDict = {"widget": "cell-set"}


class Bounds(StepParams, frozen=True):
    """Fixed limits; a cell outside any of them fails."""

    counts_min: float | None = Field(default=None, ge=0, description="Fewest counts.")
    counts_max: float | None = Field(default=None, ge=0, description="Most counts.")
    genes_min: float | None = Field(
        default=None, ge=0, description="Fewest genes detected."
    )
    genes_max: float | None = Field(
        default=None, ge=0, description="Most genes detected."
    )
    percent_mt_min: float | None = Field(
        default=None, ge=0, le=100, description="Lowest mitochondrial percentage."
    )
    percent_mt_max: float | None = Field(
        default=None, ge=0, le=100, description="Highest mitochondrial percentage."
    )


class GeneList(StepParams, frozen=True):
    """A column of gene names in an uploaded table."""

    file: str = Field(
        default="", description="Table with a column of genes.", json_schema_extra=TABLE
    )
    column: str = Field(
        default="",
        description="The table's column of gene names or identifiers.",
        json_schema_extra=TABLE_COLUMN,
    )


class QcParams(StepParams, frozen=True):
    """Parameters of the quality control step."""

    layer: str | None = Field(
        default=None,
        title="Counts",
        description="Matrix with the raw counts. Without one, the main matrix is used.",
        json_schema_extra=LAYER,
    )
    sample_column: str | None = Field(
        default=None,
        description="Cell column that holds the sample. Each sample gets its own "
        "thresholds. Without one, all cells are treated as one sample.",
        json_schema_extra=CELL_COLUMN,
    )
    method: Literal["mad", "fixed"] = Field(
        default="mad",
        title="Thresholds",
        description="mad: cells far from their sample's median fail. fixed: cells "
        "outside the limits you set fail.",
    )
    mads: float = Field(
        default=3.0,
        gt=0,
        title="Deviations allowed",
        description="For mad: median absolute deviations a cell may lie below the "
        "median of log counts or log genes, or above that of mitochondrial "
        "percentage.",
    )
    bounds: Bounds = Field(
        default=Bounds(), title="Fixed limits", description="For fixed: the limits."
    )
    mt_pattern: str = Field(
        default="^(MT|mt)-",
        title="Mitochondrial genes",
        description="Regular expression that the names of mitochondrial genes match.",
    )
    mt_list: GeneList | None = Field(
        default=None,
        title="Mitochondrial gene list",
        description="Genes to use instead of the expression, for names it "
        "cannot match.",
    )
    ribosomal: bool = Field(
        default=False,
        title="Measure ribosomal genes",
        description="Also compute the ribosomal percentage. No threshold uses it.",
    )
    ribo_pattern: str = Field(
        default="^(RPS|RPL|Rps|Rpl)",
        title="Ribosomal genes",
        description="Regular expression that the names of ribosomal genes match.",
    )
    min_cells: int = Field(
        default=3,
        ge=0,
        title="Cells per gene",
        description="Genes detected in fewer passing cells than this fail.",
    )
    force_keep: CellSet | None = Field(
        default=None,
        title="Always keep",
        description="Saved selection whose cells pass whatever their metrics.",
        json_schema_extra=CELL_SET,
    )


@dataclass(frozen=True)
class _Metric:
    """One metric, and the limits of each sample.

    ``log`` says that the limits are for ``log10`` of the values. They are
    compared there, since converting them back would round them.
    """

    key: str
    title: str
    values: np.ndarray
    log: bool
    lower: np.ndarray
    upper: np.ndarray

    def compared(self) -> np.ndarray:
        """Return the values on the scale of the limits."""
        return _log10(self.values) if self.log else self.values

    def shown(self, limits: np.ndarray) -> list[float | None]:
        """Return limits on the scale of the values, None where there is none."""
        plain = 10**limits if self.log else limits
        return [
            float(value) if np.isfinite(limit) else None
            for value, limit in zip(plain, limits, strict=True)
        ]


def _run(context: StepContext, params: QcParams) -> None:
    dataset = context.dataset
    samples = cell_groups(context, params.sample_column)
    mt, missing = _mt_genes(context, params)
    ribo = _matching(dataset, params.ribo_pattern)
    masks = [mt, ribo] if params.ribosomal else [mt]

    entries = block_size(context.memory_budget_bytes)
    counts, genes = np.zeros(dataset.n_obs), np.zeros(dataset.n_obs)
    parts = [np.zeros(dataset.n_obs) for _ in masks]
    for done, block in count_blocks(dataset, params.layer, entries):
        context.progress(0.6 * done, "Measuring cells")
        counts += np.bincount(block.cells, block.values, dataset.n_obs)
        genes += np.bincount(block.cells[block.values > 0], minlength=dataset.n_obs)
        for mask, total in zip(masks, parts, strict=True):
            chosen = mask[block.genes]
            total += np.bincount(
                block.cells[chosen], block.values[chosen], dataset.n_obs
            )
    with np.errstate(invalid="ignore"):  # a cell without counts has no percentage
        percents = [100 * total / counts for total in parts]

    metrics = _metrics(counts, genes, percents[0], samples, params)
    reasons = _reasons(metrics, samples)
    failed = np.zeros(dataset.n_obs, bool)
    for fails in reasons.values():
        failed |= fails
    kept = np.zeros(dataset.n_obs, bool)
    if params.force_keep is not None:
        kept = decode_mask(params.force_keep.cells, dataset.n_obs)
    passes = ~failed | kept

    detected = np.zeros(dataset.n_vars)
    for done, block in count_blocks(dataset, params.layer, entries):
        context.progress(0.6 + 0.35 * done, "Counting cells per gene")
        seen = passes[block.cells] & (block.values > 0)
        detected += np.bincount(block.genes[seen], minlength=dataset.n_vars)

    out = context.out
    out.obs("total_counts", counts)
    out.obs("n_genes", genes)
    out.obs("percent_mt", percents[0])
    if params.ribosomal:
        out.obs("percent_ribo", percents[1])
    for reason, fails in reasons.items():
        out.obs(f"qc_fail_{reason}", fails)
    out.obs("qc_pass", passes)
    out.var("n_cells", detected)
    gene_pass = detected >= params.min_cells
    out.var("gene_pass", gene_pass)
    out.var("mitochondrial", mt)
    out.var("ribosomal", ribo)

    context.progress(0.95, "Summarising")
    out.data("samples", samples.labels)
    out.data("removed", _removed(samples, reasons, passes))
    out.data("histograms", [_histogram(m, samples) for m in metrics])
    out.data("density", _density(counts, genes, percents[0]))
    facts: dict[str, Any] = {
        "sample_column": params.sample_column,
        "mt_genes": int(mt.sum()),
        "mt_missing": missing,
        "genes": dataset.n_vars,
        "genes_passing": int(gene_pass.sum()),
        "force_keep": None,
    }
    if params.force_keep is not None:
        facts["force_keep"] = {
            "name": params.force_keep.name,
            "cells": int(kept.sum()),
            "restored": int((kept & failed).sum()),
        }
    out.data("facts", facts)


def _matching(dataset: Dataset, pattern: str) -> np.ndarray:
    try:
        expression = re.compile(pattern)
    except re.error as error:
        raise ValueError(f"{pattern!r} is not a regular expression: {error}") from error
    return np.array([bool(expression.search(str(g))) for g in dataset.var_names()])


def _mt_genes(context: StepContext, params: QcParams) -> tuple[np.ndarray, int]:
    """Return which genes are mitochondrial, and how many listed ones are absent."""
    listed, dataset = params.mt_list, context.dataset
    if listed is None:
        return _matching(dataset, params.mt_pattern), 0
    if not listed.file:
        raise ValueError("mitochondrial gene list: choose a file")
    table = read_table(context.run.table(listed.file))
    if listed.column not in table.columns:
        raise ValueError(
            f"{listed.file}: no column {listed.column!r}; it has {list(table.columns)}"
        )
    wanted = [gene for gene in table[listed.column].unique() if gene]
    names, ids = dataset.var_names(), dataset.gene_ids()
    found = np.isin(names, wanted)
    known = set(names)
    if ids is not None:
        found |= np.isin(ids, wanted)
        known |= set(ids)
    return found, sum(gene not in known for gene in wanted)


def _metrics(
    counts: np.ndarray,
    genes: np.ndarray,
    percent_mt: np.ndarray,
    samples: CellKeys,
    params: QcParams,
) -> list[_Metric]:
    b = params.bounds
    specs = (
        ("counts", "Counts", counts, True, b.counts_min, b.counts_max),
        ("genes", "Genes detected", genes, True, b.genes_min, b.genes_max),
        (
            "mt",
            "Mitochondrial %",
            percent_mt,
            False,
            b.percent_mt_min,
            b.percent_mt_max,
        ),
    )
    metrics = []
    for key, title, values, log, low, high in specs:
        if params.method == "fixed":
            lower = np.full(len(samples.labels), -np.inf if low is None else low)
            upper = np.full(len(samples.labels), np.inf if high is None else high)
        else:
            lower, upper = _mad_limits(values, log, samples, params.mads)
        log = log and params.method == "mad"
        metrics.append(_Metric(key, title, values, log, lower, upper))
    return metrics


def _mad_limits(
    values: np.ndarray, log: bool, samples: CellKeys, mads: float
) -> tuple[np.ndarray, np.ndarray]:
    """Return each sample's limits: a lower one of log10, or an upper one."""
    lower = np.full(len(samples.labels), -np.inf)
    upper = np.full(len(samples.labels), np.inf)
    for i, cells in enumerate(_groups(samples)):
        x = values[cells]
        if log:
            x = _log10(x)
            if np.isneginf(np.median(x)):
                raise ValueError(
                    f"{samples.labels[i]}: at least half of its cells have no counts. "
                    "Remove empty droplets before quality control"
                )
        x = x[~np.isnan(x)]
        if len(x) == 0:
            continue
        median = np.median(x)
        width = mads * MAD_SCALE * np.median(np.abs(x - median))
        if log:
            lower[i] = median - width
        else:
            upper[i] = median + width
    return lower, upper


def _log10(values: np.ndarray) -> np.ndarray:
    with np.errstate(divide="ignore"):  # an empty cell is at minus infinity
        logs: np.ndarray = np.log10(values)
    return logs


def _reasons(metrics: list[_Metric], samples: CellKeys) -> dict[str, np.ndarray]:
    """Return the cells that fail for each reason that has a limit."""
    reasons = {}
    for m in metrics:
        x = m.compared()
        if np.isfinite(m.lower).any():
            reasons[f"low_{m.key}"] = x < m.lower[samples.codes]
        if np.isfinite(m.upper).any():
            reasons[f"high_{m.key}"] = x > m.upper[samples.codes]
    return reasons


def _groups(samples: CellKeys) -> list[np.ndarray]:
    order = np.argsort(samples.codes, kind="stable")
    ends = np.cumsum(np.bincount(samples.codes, minlength=len(samples.labels)))
    return np.split(order, ends[:-1])


# Diagnostics ------------------------------------------------------------------


def _removed(
    samples: CellKeys, reasons: dict[str, np.ndarray], passes: np.ndarray
) -> dict[str, Any]:
    """Count, per sample, the cells, those failing for each reason, and the removed."""

    def count(cells: np.ndarray) -> list[int]:
        found: list[int] = np.bincount(
            samples.codes[cells], minlength=len(samples.labels)
        ).tolist()
        return found

    return {
        "cells": count(np.ones(len(passes), bool)),
        "reasons": {reason: count(fails) for reason, fails in reasons.items()},
        "removed": count(~passes),
    }


def _histogram(metric: _Metric, samples: CellKeys) -> dict[str, Any]:
    return {
        "metric": metric.key,
        "title": metric.title,
        "lower": metric.shown(metric.lower),
        "upper": metric.shown(metric.upper),
        **log_histogram(metric.values, samples.codes, len(samples.labels)),
    }


def _density(
    counts: np.ndarray, genes: np.ndarray, percent_mt: np.ndarray
) -> dict[str, Any] | None:
    """Bin counts against genes, with the median mitochondrial percentage."""
    has_counts = counts > 0
    density, cells, index = log_density(counts[has_counts], genes[has_counts])
    if density is None:
        return None
    medians = bin_medians(percent_mt[has_counts][cells], index)
    return {**density, "percent_mt": np.round(medians, 3).tolist()}


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    names = ("samples", "removed", "histograms", "density", "facts")
    data = {name: run.data(NAME, name) for name in names}
    return DiagnosticSet(data, list(checks(data)))


def checks(data: dict[str, Any]) -> Iterator[Check]:
    """Look at the cells removed, the mitochondrial genes and the samples.

    Args:
        data: The step's diagnostic data.

    Yields:
        The checks.
    """
    facts, removed, samples = data["facts"], data["removed"], data["samples"]
    shares = {
        name: lost / cells
        for name, cells, lost in zip(
            samples, removed["cells"], removed["removed"], strict=True
        )
    }
    high = [f"{name} ({x:.0%})" for name, x in shares.items() if x > HIGH_LOSS]
    if high:
        yield Check(
            code="high_loss",
            level="warning",
            title=f"High loss of cells in {len(high)} of {len(samples)} samples",
            message=f"More than {HIGH_LOSS:.0%} of cells are removed from: "
            f"{', '.join(high)}. The sample may be poor, or the thresholds may not "
            "suit it.",
        )
    else:
        most = max(shares, key=lambda name: shares[name])
        yield Check(
            code="high_loss",
            title=f"No sample loses more than {HIGH_LOSS:.0%} of its cells",
            message=f"The largest share is {shares[most]:.1%}, in {most}.",
        )
    if facts["mt_genes"] == 0:
        yield Check(
            code="no_mt_genes",
            level="warning",
            title="No mitochondrial genes",
            message="No mitochondrial genes were found, so every percentage is 0. "
            "Change the expression, or add a gene list.",
        )
    else:
        yield Check(
            code="no_mt_genes",
            title="Mitochondrial genes were found",
            message=f"The percentage is of {facts['mt_genes']:,} genes.",
        )
    if facts["mt_missing"]:
        yield Check(
            code="mt_genes_missing",
            level="info",
            title="Listed genes that the dataset lacks",
            message=f"{facts['mt_missing']} genes of the mitochondrial list are not "
            "in the dataset.",
        )
    else:
        yield Check(
            code="mt_genes_missing",
            title="No listed gene is missing",
            message="Every gene of a mitochondrial list, if one was given, is in the "
            "dataset.",
        )
    if facts["sample_column"] is None:
        yield Check(
            code="one_sample",
            level="info",
            title="Samples were not told apart",
            message="All cells were treated as one sample. If there are several, "
            "choose the column that holds them.",
        )
        return
    yield Check(
        code="one_sample",
        title="Each sample has its own thresholds",
        message=f"{facts['sample_column']} gives {len(samples):,} groups of cells.",
    )
    if NO_SAMPLE in samples:
        cells = removed["cells"][samples.index(NO_SAMPLE)]
        yield Check(
            code="cells_without_sample",
            level="warning",
            title="Cells without a sample",
            message=f"{cells:,} cells have no sample. They were given thresholds of "
            "their own.",
        )
    else:
        yield Check(
            code="cells_without_sample",
            title="Every cell has a sample",
            message=f"0 of {sum(removed['cells']):,} cells are without one.",
        )


QC = Step(NAME, "Quality control", QcParams, (), _run, _diagnostics, random=False)

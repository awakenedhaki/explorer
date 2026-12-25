"""Quality control of cells: metrics, thresholds per sample, and who failed."""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any, Literal

import numpy as np
from pydantic import Field
from pydantic.config import JsonDict

from tessellum.data.anndata_reader import AnnDataReader
from tessellum.data.dataset import MAX_CATEGORIES, Dataset
from tessellum.data.store import PreparedStore
from tessellum.session import CellSet, decode_mask
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.step import DiagnosticSet, Flag, Step, StepContext, StepParams
from tessellum.workflow.steps.sample_metadata import CellKeys, cell_keys
from tessellum.workflow.tables import read_table

NAME = "qc"
MAD_SCALE = 1.4826
"""Makes the deviation estimate a standard deviation, as R's ``mad()`` does."""

HIGH_LOSS = 0.3
BLOCK_VALUES = 1 << 24
"""Stored values read at a time: a prepared store's chunk."""

BYTES_PER_VALUE = 64
"""Memory a value costs while it is summed, with room to spare."""

HISTOGRAM_BINS = 60
DENSITY_BINS = 200
NO_SAMPLE = "(no sample)"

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
    samples = _samples(context, params.sample_column)
    mt, missing = _mt_genes(context, params)
    ribo = _matching(dataset, params.ribo_pattern) if params.ribosomal else None
    masks = [mt] if ribo is None else [mt, ribo]

    entries = min(BLOCK_VALUES, context.memory_budget_bytes // BYTES_PER_VALUE)
    counts, genes = np.zeros(dataset.n_obs), np.zeros(dataset.n_obs)
    parts = [np.zeros(dataset.n_obs) for _ in masks]
    for done, block in _count_blocks(dataset, params.layer, entries):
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
    for done, block in _count_blocks(dataset, params.layer, entries):
        context.progress(0.6 + 0.35 * done, "Counting cells per gene")
        seen = passes[block.cells] & (block.values > 0)
        detected += np.bincount(block.genes[seen], minlength=dataset.n_vars)

    out = context.out
    out.obs("total_counts", counts)
    out.obs("n_genes", genes)
    out.obs("percent_mt", percents[0])
    if ribo is not None:
        out.obs("percent_ribo", percents[1])
    for reason, fails in reasons.items():
        out.obs(f"qc_fail_{reason}", fails)
    out.obs("qc_pass", passes)
    out.var("n_cells", detected)
    gene_pass = detected >= params.min_cells
    out.var("gene_pass", gene_pass)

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


@dataclass(frozen=True)
class _Block:
    """Some of the matrix's stored values, with the cell and gene of each."""

    cells: np.ndarray
    genes: np.ndarray
    values: np.ndarray


def _count_blocks(
    dataset: Dataset, layer: str | None, entries: int
) -> Iterator[tuple[float, _Block]]:
    """Yield the fraction done and each block, refusing values that are not counts."""
    for done, block in _blocks(dataset, layer, entries):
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


def _blocks(
    dataset: Dataset, layer: str | None, entries: int
) -> Iterator[tuple[float, _Block]]:
    """Yield the matrix in one pass, by gene or by cell as it is stored."""
    if not isinstance(dataset, PreparedStore | AnnDataReader):
        raise TypeError(f"cannot read {type(dataset).__name__} in blocks")
    if (
        isinstance(dataset, AnnDataReader)
        and dataset.matrix_encoding(layer) != "csc_matrix"
    ):
        for row, rows in dataset.row_blocks(layer, entries):
            cells = np.repeat(np.arange(row, row + rows.shape[0]), np.diff(rows.indptr))
            yield row / dataset.n_obs, _Block(cells, rows.indices, rows.data)
        return
    indptr, indices, data = dataset.csc_parts(layer)
    total, chunk = int(indptr[-1]), (data.chunks or (1,))[0]
    # Whole chunks, so that none is decompressed twice.
    step = entries - entries % chunk if entries >= chunk else entries
    for start in range(0, total, step):
        end = min(start + step, total)
        genes = np.repeat(
            np.arange(dataset.n_vars), np.diff(np.clip(indptr, start, end))
        )
        values = np.asarray(data[start:end], np.float32)
        yield start / total, _Block(np.asarray(indices[start:end]), genes, values)


def _samples(context: StepContext, column: str | None) -> CellKeys:
    if column is None:
        return CellKeys(np.zeros(context.dataset.n_obs, np.int64), ["All cells"])
    keys = cell_keys(context, column)
    codes, names = keys.codes.astype(np.int64), list(keys.labels)
    if (codes < 0).any():
        codes = np.where(codes < 0, len(names), codes)
        names.append(NO_SAMPLE)
    # Categories without cells are not samples.
    present, codes = np.unique(codes, return_inverse=True)
    if len(present) > MAX_CATEGORIES:
        raise ValueError(
            f"cell column {column!r} has {len(present):,} different values; "
            "choose the one that holds the sample"
        )
    return CellKeys(codes, [names[i] for i in present])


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
    """Count cells per sample in bins that are even in ``log10(1 + value)``."""
    x = np.log10(1 + metric.values)
    known = ~np.isnan(x)
    low, high = _range(x[known])
    bins = _bins(x[known], low, high, HISTOGRAM_BINS)
    n = len(samples.labels)
    flat = samples.codes[known] * HISTOGRAM_BINS + bins
    table = np.bincount(flat, minlength=n * HISTOGRAM_BINS).reshape(n, HISTOGRAM_BINS)
    return {
        "metric": metric.key,
        "title": metric.title,
        "range": [low, high],
        "counts": table.tolist(),
        "lower": metric.shown(metric.lower),
        "upper": metric.shown(metric.upper),
    }


def _density(
    counts: np.ndarray, genes: np.ndarray, percent_mt: np.ndarray
) -> dict[str, Any] | None:
    """Bin counts against genes, with the median mitochondrial percentage.

    None when no cell has counts.
    """
    known = np.flatnonzero(counts > 0)
    if len(known) == 0:
        return None
    x, y = np.log10(1 + counts[known]), np.log10(1 + genes[known])
    x_range, y_range = _range(x), _range(y)
    flat = _bins(y, *y_range, DENSITY_BINS) * DENSITY_BINS
    flat += _bins(x, *x_range, DENSITY_BINS)
    # Sorted by bin, then percentage, each bin's median is in its middle.
    percent = percent_mt[known]
    order = np.lexsort((percent, flat))
    found, start, size = np.unique(flat[order], return_index=True, return_counts=True)
    ranked = percent[order]
    middle = (ranked[start + (size - 1) // 2] + ranked[start + size // 2]) / 2
    return {
        "bins": DENSITY_BINS,
        "x_range": list(x_range),
        "y_range": list(y_range),
        "x": (found % DENSITY_BINS).tolist(),
        "y": (found // DENSITY_BINS).tolist(),
        "cells": size.tolist(),
        "percent_mt": np.round(middle, 3).tolist(),
    }


def _range(x: np.ndarray) -> tuple[float, float]:
    if len(x) == 0:
        return 0.0, 1.0
    low, high = float(x.min()), float(x.max())
    return (low, high) if high > low else (low, low + 1)


def _bins(x: np.ndarray, low: float, high: float, n: int) -> np.ndarray:
    scaled = ((x - low) / (high - low) * n).astype(np.int64)
    return np.minimum(scaled, n - 1)


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    names = ("samples", "removed", "histograms", "density", "facts")
    data = {name: run.data(NAME, name) for name in names}
    return DiagnosticSet(data, list(_flags(data)))


def _flags(data: dict[str, Any]) -> Iterator[Flag]:
    facts, removed, samples = data["facts"], data["removed"], data["samples"]
    high = [
        f"{name} ({lost / cells:.0%})"
        for name, cells, lost in zip(
            samples, removed["cells"], removed["removed"], strict=True
        )
        if lost > HIGH_LOSS * cells
    ]
    if high:
        yield Flag(
            code="high_loss",
            level="warning",
            message=f"More than {HIGH_LOSS:.0%} of cells are removed from: "
            f"{', '.join(high)}. The sample may be poor, or the thresholds may not "
            "suit it.",
        )
    if facts["mt_genes"] == 0:
        yield Flag(
            code="no_mt_genes",
            level="warning",
            message="No mitochondrial genes were found, so every percentage is 0. "
            "Change the expression, or add a gene list.",
        )
    if facts["mt_missing"]:
        yield Flag(
            code="mt_genes_missing",
            level="info",
            message=f"{facts['mt_missing']} genes of the mitochondrial list are not "
            "in the dataset.",
        )
    if facts["sample_column"] is None:
        yield Flag(
            code="one_sample",
            level="info",
            message="All cells were treated as one sample. If there are several, "
            "choose the column that holds them.",
        )
    if NO_SAMPLE in samples:
        cells = removed["cells"][samples.index(NO_SAMPLE)]
        yield Flag(
            code="cells_without_sample",
            level="warning",
            message=f"{cells:,} cells have no sample. They were given thresholds of "
            "their own.",
        )


QC = Step(NAME, "Quality control", QcParams, (), _run, _diagnostics, random=False)

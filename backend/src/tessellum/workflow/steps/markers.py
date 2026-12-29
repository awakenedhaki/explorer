"""Marker genes of each group of cells, by effect size."""

from __future__ import annotations

from typing import Any, Literal

import numpy as np
import pandas as pd
from pydantic import Field

from tessellum.data.dataset import MAX_CATEGORIES
from tessellum.workflow import effects as fx
from tessellum.workflow.matrix import block_size
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.step import Check, DiagnosticSet, Step, StepContext, StepParams
from tessellum.workflow.steps.normalise import log_normalised_genes
from tessellum.workflow.steps.sample_metadata import (
    CELL_COLUMN,
    cell_keys,
)

NAME = "markers"
EFFECTS = ("auc", "cohen", "mean", "detected")
"""AUC, Cohen's d, difference in mean, log2 fold change in fraction detected."""

TOP_GENES = 5

Effect = Literal["auc", "cohen", "mean", "detected"]
Summary = Literal["mean", "min", "median", "max", "rank"]


class MarkersParams(StepParams, frozen=True):
    """Parameters of the marker step."""

    group_column: str | None = Field(
        default=None,
        title="Groups",
        description="Cell column with the groups to compare, such as leiden_r1. "
        "Cells without a value are left out.",
        json_schema_extra=CELL_COLUMN,
    )
    min_cells: int = Field(
        default=2,
        ge=2,
        title="Fewest cells",
        description="Smaller groups are left out of every comparison.",
    )
    auc_max_cells: int = Field(
        default=5000,
        ge=100,
        le=40_000,
        title="Cells for the AUC",
        description="From larger groups, this many cells are drawn at random to "
        "compute the AUC. The other effect sizes use every cell.",
    )


def _run(context: StepContext, params: MarkersParams) -> None:
    out, budget = context.out, context.memory_budget_bytes
    if params.group_column is None:
        raise ValueError("choose the cell column with the groups to compare")
    genes = np.flatnonzero(context.run.mask("qc", "gene_pass", "var"))
    codes, names, facts = _groups(context, params)
    n, pairs = len(names), len(names) * (len(names) - 1) // 2
    if pairs * len(genes) * 4 > budget / 2:
        raise ValueError(
            f"{n} groups are too many to compare in {budget / 2**30:.1f} GiB; "
            "choose a column with fewer"
        )
    cells = np.bincount(codes[codes >= 0], minlength=n)
    sampled = _sample(codes, cells, params.auc_max_cells, context.seed)
    drawn = np.minimum(cells, params.auc_max_cells)
    stats, wins = _measure(context, genes, codes, sampled, cells, drawn)

    mean, variance = stats.mean, stats.variance
    found = {name: np.empty((n, 5, len(genes)), np.float32) for name in EFFECTS}
    for group in range(n):
        context.progress(0.85 + 0.14 * group / n, "Summarising the comparisons")
        compared = {
            "auc": fx.auc(wins, drawn, group),
            "cohen": fx.cohens_d(mean, variance, group),
            "mean": fx.mean_difference(mean, group),
            "detected": fx.detected_change(stats.detected, cells, group),
        }
        for name in EFFECTS:
            found[name][group] = fx.summarise(compared[name])
    for name in EFFECTS:
        out.uns(name, found[name])
    out.uns("average", mean.astype(np.float32))
    out.uns("fraction", stats.fraction.astype(np.float32))

    labels = context.dataset.var_names()
    gene_names = [str(labels[gene]) for gene in genes]
    out.data("genes", gene_names)
    out.data("facts", {**facts, "groups": names, "cells": cells.tolist()})
    out.data("top", _top(found["auc"][:, 0], stats, gene_names))


def _groups(
    context: StepContext, params: MarkersParams
) -> tuple[np.ndarray, list[str], dict[str, Any]]:
    """Return each cell's group, -1 for none, their names, and who is left out."""
    keys = cell_keys(context, params.group_column)
    if len(keys.labels) > MAX_CATEGORIES:
        raise ValueError(
            f"cell column {params.group_column!r} has {len(keys.labels):,} different "
            "values; choose one with fewer"
        )
    codes = np.where(context.run.mask("qc", "qc_pass"), keys.codes, -1)
    cells = np.bincount(codes[codes >= 0], minlength=len(keys.labels))
    kept = np.flatnonzero(cells >= params.min_cells)
    if len(kept) < 2:
        raise ValueError(
            f"cell column {params.group_column!r} has {len(kept)} groups with at "
            f"least {params.min_cells} passing cells; markers need 2 or more"
        )
    small = np.flatnonzero((cells > 0) & (cells < params.min_cells))
    facts = {
        "column": params.group_column,
        "auc_max_cells": params.auc_max_cells,
        "left_out": [keys.labels[i] for i in small],
    }
    place = np.full(len(keys.labels) + 1, -1, np.int64)  # the last is for code -1
    place[kept] = np.arange(len(kept))
    return place[codes], [keys.labels[i] for i in kept], facts


def _sample(codes: np.ndarray, cells: np.ndarray, most: int, seed: int) -> np.ndarray:
    """Return which cells the AUC uses: all of a group, or ``most`` at random."""
    rng = np.random.default_rng(seed)
    chosen = codes >= 0
    for group in np.flatnonzero(cells > most):
        members = np.flatnonzero(codes == group)
        chosen[members] = False
        chosen[rng.choice(members, most, replace=False)] = True
    return chosen


def _measure(
    context: StepContext,
    genes: np.ndarray,
    codes: np.ndarray,
    sampled: np.ndarray,
    cells: np.ndarray,
    drawn: np.ndarray,
) -> tuple[fx.GroupStats, np.ndarray]:
    """Read every gene once, for its statistics and its comparisons of cells."""
    n = len(cells)
    place = np.full(context.dataset.n_vars, -1, np.int64)
    place[genes] = np.arange(len(genes))
    total, squares, detected = np.zeros((3, len(genes), n))
    # Genes without a value are tied everywhere.
    first, second = np.triu_indices(n, 1)
    wins = np.empty((len(first), len(genes)), np.uint32)
    wins[:] = (drawn[first] * drawn[second])[:, None]
    entries = block_size(context.memory_budget_bytes // 2)
    for done, block in log_normalised_genes(context.dataset, context.run, entries):
        context.progress(0.85 * done, "Comparing the groups")
        used = codes[block.cells] >= 0
        at, group = place[block.genes[used]], codes[block.cells[used]]
        values, chosen = block.values[used], sampled[block.cells[used]]
        if len(at) == 0:
            continue
        low, high = at[0], at[-1] + 1
        key, shape = (at - low) * n + group, (high - low, n)
        size = shape[0] * n
        total[low:high] = np.bincount(key, values, size).reshape(shape)
        squares[low:high] = np.bincount(key, values**2, size).reshape(shape)
        detected[low:high] = np.bincount(key, minlength=size).reshape(shape)
        starts = np.searchsorted(at[chosen], np.arange(low, high + 1))
        wins[:, low:high] = fx.count_above(
            starts, group[chosen], values[chosen], drawn
        ).T
    return fx.GroupStats(cells, total.T, squares.T, detected.T), wins


# Results ----------------------------------------------------------------------


def _top(score: np.ndarray, stats: fx.GroupStats, names: list[str]) -> dict[str, Any]:
    """Return each group's genes with the highest mean AUC, in every group."""
    order = [np.argsort(-row, kind="stable")[:TOP_GENES] for row in score]
    # At 0.5 or less, a gene does not mark the group.
    best = [
        [int(i) for i in o if row[i] > 0.5] for o, row in zip(order, score, strict=True)
    ]
    chosen = list(dict.fromkeys(i for genes in best for i in genes))
    return {
        "by_group": [[names[i] for i in genes] for genes in best],
        "genes": [names[i] for i in chosen],
        "mean": stats.mean[:, chosen].tolist(),
        "fraction": stats.fraction[:, chosen].tolist(),
    }


def marker_table(run: AnalysisRun, group: str) -> pd.DataFrame:
    """Return the effect sizes of every gene for one group.

    Args:
        run: A run whose ``markers`` step is done.
        group: The group.

    Returns:
        A row per gene that passed quality control: its mean and fraction
        detected in the group, and on average in the others, then each summary
        of each effect size, such as ``auc_mean``.

    Raises:
        KeyError: If the step has not been run, or there is no such group.
    """
    run.record(NAME)
    names = run.data(NAME, "facts")["groups"]
    if group not in names:
        raise KeyError(f"no group {group!r}; there are {names}")
    at = names.index(group)
    columns: dict[str, Any] = {"gene": run.data(NAME, "genes")}
    for name in ("average", "fraction"):
        values = run.array(NAME, name)
        columns[f"{name}_self"] = values[at]
        columns[f"{name}_other"] = np.delete(values, at, axis=0).mean(axis=0)
    for effect in EFFECTS:
        for summary, row in zip(fx.SUMMARIES, run.array(NAME, effect)[at], strict=True):
            columns[f"{effect}_{summary}"] = row
    table = pd.DataFrame(columns)
    ranks = {f"{effect}_rank": np.int64 for effect in EFFECTS}
    return table.astype(ranks)


def ranked(table: pd.DataFrame, effect: Effect, summary: Summary) -> pd.DataFrame:
    """Sort a marker table, the best markers first.

    Args:
        table: What ``marker_table`` returned.
        effect: The effect size to sort by.
        summary: Its summary over the other groups.

    Returns:
        The sorted table. Genes with the same rank are in order of the mean.
    """
    by = f"{effect}_{summary}"
    if summary == "rank":
        return table.sort_values(
            [by, f"{effect}_mean"], ascending=[True, False], kind="stable"
        )
    return table.sort_values(by, ascending=False, kind="stable")


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    facts = run.data(NAME, "facts")
    return DiagnosticSet({"facts": facts, "top": run.data(NAME, "top")}, checks(facts))


def checks(facts: dict[str, Any]) -> list[Check]:
    """Look at the groups that are too large or too small to use as they are.

    Args:
        facts: The step's facts.

    Returns:
        Two checks.
    """
    most = facts["auc_max_cells"]
    larger = [
        name
        for name, cells in zip(facts["groups"], facts["cells"], strict=True)
        if cells > most
    ]
    sampled = Check(
        code="auc_sampled",
        title="The AUC uses every cell",
        message=f"No group has more than {most:,} cells.",
    )
    if larger:
        sampled = Check(
            code="auc_sampled",
            level="info",
            title="The AUC uses part of the cells",
            message=f"The AUC uses {most:,} cells drawn at random from each group "
            f"with more: {_listed(larger)}. The other effect sizes use every cell.",
        )
    small = Check(
        code="small_groups",
        title="No group was left out",
        message=f"All {len(facts['groups']):,} groups have enough cells to compare.",
    )
    if facts["left_out"]:
        small = Check(
            code="small_groups",
            level="info",
            title="Small groups were left out",
            message="Groups left out for having few cells: "
            f"{_listed(facts['left_out'])}.",
        )
    return [sampled, small]


def _listed(names: list[str]) -> str:
    more = f" and {len(names) - 10} more" if len(names) > 10 else ""
    return ", ".join(names[:10]) + more


MARKERS = Step(
    NAME, "Cluster markers", MarkersParams, ("qc", "normalise"), _run, _diagnostics
)

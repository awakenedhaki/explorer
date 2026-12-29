"""Differential expression between conditions, by sample, in each cell group."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated, Any, Literal

import numpy as np
import pandas as pd
from pydantic import Field

from tessellum.workflow import pseudobulk as pb
from tessellum.workflow import pvalues as pv
from tessellum.workflow.matrix import block_size, passing, passing_blocks
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.step import Check, DiagnosticSet, Step, StepContext, StepParams
from tessellum.workflow.steps.regions import AMBIGUOUS
from tessellum.workflow.steps.regions import COLUMN as REGION
from tessellum.workflow.steps.sample_metadata import CELL_COLUMN, CellKeys, cell_keys

NAME = "de"


def _level_of(column: str) -> dict[str, Any]:
    return {"widget": "column-level", "level_of": column}


class HistogramChecks(StepParams, frozen=True):
    """When the shape of the p-value histogram raises a flag."""

    rise: float = Field(
        default=1.5,
        gt=0,
        title="Rise toward 1",
        description="The last bin is over this many times the median bin from 0.2 "
        "to 0.8. If the first bin is too, the flag is for a U shape.",
    )
    hump: float = Field(
        default=1.5,
        gt=0,
        title="Hump",
        description="The highest bin from 0.2 to 0.8 is over this many times the "
        "mean of the last 4.",
    )
    few_genes: int = Field(
        default=500,
        ge=0,
        title="Few genes",
        description="Fewer genes than this are in the histogram.",
    )
    min_mean: float = Field(
        default=5.0,
        ge=0,
        title="Fewest counts",
        description="The histogram has the genes with at least this mean count per "
        "sample. Genes with hardly any counts have p-values near 1 whatever the "
        "design. Every gene is still tested and in the results.",
    )


class DeParams(StepParams, frozen=True):
    """Parameters of the differential expression step."""

    group_column: str | None = Field(
        default=None,
        title="Cell groups",
        description="Cell column with the clusters or labels. Conditions are compared "
        "within each group.",
        json_schema_extra=CELL_COLUMN,
    )
    groups: tuple[
        Annotated[str, Field(json_schema_extra=_level_of("group_column"))], ...
    ] = Field(
        default=(),
        title="Group to test",
        description="Without any, every group is tested.",
    )
    sample_column: str | None = Field(
        default=None,
        title="Sample column",
        description="Cell column with the biological sample. Samples are the "
        "replicates; cells are not.",
        json_schema_extra=CELL_COLUMN,
    )
    condition_column: str | None = Field(
        default=None,
        title="Condition column",
        description="Cell column with the condition. Each sample has one.",
        json_schema_extra=CELL_COLUMN,
    )
    reference: str | None = Field(
        default=None,
        title="Reference level",
        description="The condition to compare with, such as control.",
        json_schema_extra=_level_of("condition_column"),
    )
    test: str | None = Field(
        default=None,
        title="Test level",
        description="Positive fold changes are higher in this condition.",
        json_schema_extra=_level_of("condition_column"),
    )
    covariate_column: str | None = Field(
        default=None,
        title="Covariate column",
        description="A difference between samples to account for, such as batch, "
        "donor or sex. Each sample has one value.",
        json_schema_extra=CELL_COLUMN,
    )
    covariate_type: Literal["categories", "number"] = Field(
        default="categories",
        title="Covariate type",
        description="categories: each value has an effect of its own, also when it "
        "is a number such as batch 2. number: the effect grows with the value, such "
        "as age.",
    )
    min_cells: int = Field(
        default=10,
        ge=1,
        title="Fewest cells",
        description="Samples with fewer cells in a group are left out of its test.",
    )
    exclude_unmatched: bool = Field(
        default=True,
        title="Leave out unmatched samples",
        description="Samples without a row in the sample table, such as Doublet or "
        "Negative.",
    )
    independent_filtering: bool = Field(
        default=True,
        title="Independent filtering",
        description="Leave genes with low counts out of the adjustment for multiple "
        "tests, where that finds more genes.",
    )
    alpha: float = Field(
        default=0.05,
        gt=0,
        lt=1,
        title="Adjusted p-value",
        description="What independent filtering aims for, and what counts as "
        "significant in the summary.",
    )
    outliers: bool = Field(
        default=True,
        title="Handle outliers",
        description="PyDESeq2's defaults: with 7 or more samples in a condition, "
        "replace a count that decides the result alone; with fewer, give no p-value.",
    )
    shrink: bool = Field(
        default=False,
        title="Shrink fold changes",
        description="Pull uncertain fold changes toward 0, for ranking and plots. "
        "P-values do not change.",
    )
    checks: HistogramChecks = Field(
        default=HistogramChecks(),
        title="Histogram checks",
        description="When the shape of the p-values raises a flag.",
    )


@dataclass(frozen=True)
class _Samples:
    """The samples to compare: those of the reference level come first."""

    names: list[str]
    tested: np.ndarray
    covariate: np.ndarray | None
    codes: np.ndarray
    """Sample of each cell; -1 for cells that are not used."""


def _run(context: StepContext, params: DeParams) -> None:
    out = context.out
    kept = passing(context.run)
    if params.group_column is None:
        raise ValueError("choose the cell column with the groups")
    groups = cell_keys(context, params.group_column)
    samples, excluded = _samples(context, params, kept.cells)
    names = _chosen(params, groups, samples.codes >= 0)
    n, genes = len(samples.names), np.flatnonzero(kept.genes)
    if len(names) * n * context.dataset.n_vars * 8 > context.memory_budget_bytes / 2:
        raise ValueError("too many groups for the memory; choose fewer to test")

    order = np.full(len(groups.labels) + 1, -1)  # the last is for code -1
    order[[groups.labels.index(name) for name in names]] = np.arange(len(names))
    at = order[groups.codes]
    place = np.where((at >= 0) & (samples.codes >= 0), at * n + samples.codes, -1)
    cells = np.bincount(place[place >= 0], minlength=len(names) * n).reshape(-1, n)

    def counts() -> Any:
        entries = block_size(context.memory_budget_bytes // 2)
        for done, block in passing_blocks(context.dataset, kept, entries):
            context.progress(0.3 * done, "Adding up the counts of each sample")
            yield block

    sums = pb.sum_counts(counts(), place, len(names) * n, context.dataset.n_vars)
    sums = sums[:, genes].reshape(len(names), n, len(genes))

    results = np.full((len(names), len(pb.RESULTS), len(genes)), np.nan)
    spread = np.full((len(names), len(pb.DISPERSIONS), len(genes)), np.nan)
    reports = []
    try:
        for i, name in enumerate(names):
            context.progress(0.3 + 0.7 * i / len(names), f"Testing {name}")
            report, fitted, tested = _test(params, samples, name, cells[i], sums[i])
            if fitted is not None:
                results[i][:, tested], spread[i][:, tested] = (
                    fitted.results,
                    fitted.dispersions,
                )
            reports.append(report)
    finally:
        pb.stop_workers()
    out.uns("results", results)
    out.uns("dispersions", spread)
    labels = context.dataset.var_names()
    out.data("genes", [str(labels[gene]) for gene in genes])
    out.data("groups", reports)
    out.data(
        "facts",
        {
            "group_column": params.group_column,
            "sample_column": params.sample_column,
            "condition_column": params.condition_column,
            "covariate_column": params.covariate_column,
            "reference": params.reference,
            "test": params.test,
            "design": _formula(params),
            "min_cells": params.min_cells,
            "alpha": params.alpha,
            "min_mean": params.checks.min_mean,
            "excluded": excluded,
        },
    )


def _formula(params: DeParams) -> str:
    parts = [params.covariate_column, params.condition_column]
    return f"~ {' + '.join(part for part in parts if part)}"


def _chosen(params: DeParams, groups: CellKeys, used: np.ndarray) -> list[str]:
    """Return the groups to test: those named, or all that have cells."""
    unknown = [name for name in params.groups if name not in groups.labels]
    if unknown:
        raise ValueError(
            f"cell column {params.group_column!r} has no group {', '.join(unknown)}"
        )
    if params.groups:
        return list(dict.fromkeys(params.groups))
    cells = np.bincount(groups.codes[used & (groups.codes >= 0)])
    found = [groups.labels[i] for i in np.flatnonzero(cells)]
    if not found:
        raise ValueError("no cell of either condition is in a group")
    return found


def _samples(
    context: StepContext, params: DeParams, passes: np.ndarray
) -> tuple[_Samples, list[str]]:
    """Return the samples of both levels, and the unmatched ones left out."""
    if params.sample_column is None or params.condition_column is None:
        raise ValueError("choose the cell columns with the sample and the condition")
    if params.reference is None or params.test is None:
        raise ValueError("choose the reference and the test level of the condition")
    if params.reference == params.test:
        raise ValueError("the reference and the test level are the same")
    sample = cell_keys(context, params.sample_column)
    condition = cell_keys(context, params.condition_column)
    for level in (params.reference, params.test):
        if level not in condition.labels:
            raise ValueError(
                f"cell column {params.condition_column!r} has no level {level!r}"
            )
    excluded = _unmatched(context, params.sample_column)
    if not params.exclude_unmatched:
        excluded = []
    out = set(excluded)
    if params.sample_column in (REGION, f"{REGION} (regions)"):
        out.add(AMBIGUOUS)  # cells of two regions are not a sample
    lost = [i for i, name in enumerate(sample.labels) if name in out]
    used = passes & (sample.codes >= 0) & ~np.isin(sample.codes, lost)
    # A sample is one replicate of one condition.
    pairs = _pairs(sample.codes, condition.codes, used & (condition.codes >= 0))
    _refuse_mixed(pairs, sample.labels, params.sample_column, params.condition_column)
    wanted = [condition.labels.index(params.reference)]
    wanted.append(condition.labels.index(params.test))
    used &= np.isin(condition.codes, wanted)
    ordered = [int(s) for level in wanted for s in pairs[pairs[:, 1] == level, 0]]
    place = np.full(len(sample.labels) + 1, -1)
    place[ordered] = np.arange(len(ordered))
    codes = np.where(used, place[sample.codes], -1)
    level_of = dict(pairs.tolist())
    tested = np.array([level_of[s] == wanted[1] for s in ordered], bool)
    covariate = _covariate(context, params, codes, [sample.labels[s] for s in ordered])
    names = [sample.labels[s] for s in ordered]
    return _Samples(names, tested, covariate, codes), excluded


def _unmatched(context: StepContext, column: str) -> list[str]:
    """Return the samples that the sample table has no row for."""
    run, step = context.run, "sample_metadata"
    if run.status(step) == "not run":
        return []
    joins = {join["table"]: join for join in run.data(step, "joins")}
    if "samples" not in joins:
        return []
    key = joins["samples"]["dataset_key"]
    if key is None:  # the samples that the cell table assigned
        key = run.record(step).parameters["cells"]["sample_column"]
    if column not in (key, f"{key} ({step})"):
        return []
    run.input_hashes([step])  # refuses a stale one
    context.inputs.add(step)
    found = run.data(step, "samples")
    described = zip(found["sample"], found["described"], strict=True)
    return [name for name, has_row in described if not has_row]


def _pairs(first: np.ndarray, second: np.ndarray, used: np.ndarray) -> np.ndarray:
    """Return the different pairs of codes among the cells used, sorted."""
    pairs = np.unique(np.stack([first[used], second[used]], axis=1), axis=0)
    return np.asarray(pairs, np.int64)


def _refuse_mixed(
    pairs: np.ndarray, samples: list[str], sample: str, column: str
) -> None:
    codes, values = np.unique(pairs[:, 0], return_counts=True)
    mixed = [samples[i] for i in codes[values > 1]]
    if mixed:
        more = f" and {len(mixed) - 5} more" if len(mixed) > 5 else ""
        raise ValueError(
            f"{sample} {', '.join(mixed[:5])}{more}: cells with different values of "
            f"{column}. A sample has one. If a donor gave several samples, use a "
            "column that tells them apart, with the donor as the covariate"
        )


def _covariate(
    context: StepContext, params: DeParams, codes: np.ndarray, names: list[str]
) -> np.ndarray | None:
    """Return the covariate of each sample."""
    column = params.covariate_column
    if column is None:
        return None
    if column in (params.condition_column, params.sample_column):
        raise ValueError(f"the covariate cannot be {column}, which is already used")
    used = codes >= 0
    if params.covariate_type == "number":
        numbers = context.column(column).values
        if numbers is None:
            raise ValueError(f"cell column {column!r} does not hold numbers")
        used &= ~np.isnan(numbers)
        levels, values = np.unique(numbers[used], return_inverse=True)
        found = np.asarray(levels, np.float64)
    else:
        keys = cell_keys(context, column)
        used &= keys.codes >= 0
        found, values = np.array(keys.labels, object), keys.codes[used]
    every = np.full(len(codes), -1, np.int64)
    every[used] = values
    pairs = _pairs(codes, every, used)
    _refuse_mixed(pairs, names, str(params.sample_column), column)
    missing = [name for i, name in enumerate(names) if i not in set(pairs[:, 0])]
    if missing:
        raise ValueError(f"these samples have no value of {column}: {_listed(missing)}")
    chosen = np.asarray(found[pairs[:, 1]])
    return chosen if params.covariate_type == "number" else chosen.astype(str)


def _test(
    params: DeParams,
    samples: _Samples,
    name: str,
    cells: np.ndarray,
    sums: np.ndarray,
) -> tuple[dict[str, Any], pb.Fit | None, np.ndarray]:
    """Test one group, if its samples allow it, and describe what was done."""
    enough = cells >= params.min_cells
    covariate = None if samples.covariate is None else samples.covariate[enough]
    design = pb.Design(samples.tested[enough], covariate)
    levels = [params.test if tested else params.reference for tested in samples.tested]
    report: dict[str, Any] = {
        "name": name,
        "samples": samples.names,
        "levels": levels,
        "covariate": None if samples.covariate is None else samples.covariate.tolist(),
        "cells": cells.tolist(),
        "used": enough.tolist(),
        "problem": design.problem(
            str(params.condition_column), params.covariate_column
        ),
        "two_samples": False,
        "findings": [],
        "notes": [],
        "histogram": None,
        "tested": 0,
        "higher": 0,
        "lower": 0,
        "pca": None,
    }
    counts = sums[enough]
    present = counts.sum(axis=0) > 0
    if len(counts) >= 3 and present.any():
        coordinates, explained = pb.sample_pca(counts[:, present])
        report["pca"] = {
            "coordinates": coordinates.tolist(),
            "explained": explained.tolist(),
        }
    if report["problem"] is not None:
        return report, None, present
    try:
        fitted = pb.fit(
            counts[:, present],
            design,
            pb.Options(
                params.independent_filtering,
                params.alpha,
                params.outliers,
                params.shrink,
            ),
        )
    except (ValueError, ArithmeticError, np.linalg.LinAlgError) as error:
        report["problem"] = f"PyDESeq2 could not fit it: {error}"
        return report, None, present
    found = dict(zip(pb.RESULTS, fitted.results, strict=True))
    checks = params.checks
    counted = pv.histogram(found["p_value"][found["base_mean"] >= checks.min_mean])
    limits = pv.Thresholds(checks.rise, checks.hump, checks.few_genes)
    significant = found["p_adjusted"] < params.alpha
    report |= {
        "two_samples": bool(min(design.tested.sum(), (~design.tested).sum()) == 2),
        "findings": pv.findings(counted, limits),
        "notes": fitted.notes,
        "histogram": counted.tolist(),
        "tested": int((~np.isnan(found["p_value"])).sum()),
        "higher": int((significant & (found["log2_fold_change"] > 0)).sum()),
        "lower": int((significant & (found["log2_fold_change"] < 0)).sum()),
    }

    return report, fitted, present


# Results ----------------------------------------------------------------------


def de_table(run: AnalysisRun, group: str) -> pd.DataFrame:
    """Return the test of every gene in one group.

    Args:
        run: A run whose ``de`` step is done.
        group: The group.

    Returns:
        A row per gene with a count in the group's samples, by p-value: base
        mean, log2 fold change, its standard error, statistic, p-value and
        Benjamini-Hochberg adjusted p-value.

    Raises:
        KeyError: If the step has not been run, or there is no such group.
        ValueError: If the group was not tested.
    """
    run.record(NAME)
    table = _table(run, group, "results", pb.RESULTS)
    return table.sort_values("p_value", kind="stable")


def dispersion_table(run: AnalysisRun, group: str) -> pd.DataFrame:
    """Return PyDESeq2's dispersions of every gene in one group.

    Args:
        run: A run whose ``de`` step is done.
        group: The group.

    Returns:
        A row per gene, in the dataset's order.

    Raises:
        KeyError: If the step has not been run, or there is no such group.
        ValueError: If the group was not tested.
    """
    run.record(NAME)
    return _table(run, group, "dispersions", pb.DISPERSIONS)


def _table(
    run: AnalysisRun, group: str, array: str, columns: tuple[str, ...]
) -> pd.DataFrame:
    reports = {report["name"]: i for i, report in enumerate(run.data(NAME, "groups"))}
    if group not in reports:
        raise KeyError(f"no group {group!r}; there are {list(reports)}")
    problem = run.data(NAME, "groups")[reports[group]]["problem"]
    if problem is not None:
        raise ValueError(f"group {group!r} was not tested: {problem}")
    values = run.array(NAME, array)[reports[group]]
    table = pd.DataFrame(dict(zip(columns, values, strict=True)))
    table.insert(0, "gene", run.data(NAME, "genes"))
    # Genes without a single count were not given to PyDESeq2.
    given = ~np.isnan(run.array(NAME, "results")[reports[group]][0])
    return pd.DataFrame(table[given])


def describe(run: AnalysisRun, group: str) -> list[str]:
    """Say how a group's test was done, for the head of a file.

    Args:
        run: A run whose ``de`` step is done.
        group: A group of it.

    Returns:
        Lines of text.
    """
    facts, record = run.data(NAME, "facts"), run.record(NAME)
    [report] = [r for r in run.data(NAME, "groups") if r["name"] == group]
    rows = list(
        zip(
            report["samples"],
            report["levels"],
            report["cells"],
            report["used"],
            strict=True,
        )
    )
    used = [f"{name} ({level}, {n} cells)" for name, level, n, use in rows if use]
    small = [f"{name} ({cells} cells)" for name, _, cells, use in rows if not use]
    lines = [
        f"Run {run.name}, group {group} of {facts['group_column']}",
        f"Design {facts['design']}, {facts['test']} against {facts['reference']}, "
        f"PyDESeq2 {record.versions.get('pydeseq2')}, counts summed by "
        f"{facts['sample_column']}",
        f"Samples: {', '.join(used)}",
    ]
    if small:
        lines.append(f"Left out, under {facts['min_cells']} cells: {', '.join(small)}")
    if report["two_samples"]:
        lines.append("A condition has only 2 samples")
    lines += [pv.MEANINGS[code] for code in report["findings"]]
    return [" ".join(line.split()) for line in [*lines, pv.CAVEAT]]


# Diagnostics ------------------------------------------------------------------


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    facts, groups = run.data(NAME, "facts"), run.data(NAME, "groups")
    data = {
        "facts": facts,
        "groups": groups,
        "meanings": pv.MEANINGS,
        "caveat": pv.CAVEAT,
    }
    return DiagnosticSet(data, checks(facts, groups))


def checks(facts: dict[str, Any], groups: list[dict[str, Any]]) -> list[Check]:
    """Look at the design and the p-values, with one check per kind of finding.

    Args:
        facts: The step's facts.
        groups: The report of each group.

    Returns:
        The checks, each naming the groups it is flagged for.
    """
    found: list[Check] = []

    def add(
        code: str,
        title: str,
        message: str,
        level: Literal["none", "info", "warning"] = "none",
    ) -> None:
        found.append(Check(code=code, title=title, message=message, level=level))

    tested = [g for g in groups if not g["problem"]]
    count = f"{len(tested):,} of {len(groups):,} groups were tested."
    stopped = [f"{g['name']}: {g['problem']}" for g in groups if g["problem"]]
    if stopped:
        message = f"Not tested. {_listed(stopped, '; ')}."
        add("not_tested", "Groups that were not tested", message, "warning")
    else:
        add("not_tested", "No group was left untested", count)
    two = [g["name"] for g in groups if g["two_samples"]]
    if two:
        message = (
            f"Only 2 samples in a condition: {_listed(two)}. With so few, the "
            "variation between samples is poorly known."
        )
        add("two_samples", "Only 2 samples in a condition", message, "warning")
    elif tested:
        message = "Each tested group has 3 or more samples in both conditions."
        add("two_samples", "No tested condition has only 2 samples", message)
    small = []
    for group in groups:
        rows = zip(group["samples"], group["used"], strict=True)
        names = [sample for sample, used in rows if not used]
        if names:
            small.append(f"{group['name']} ({_listed(names)})")
    if small:
        message = (
            f"Samples with under {facts['min_cells']} cells were left out. "
            f"{_listed(small, '; ')}."
        )
        add("small_samples", "Small samples were left out", message, "warning")
    else:
        message = f"Each has {facts['min_cells']} cells or more in every group."
        add("small_samples", "No sample was left out for its size", message)
    for code, meaning in pv.MEANINGS.items():
        named = [g["name"] for g in groups if code in g["findings"]]
        if named:
            message = f"{meaning} Groups: {_listed(named)}. {pv.CAVEAT}"
            add(code, pv.TITLES[code][0], message, "warning")
        elif tested:
            add(code, pv.TITLES[code][1], f"{count} {pv.CAVEAT}")
    if facts["excluded"]:
        message = f"Not in the sample table, so left out: {_listed(facts['excluded'])}."
        add("unmatched_samples", "Samples without a row", message, "info")
    else:
        message = "0 samples were left out for want of one."
        add("unmatched_samples", "No sample is without a row", message)
    return found


def _listed(names: list[str], by: str = ", ") -> str:
    more = f" and {len(names) - 10} more" if len(names) > 10 else ""
    return by.join(names[:10]) + more


DE = Step(
    NAME,
    "Differential expression",
    DeParams,
    ("qc",),
    _run,
    _diagnostics,
    random=False,
)

"""Give each cell its sample, and the metadata of that sample."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated, Any

import numpy as np
import pandas as pd
from pydantic import Field
from pydantic.config import JsonDict

from tessellum.data.dataset import MAX_CATEGORIES
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.step import Check, DiagnosticSet, Step, StepContext, StepParams
from tessellum.workflow.tables import EXACT_INTEGERS, read_table, typed

NAME = "sample_metadata"
EXAMPLES = 20
"""Unmatched keys listed in the diagnostic; all are counted."""

NO_SAMPLE = "(no sample)"
TABLE: JsonDict = {"widget": "table"}
TABLE_COLUMN: JsonDict = {"widget": "table-column"}
CELL_COLUMN: JsonDict = {"widget": "cell-column"}


class CellTable(StepParams, frozen=True):
    """A table with a row per cell, naming its sample."""

    file: str = Field(
        "", description="Table with one row per cell.", json_schema_extra=TABLE
    )
    key: str = Field(
        "",
        title="Cell identifiers",
        description="The table's column of cell identifiers.",
        json_schema_extra=TABLE_COLUMN,
    )
    dataset_key: str | None = Field(
        None,
        title="Match with cell column",
        description="Cell column that holds the same identifiers. "
        "Without one, the cell IDs are used.",
        json_schema_extra=CELL_COLUMN,
    )
    sample_column: str = Field(
        "",
        description="The table's column of samples.",
        json_schema_extra=TABLE_COLUMN,
    )
    ignore_case: bool = Field(
        False, description="Match identifiers whatever their capitals."
    )


class SampleTable(StepParams, frozen=True):
    """A table with a row per sample, describing it."""

    file: str = Field(
        "", description="Table with one row per sample.", json_schema_extra=TABLE
    )
    key: str = Field(
        "",
        title="Sample identifiers",
        description="The table's column of samples.",
        json_schema_extra=TABLE_COLUMN,
    )
    dataset_key: str | None = Field(
        None,
        title="Match with cell column",
        description="Cell column that holds the sample. Without one, the samples "
        "from the cell table are used.",
        json_schema_extra=CELL_COLUMN,
    )
    ignore_case: bool = Field(
        False, description="Match samples whatever their capitals."
    )
    name_columns: list[Annotated[str, Field(json_schema_extra=TABLE_COLUMN)]] = Field(
        [],
        title="Numbers that are names",
        description="Columns whose numbers are names, such as donors 1, 2 and 3. "
        "Columns of text always are.",
    )


class SampleMetadataParams(StepParams, frozen=True):
    """Parameters of the sample metadata step."""

    cells: CellTable | None = Field(
        None,
        title="Cell table",
        description="Assigns cells to samples. Use it when demultiplexing calls "
        "are not in the dataset.",
    )
    samples: SampleTable | None = Field(
        None,
        title="Sample table",
        description="Adds columns such as condition, donor or batch to every cell, "
        "through its sample.",
    )


@dataclass(frozen=True)
class CellKeys:
    """A key per cell: ``labels[codes]``, with code -1 for none."""

    codes: np.ndarray
    labels: list[str]


def _run(context: StepContext, params: SampleMetadataParams) -> None:
    if params.cells is None and params.samples is None:
        raise ValueError("choose a cell table, a sample table, or both")
    joins: list[dict[str, Any]] = []
    assigned: CellKeys | None = None
    described: np.ndarray | None = None
    if params.cells is not None:
        context.progress(0.1, "Assigning cells to samples")
        assigned = _assign(context, params.cells, joins)
    if params.samples is not None:
        context.progress(0.5, "Joining sample metadata")
        if params.samples.dataset_key is not None:
            assigned = cell_keys(context, params.samples.dataset_key)
        elif assigned is None:
            raise ValueError(
                "sample table: choose the cell column that holds the sample"
            )
        described = _describe(context, params.samples, assigned, joins)
    assert assigned is not None
    context.out.data("joins", joins)
    context.out.data("samples", _sample_sizes(assigned, described))


def _assign(
    context: StepContext, spec: CellTable, joins: list[dict[str, Any]]
) -> CellKeys:
    table = read_columns(context.run, spec.file, "cell", spec.key, spec.sample_column)
    samples = typed(table[spec.sample_column], text=True)
    assert isinstance(samples, pd.Categorical)
    if len(samples.categories) > MAX_CATEGORIES:
        raise ValueError(
            f"{spec.file}: {spec.sample_column!r} has {len(samples.categories):,} "
            f"different values; a column of samples has at most {MAX_CATEGORIES:,}"
        )
    rows = match_rows(cell_keys(context, spec.dataset_key), table, spec, "cells", joins)
    codes = _take(np.asarray(samples.codes), rows)
    labels = [str(label) for label in samples.categories]
    context.out.obs(spec.sample_column, _named(codes, labels))
    return CellKeys(codes, labels)


def _describe(
    context: StepContext,
    spec: SampleTable,
    samples: CellKeys,
    joins: list[dict[str, Any]],
) -> np.ndarray:
    table = read_columns(context.run, spec.file, "sample", spec.key, *spec.name_columns)
    rows = match_rows(samples, table, spec, "samples", joins)
    write_columns(context, table.drop(columns=spec.key), spec.name_columns, rows)
    found = np.zeros(len(samples.labels), bool)
    found[samples.codes[rows >= 0]] = True
    return found


def write_columns(
    context: StepContext, table: pd.DataFrame, names: list[str], rows: np.ndarray
) -> None:
    """Write a table's columns as cell columns.

    Args:
        context: The running step.
        table: The table, as text.
        names: Columns whose numbers are names.
        rows: The table row of each cell; -1 for none, whose values are missing.
    """
    for name in table.columns:
        values = typed(table[name], text=name in names)
        if isinstance(values, pd.Categorical):
            codes = _take(np.asarray(values.codes), rows)
            labels = [str(label) for label in values.categories]
            context.out.obs(name, _named(codes, labels))
        else:
            context.out.obs(name, np.where(rows >= 0, values[rows], np.nan))


def read_columns(
    run: AnalysisRun, file: str, field: str, *columns: str
) -> pd.DataFrame:
    """Read a table kept with the run, which must have some columns.

    Args:
        run: The run.
        file: The table's name.
        field: What the table is for, for messages.
        *columns: Columns it must have.

    Returns:
        The table, as text.

    Raises:
        KeyError: If the run has no such table.
        ValueError: If nothing was chosen, or a column is missing.
    """
    if not file:
        raise ValueError(f"{field} table: choose a file")
    table = read_table(run.table(file))
    for column in columns:
        if column not in table.columns:
            raise ValueError(
                f"{file}: no column {column!r}; it has {list(table.columns)}"
                if column
                else f"{field} table: choose the columns of {file} to use"
            )
    return table


def cell_keys(context: StepContext, column: str | None) -> CellKeys:
    """Return the key of each cell: its value in a column, or its ID.

    Args:
        context: The running step.
        column: Cell column; None for cell IDs.

    Returns:
        The keys. Whole numbers become text: 1.0 is ``1``.

    Raises:
        KeyError: If there is no such column.
        ValueError: If the column holds measurements.
    """
    if column is None:
        return CellKeys(
            np.arange(context.dataset.n_obs),
            [str(name) for name in context.dataset.obs_names()],
        )
    found = context.column(column)
    if found.codes is not None:
        return CellKeys(found.codes, found.categories)
    assert found.values is not None
    present = found.values[~np.isnan(found.values)]
    if (present % 1 != 0).any() or (np.abs(present) > EXACT_INTEGERS).any():
        raise ValueError(f"cell column {column!r} holds measurements, not identifiers")
    codes, numbers = pd.factorize(found.values)  # NaN gets code -1
    return CellKeys(codes, [str(int(number)) for number in numbers])


def cell_groups(context: StepContext, column: str | None) -> CellKeys:
    """Return the sample, or other group, of each cell.

    Args:
        context: The running step.
        column: Cell column; None for one group of all cells.

    Returns:
        A code for every cell. Cells without a value are a group of their own,
        and a category without cells is left out.

    Raises:
        KeyError: If there is no such column.
        ValueError: If the column holds measurements or too many groups.
    """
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
            "choose one with fewer, such as the sample"
        )
    return CellKeys(codes, [names[i] for i in present])


def match_rows(
    keys: CellKeys,
    table: pd.DataFrame,
    spec: CellTable | SampleTable,
    kind: str,
    joins: list[dict[str, Any]],
) -> np.ndarray:
    """Find the table row of each cell, or of anything else with a key.

    Args:
        keys: The keys to look for.
        table: The table, as text.
        spec: Its file and key column, and how to compare.
        kind: What the table describes, for the report.
        joins: The report; one entry is added.

    Returns:
        The row of each key, -1 for none.

    Raises:
        ValueError: If a key is on several rows, or none matches.
    """
    if not keys.labels:
        raise ValueError(f"cell column {spec.dataset_key!r} is empty")
    wanted = _normalised(table[spec.key], spec.ignore_case)
    given = _normalised(pd.Series(keys.labels, dtype=str), spec.ignore_case)
    repeated = table[spec.key][wanted.duplicated(keep=False)].unique()
    if len(repeated) > 0:
        raise ValueError(
            f"{spec.file}: {len(repeated):,} keys in {spec.key!r} are on more than "
            f"one row: {_listed(list(repeated))}"
        )
    row_of_label = pd.Index(wanted).get_indexer(pd.Index(given))
    rows = _take(row_of_label, keys.codes)
    if (rows < 0).all():
        raise ValueError(
            f"{spec.file}: no key matches. The table has "
            f"{_listed(list(table[spec.key][:3]))}; the dataset has "
            f"{_listed(keys.labels[:3])}"
        )
    used = np.zeros(len(table), bool)
    used[rows[rows >= 0]] = True
    cells = np.bincount(keys.codes[keys.codes >= 0], minlength=len(keys.labels))
    lost = np.flatnonzero((row_of_label < 0) & (cells > 0))
    joins.append(
        {
            "table": kind,
            "file": spec.file,
            "key": spec.key,
            "dataset_key": spec.dataset_key,
            "rows": len(table),
            "unmatched_rows": int((~used).sum()),
            "unmatched_row_keys": list(table[spec.key][~used][:EXAMPLES]),
            "cells": len(rows),
            "unmatched_cells": int((rows < 0).sum()),
            "unmatched_cell_keys": [keys.labels[i] for i in lost[:EXAMPLES]],
            "unmatched_cell_key_count": len(lost),
        }
    )
    return rows


def _normalised(keys: pd.Series, ignore_case: bool) -> pd.Series:
    trimmed = keys.str.strip()
    return trimmed.str.casefold() if ignore_case else trimmed


def _named(codes: np.ndarray, labels: list[str]) -> Any:
    return pd.Categorical.from_codes(codes.astype(np.int32), pd.Index(labels))


def _take(values: np.ndarray, at: np.ndarray) -> np.ndarray:
    """Return ``values[at]``, with -1 where ``at`` is -1."""
    return np.where(at >= 0, values[at], -1)


def _sample_sizes(samples: CellKeys, described: np.ndarray | None) -> dict[str, Any]:
    present = samples.codes[samples.codes >= 0]
    cells = np.bincount(present, minlength=len(samples.labels))
    kept = np.flatnonzero(cells)
    return {
        "sample": [samples.labels[i] for i in kept],
        "cells": cells[kept].tolist(),
        "described": None if described is None else described[kept].tolist(),
        "without_sample": int(len(samples.codes) - len(present)),
    }


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    joins, samples = run.data(NAME, "joins"), run.data(NAME, "samples")
    checks = [check for join in joins for check in join_checks(join)]
    return DiagnosticSet({"joins": joins, "samples": samples}, checks)


def join_checks(join: dict[str, Any]) -> list[Check]:
    """Look at the cells and the rows of one table that match nothing.

    Args:
        join: The report of the table.

    Returns:
        Two checks.
    """
    table, file = join["table"], join["file"]
    rows = Check(
        code=f"{table}_unmatched_rows",
        title=f"No row of {file} is left over",
        message=f"All {join['rows']:,} rows match a cell.",
    )
    cells = Check(
        code=f"{table}_unmatched_cells",
        title=f"No cell is without a row in {file}",
        message=f"All {join['cells']:,} cells have one.",
    )
    if join["unmatched_cells"] > 0:
        what = (
            f"{join['unmatched_cells']:,} of {join['cells']:,} cells have no row in "
            f"{file}, so their values are missing"
        )
        if table == "samples" and join["unmatched_cell_keys"]:
            names = _listed(join["unmatched_cell_keys"])
            what += f". Samples without a row: {names}"
        cells = Check(
            code=cells.code,
            level="warning",
            title=f"Cells without a row in {file}",
            message=f"{what}.",
        )
    if join["unmatched_rows"] > 0:
        rows = Check(
            code=rows.code,
            # A table of cells often covers cells that were filtered out.
            level="info" if table == "cells" else "warning",
            title=f"Rows of {file} that match no cell",
            message=f"{join['unmatched_rows']:,} of {join['rows']:,} rows of "
            f"{file} match no cell: {_listed(join['unmatched_row_keys'])}.",
        )
    return [cells, rows]


def _listed(keys: list[str], limit: int = 5) -> str:
    more = ", …" if len(keys) > limit else ""
    return ", ".join(repr(str(key)) for key in keys[:limit]) + more


SAMPLE_METADATA = Step(
    NAME, "Sample metadata", SampleMetadataParams, (), _run, _diagnostics, random=False
)

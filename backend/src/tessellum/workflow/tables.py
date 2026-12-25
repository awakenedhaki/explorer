"""Uploaded tables: reading them exactly, and typing their columns.

Values stay as written until a column is known to hold numbers, so that
``001``, or a condition named ``None``, is not lost on the way in.
"""

from __future__ import annotations

import csv
import io
from collections import Counter
from collections.abc import Iterable
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

MISSING = ("", "NA", "N/A", "NaN", "nan")
"""Values read as missing. ``None`` is not one: it can be a treatment."""

EXACT_INTEGERS = 1 << 24
"""Whole numbers up to this are exact in ``float32``, which columns use."""


def read_table(path: Path) -> pd.DataFrame:
    """Read a table as text, trimmed of surrounding whitespace.

    Args:
        path: A ``.csv`` or ``.tsv`` file.

    Returns:
        One text column per column of the file.

    Raises:
        ValueError: If a row or the header is malformed.
    """
    return _parse(path.read_text("utf-8"), path.name)


def check_table(text: str, name: str) -> None:
    """Refuse text that is not a table.

    Args:
        text: The file's contents.
        name: Its name, which says how columns are separated.

    Raises:
        ValueError: If a row or the header is malformed.
    """
    _parse(text, name)


def table_columns(path: Path) -> list[str]:
    """Return a table's column names.

    Args:
        path: A ``.csv`` or ``.tsv`` file.

    Returns:
        The names, in order.
    """
    with open(path, encoding="utf-8-sig", newline="") as file:
        return [name.strip() for name in next(_reader(file, path.name))]


def typed(values: pd.Series, *, text: bool) -> np.ndarray | pd.Categorical:
    """Decide what a column holds.

    Args:
        values: Text values.
        text: Take numbers as names, such as donors 1, 2 and 3.

    Returns:
        Numbers with ``NaN`` for missing, if every value is one that can be
        kept exactly enough; otherwise a categorical, in order of appearance.
    """
    present = values[~values.isin(MISSING)]
    if not text and len(present) > 0:
        numbers = pd.to_numeric(present, errors="coerce")
        padded = present.str.match(r"[+-]?0\d").any()  # 007 is a name
        whole = numbers % 1 == 0
        exact = (~whole | (numbers.abs() <= EXACT_INTEGERS)).all()
        if np.isfinite(numbers).all() and not padded and exact:
            return numbers.reindex(values.index).to_numpy(np.float64)
    return pd.Categorical(
        values.where(~values.isin(MISSING)), categories=list(present.unique())
    )


def _reader(file: Iterable[str], name: str) -> Any:
    return csv.reader(
        file, delimiter="\t" if name.lower().endswith(".tsv") else ",", strict=True
    )


def _parse(text: str, name: str) -> pd.DataFrame:
    reader = _reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), name)
    rows: list[list[str]] = []
    try:
        for row in reader:
            if not any(value.strip() for value in row):
                continue  # a blank line, or one a spreadsheet left empty
            if rows and len(row) != len(rows[0]):
                raise ValueError(
                    f"{name}: line {reader.line_num} has {len(row)} values; the "
                    f"header has {len(rows[0])}"
                )
            rows.append([value.strip() for value in row])
    except csv.Error as error:
        raise ValueError(f"{name}: line {reader.line_num}: {error}") from error
    if len(rows) < 2:
        raise ValueError(f"{name}: needs a header and at least one row")
    header = rows[0]
    repeated = [column for column, n in Counter(header).items() if n > 1]
    if repeated or "" in header:
        problem = f"repeats {repeated}" if repeated else "has a column without a name"
        raise ValueError(f"{name}: the header {problem}")
    return pd.DataFrame(rows[1:], columns=header, dtype=str)

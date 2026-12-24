"""Selection sets as CSV text. The source dataset is never changed."""

from __future__ import annotations

from collections.abc import Mapping

import numpy as np
import pandas as pd

CELL_ID = "cell_id"


def cell_ids_csv(obs_names: np.ndarray, mask: np.ndarray) -> str:
    """List the cells of one set.

    Args:
        obs_names: Every cell's identifier.
        mask: Boolean, one value per cell.

    Returns:
        CSV with one column, ``cell_id``, in the dataset's order.
    """
    return pd.DataFrame({CELL_ID: obs_names[mask]}).to_csv(
        index=False, lineterminator="\n"
    )


def annotations_csv(obs_names: np.ndarray, sets: Mapping[str, np.ndarray]) -> str:
    """List every cell with the sets it belongs to.

    ``TRUE`` and ``FALSE`` are read as booleans by both pandas and R.

    Args:
        obs_names: Every cell's identifier.
        sets: Boolean masks, one value per cell, by set name.

    Returns:
        CSV with ``cell_id`` and one column per set, in the dataset's order.

    Raises:
        ValueError: If a set is named ``cell_id``.
    """
    if CELL_ID in sets:
        raise ValueError(f"a selection set is named {CELL_ID!r}; rename it to export")
    columns = {name: np.where(mask, "TRUE", "FALSE") for name, mask in sets.items()}
    return pd.DataFrame({CELL_ID: obs_names, **columns}).to_csv(
        index=False, lineterminator="\n"
    )

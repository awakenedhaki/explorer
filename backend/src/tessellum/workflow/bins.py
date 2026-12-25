"""Counting cells in bins, for diagnostics that never hold a value per cell."""

from __future__ import annotations

from typing import Any

import numpy as np

HISTOGRAM_BINS = 60
DENSITY_BINS = 200


def log_histogram(
    values: np.ndarray, codes: np.ndarray, groups: int, offset: float = 1
) -> dict[str, Any]:
    """Count cells per group in bins that are even in ``log10(offset + value)``.

    Args:
        values: A value per cell; those without a logarithm are left out.
        codes: The group of each cell.
        groups: Number of groups.
        offset: Added before the logarithm: 1 for values that can be 0.

    Returns:
        ``offset``, the ``range`` of the logarithm, and ``counts`` per group
        and bin.
    """
    x = _log(values, offset)
    known = np.isfinite(x)
    low, high = _range(x[known])
    bins = _bins(x[known], low, high, HISTOGRAM_BINS)
    flat = codes[known] * HISTOGRAM_BINS + bins
    table = np.bincount(flat, minlength=groups * HISTOGRAM_BINS)
    return {
        "offset": offset,
        "range": [low, high],
        "counts": table.reshape(groups, HISTOGRAM_BINS).tolist(),
    }


def log_density(
    x: np.ndarray, y: np.ndarray, x_offset: float = 1
) -> tuple[dict[str, Any] | None, np.ndarray, np.ndarray]:
    """Count cells in square bins of two values, on log scales.

    Args:
        x: A value per cell.
        y: Another, 0 or more.
        x_offset: Added to ``x`` before the logarithm; 1 is added to ``y``.

    Returns:
        The bins that hold cells, or None when no cell has both logarithms;
        the cells counted; and the bin of each, as an index into those listed.
    """
    log_x, log_y = _log(x, x_offset), _log(y, 1)
    known = np.flatnonzero(np.isfinite(log_x) & np.isfinite(log_y))
    if len(known) == 0:
        return None, known, known
    log_x, log_y = log_x[known], log_y[known]
    x_range, y_range = _range(log_x), _range(log_y)
    flat = _bins(log_y, *y_range, DENSITY_BINS) * DENSITY_BINS
    flat += _bins(log_x, *x_range, DENSITY_BINS)
    found, index, size = np.unique(flat, return_inverse=True, return_counts=True)
    density = {
        "bins": DENSITY_BINS,
        "x_offset": x_offset,
        "x_range": list(x_range),
        "y_range": list(y_range),
        "x": (found % DENSITY_BINS).tolist(),
        "y": (found // DENSITY_BINS).tolist(),
        "cells": size.tolist(),
    }
    return density, known, index


def bin_medians(values: np.ndarray, index: np.ndarray) -> np.ndarray:
    """Return the median value in each bin.

    Args:
        values: A value per cell.
        index: The bin of each cell; every bin has at least one.

    Returns:
        A value per bin.
    """
    # Sorted by bin, then value, each bin's median is in its middle.
    ranked = values[np.lexsort((values, index))]
    size = np.bincount(index)
    start = np.cumsum(size) - size
    middle: np.ndarray = (
        ranked[start + (size - 1) // 2] + ranked[start + size // 2]
    ) / 2
    return middle


def _log(values: np.ndarray, offset: float) -> np.ndarray:
    with np.errstate(divide="ignore", invalid="ignore"):
        logs: np.ndarray = np.log10(offset + values)
    return logs


def _range(x: np.ndarray) -> tuple[float, float]:
    if len(x) == 0:
        return 0.0, 1.0
    low, high = float(x.min()), float(x.max())
    return (low, high) if high > low else (low, low + 1)


def _bins(x: np.ndarray, low: float, high: float, n: int) -> np.ndarray:
    scaled = ((x - low) / (high - low) * n).astype(np.int64)
    return np.minimum(scaled, n - 1)

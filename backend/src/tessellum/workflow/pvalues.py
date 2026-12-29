"""Shapes of a p-value histogram that suggest a problem.

They advise. No shape shows that a design is right, and none stops a test.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

BINS = 20
MIDDLE = slice(4, 16)
"""The bins from 0.2 to 0.8."""

CAVEAT = (
    "Investigate before relying on these results. A normal-looking histogram does "
    "not prove the design is valid."
)

MEANINGS = {
    "p_rise": "P-values rise toward 1. This can come from genes with few counts, "
    "from a sample unlike the others of its condition, or from a source of "
    "variation that the design leaves out.",
    "p_u_shape": "P-values rise toward both 0 and 1. This can come from genes with "
    "few counts, or from a source of variation that the design leaves out.",
    "p_hump": "P-values pile up in the middle. This can come from samples that are "
    "not independent, a batch that the design leaves out, or a poor estimate of the "
    "variation between samples.",
    "few_genes": "Few genes with enough counts were tested, so the shape of the "
    "histogram and the estimated variation between samples say little.",
}
"""What each finding can indicate."""

TITLES = {
    "p_rise": ("P-values rise toward 1", "P-values do not rise toward 1"),
    "p_u_shape": (
        "P-values rise toward 0 and 1",
        "P-values do not rise toward both ends",
    ),
    "p_hump": (
        "P-values pile up in the middle",
        "P-values do not pile up in the middle",
    ),
    "few_genes": ("Few genes were tested", "More than a few genes were tested"),
}
"""What a check of each finding is called: found, and not found."""


@dataclass(frozen=True)
class Thresholds:
    """When a shape is worth a flag.

    Attributes:
        rise: The last bin is over this many times the median middle bin.
        hump: The highest middle bin is over this many times the mean of the
            last 4.
        genes: Fewer genes than this are few.
    """

    rise: float = 1.5
    hump: float = 1.5
    genes: int = 500


def histogram(p_values: np.ndarray) -> np.ndarray:
    """Count p-values in 20 equal bins from 0 to 1.

    Args:
        p_values: Nominal p-values; NaN for genes that were not tested.

    Returns:
        Genes in each bin.
    """
    counts, _ = np.histogram(p_values[~np.isnan(p_values)], BINS, (0, 1))
    return np.asarray(counts)


def findings(counts: np.ndarray, limits: Thresholds) -> list[str]:
    """Return what is suspect about a histogram.

    Args:
        counts: What ``histogram`` returned.
        limits: The thresholds.

    Returns:
        Keys of ``MEANINGS``; none when nothing is.
    """
    if counts.sum() == 0:
        return ["few_genes"]
    found = []
    level = limits.rise * np.median(counts[MIDDLE])
    if counts[-1] > level:
        found.append("p_u_shape" if counts[0] > level else "p_rise")
    if counts[MIDDLE].max() > limits.hump * counts[-4:].mean():
        found.append("p_hump")
    if counts.sum() < limits.genes:
        found.append("few_genes")
    return found

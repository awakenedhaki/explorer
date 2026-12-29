"""Stain separation: how much of each stain a brightfield pixel holds.

This is the reference for what the interface draws. The amounts are for
looking at, not for measuring.
"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np

Vector = tuple[float, float, float]

VECTORS: dict[str, Vector] = {
    "Hematoxylin": (0.65, 0.70, 0.29),
    "Eosin": (0.07, 0.99, 0.11),
    "DAB": (0.27, 0.57, 0.78),
}
"""Optical density in red, green and blue, from Ruifrok and Johnston (2001)."""


def stain_matrix(vectors: Sequence[Vector]) -> np.ndarray:
    """The stains as rows of length 1.

    Args:
        vectors: The optical density of two or three stains.

    Returns:
        A 3 x 3 matrix. With two stains, the third row is at right angles to
        both, and its amount is the residual.
    """
    rows = [np.asarray(v, float) / np.linalg.norm(v) for v in vectors]
    if len(rows) == 2:
        residual = np.cross(rows[0], rows[1])
        rows.append(residual / np.linalg.norm(residual))
    return np.array(rows)


def separate(
    pixels: np.ndarray,
    vectors: Sequence[Vector],
    background: Vector = (255.0, 255.0, 255.0),
) -> np.ndarray:
    """Separate pixels into the amounts of their stains.

    Args:
        pixels: Red, green and blue from 0 to 255 on the last axis.
        vectors: The optical density of two or three stains.
        background: The colour of a place without tissue.

    Returns:
        The amounts, in the shape of ``pixels``: optical densities along each
        stain. They can be negative.
    """
    density = -np.log10(np.maximum(pixels, 1.0) / np.asarray(background))
    amounts: np.ndarray = density @ np.linalg.inv(stain_matrix(vectors))
    return amounts

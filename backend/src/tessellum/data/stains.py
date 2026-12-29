"""Stain separation: how much of each stain a brightfield pixel holds.

This is the reference for what the interface draws. The amounts are for
looking at, not for measuring.
"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np

from tessellum.data.images import SampleImage, to_rgb8
from tessellum.selection import select_points

Vector = tuple[float, float, float]

VECTORS: dict[str, Vector] = {
    "Hematoxylin": (0.65, 0.70, 0.29),
    "Eosin": (0.07, 0.99, 0.11),
    "DAB": (0.27, 0.57, 0.78),
}
"""Optical density in red, green and blue, from Ruifrok and Johnston (2001)."""

WHITE: Vector = (255.0, 255.0, 255.0)
MAX_BOX = 1000
"""Pixels along each side of the part of an image that a box may cover."""
MIN_DENSITY = 0.15
"""A box with less optical density than this shows hardly any stain."""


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
    background: Vector = WHITE,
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


def box_pixels(image: SampleImage, corners: Sequence[Sequence[float]]) -> np.ndarray:
    """The pixels of a colour image whose centres are in a box.

    Args:
        image: The image; it is read at full resolution.
        corners: The box's corners in order, in pixel edges ``[x, y]``. On a
            turned image, the box is turned too.

    Returns:
        ``uint8`` array ``(n, 3)``.

    Raises:
        ValueError: If the image has channels rather than colours, or the box
            is too large or covers no pixel.
    """
    if image.kind != "colour":
        raise ValueError("stains can be read from colour images only")
    ring = np.asarray(corners, float)
    size = np.array([image.levels[0].width, image.levels[0].height])
    low = np.clip(np.floor(ring.min(axis=0)), 0, size).astype(int)
    high = np.clip(np.ceil(ring.max(axis=0)), 0, size).astype(int)
    width, height = (high - low).tolist()
    if max(width, height) > MAX_BOX:
        raise ValueError(
            f"the box covers {width:,} by {height:,} pixels, and may cover {MAX_BOX:,} "
            f"by {MAX_BOX:,}; zoom in and draw a smaller one"
        )
    rows, cols = slice(low[1], high[1]), slice(low[0], high[0])
    y, x = np.mgrid[rows, cols]
    centres = np.column_stack([x.ravel(), y.ravel()]) + 0.5
    inside = select_points(centres, ring.tolist())
    if len(inside) == 0:
        raise ValueError("the box covers no pixel of the image; draw it on the tissue")
    stored = image.levels[0].read(rows, cols, slice(3))
    found: np.ndarray = to_rgb8(image, stored).reshape(-1, 3)[inside]
    return found


def background_of(pixels: np.ndarray) -> Vector:
    """The colour of a place without tissue.

    Args:
        pixels: Red, green and blue from 0 to 255, shape ``(n, 3)``.

    Returns:
        The median of each colour, at least 1.
    """
    red, green, blue = np.maximum(np.rint(np.median(pixels, axis=0)), 1).tolist()
    return red, green, blue


def vector_of(pixels: np.ndarray, background: Vector = WHITE) -> Vector:
    """The vector of the stain that some pixels show.

    Args:
        pixels: Red, green and blue from 0 to 255, shape ``(n, 3)``.
        background: The colour of a place without tissue.

    Returns:
        The median optical density of each colour, scaled to length 1.

    Raises:
        ValueError: If the pixels have almost no colour.
    """
    density = -np.log10(np.maximum(pixels, 1.0) / np.asarray(background))
    median = np.maximum(np.median(density, axis=0), 0)
    length = float(np.linalg.norm(median))
    if length < MIN_DENSITY:
        raise ValueError(
            f"the box has almost no colour: its optical density is {length:.2f}, and a "
            f"stain needs {MIN_DENSITY}; draw it where the stain is strong"
        )
    red, green, blue = (median / length).round(4).tolist()
    return red, green, blue

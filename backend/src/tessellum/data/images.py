"""Tissue images: pyramids of 8-bit RGB levels, and where they sit.

Pixel coordinates here are pixel edges: pixel ``(col, row)`` covers
``[col, col + 1) x [row, row + 1)``, so its centre is at ``(col + 0.5,
row + 0.5)``. A ``SampleImage`` carries the 3 x 3 affine from level-0 pixel
coordinates to the sample's coordinates, and each level's scale relative to
level 0.

Scanpy stores spot positions so that ``position * scalef`` is a pixel index
whose centre is at that index; that is half a pixel from the edge
convention, and ``scanpy_affine`` accounts for it.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np

TILE = 256
COARSEST = 512
"""Levels halve until the longest side is at most this many pixels."""
CUTOFF_PERCENTILES = (0.5, 99.5)

COLOURS = [["r", "g", "b"], ["red", "green", "blue"]]
UNNAMED = re.compile(r"(channel)?[\s:_-]*[\d:]*")
"""Names that say nothing, such as ``0`` or ``Channel 1``, in lower case."""


@dataclass(frozen=True)
class ImageLevel:
    """One resolution of an image, read a region at a time as 8-bit RGB."""

    height: int
    width: int
    read: Callable[[slice, slice], np.ndarray]
    """Rows and columns to a ``uint8`` array of shape ``(h, w, 3)``."""
    scale: tuple[float, float] = (1.0, 1.0)
    """Level-0 pixels per pixel of this level, along x then y."""


@dataclass(frozen=True)
class SampleImage:
    """A sample's tissue image, as a pyramid, finest level first."""

    levels: list[ImageLevel]
    to_sample: np.ndarray
    """3 x 3 affine from level-0 pixel edges ``(u, v, 1)`` to sample ``(x, y, 1)``."""
    cutoffs: list[float] | None = None
    """Low and high values mapped to 0 and 255, when the source had more bits."""
    name: str = ""
    """Which source image this is, such as ``hires``."""


def scanpy_affine(index_affine: np.ndarray) -> np.ndarray:
    """The pixel-edge to sample affine, from scanpy's sample to pixel-index one.

    Args:
        index_affine: 2 x 3 (or 3 x 3) affine from sample ``(x, y, 1)`` to the
            pixel index whose centre is at that position.

    Returns:
        3 x 3 affine from pixel edges to sample coordinates.
    """
    forward = np.eye(3)
    forward[:2] = np.asarray(index_affine, dtype=np.float64)[:2]
    centre = np.array([[1.0, 0.0, 0.5], [0.0, 1.0, 0.5], [0.0, 0.0, 1.0]])
    return np.linalg.inv(centre @ forward)


def is_colour(names: Sequence[str], dtype: np.dtype) -> bool:
    """Tell a colour image from one whose planes are channels, such as stains.

    Args:
        names: The name of each plane; empty for one without a name.
        dtype: The type of the pixels.

    Returns:
        True if the planes are named red, green and blue, with or without
        transparency, or if they are three 8-bit planes without names.
    """
    plain = [name.strip().lower() for name in names]
    if plain[:3] in COLOURS and plain[3:] in ([], ["a"], ["alpha"]):
        return True
    unnamed = all(UNNAMED.fullmatch(name) for name in plain)
    return len(plain) == 3 and dtype == np.uint8 and unnamed


def to_rgb8(pixels: np.ndarray, cutoffs: list[float] | None) -> np.ndarray:
    """Convert an image region to 8-bit RGB.

    Grey images become three equal channels. Of four channels the last is
    transparency, and is dropped: ``is_colour`` tells whether they are colours.
    Of any other number the first is kept, as grey. Floats in [0, 1] scale by
    255; other types map ``cutoffs`` to 0 and 255.

    Args:
        pixels: ``(h, w)`` or ``(h, w, c)``.
        cutoffs: Low and high values, for images that are not 8-bit.

    Returns:
        ``uint8`` array of shape ``(h, w, 3)``.
    """
    if pixels.ndim == 2:
        pixels = pixels[:, :, None]
    if pixels.shape[2] == 4:
        pixels = pixels[:, :, :3]  # drop alpha
    elif pixels.shape[2] != 3:
        pixels = pixels[:, :, :1]
    if pixels.dtype == np.uint8:
        out = pixels
    elif cutoffs is None and np.issubdtype(pixels.dtype, np.floating):
        out = np.clip(np.rint(pixels * 255.0), 0, 255).astype(np.uint8)
    else:
        low, high = cutoffs if cutoffs is not None else (0.0, 255.0)
        span = max(high - low, 1e-12)
        scaled = (pixels.astype(np.float64) - low) / span * 255.0
        out = np.clip(np.rint(scaled), 0, 255).astype(np.uint8)
    return np.repeat(out, 3, axis=2) if out.shape[2] == 1 else np.ascontiguousarray(out)


def cutoffs_for(pixels: np.ndarray) -> list[float] | None:
    """The 0.5th and 99.5th percentiles, for images that are not 8-bit.

    Floats already in [0, 1] and 8-bit images need none.

    Args:
        pixels: The image, or a coarse level of it.

    Returns:
        ``[low, high]``, or None.
    """
    if pixels.dtype == np.uint8:
        return None
    if (
        np.issubdtype(pixels.dtype, np.floating)
        and pixels.min() >= 0
        and pixels.max() <= 1
    ):
        return None
    low, high = np.percentile(pixels, CUTOFF_PERCENTILES)
    return [float(low), float(high)]


def halve(pixels: np.ndarray) -> np.ndarray:
    """Average 2 x 2 blocks; an odd last row or column is repeated first.

    Args:
        pixels: ``uint8`` array ``(h, w, 3)``.

    Returns:
        ``uint8`` array ``(ceil(h / 2), ceil(w / 2), 3)``.
    """
    h, w = pixels.shape[:2]
    padded = np.pad(pixels, ((0, h % 2), (0, w % 2), (0, 0)), mode="edge")
    blocks = padded.reshape(padded.shape[0] // 2, 2, padded.shape[1] // 2, 2, 3)
    return np.rint(blocks.mean(axis=(1, 3))).astype(np.uint8)


def region_reader(array: Any) -> Callable[[slice, slice], np.ndarray]:
    """A ``read`` function over an array-like of shape ``(h, w, 3)``.

    Args:
        array: A numpy, zarr or similar array of 8-bit RGB.

    Returns:
        A function from rows and columns to a numpy array.
    """

    def read(rows: slice, cols: slice) -> np.ndarray:
        return np.asarray(array[rows, cols])

    return read


def in_memory_pyramid(level0: np.ndarray) -> list[ImageLevel]:
    """Levels halving from an 8-bit RGB image until it is small enough.

    Args:
        level0: ``uint8`` array ``(h, w, 3)``.

    Returns:
        The levels, finest first; level k scales by 2^k.
    """
    arrays = [level0]
    while max(arrays[-1].shape[:2]) > COARSEST:
        arrays.append(halve(arrays[-1]))
    return [
        ImageLevel(
            a.shape[0],
            a.shape[1],
            region_reader(a),
            (float(2**k), float(2**k)),
        )
        for k, a in enumerate(arrays)
    ]


def tile(image: SampleImage, level: int, col: int, row: int) -> np.ndarray:
    """One tile of a level: up to ``TILE`` x ``TILE`` pixels, smaller at edges.

    Args:
        image: The image.
        level: Level index, 0 the finest.
        col: Tile column.
        row: Tile row.

    Returns:
        ``uint8`` array ``(h, w, 3)``.

    Raises:
        KeyError: If the level or tile is outside the image.
    """
    if not 0 <= level < len(image.levels):
        raise KeyError(f"no image level {level}; there are {len(image.levels)}")
    lv = image.levels[level]
    if not (0 <= row * TILE < lv.height and 0 <= col * TILE < lv.width):
        raise KeyError(f"no tile ({col}, {row}) at level {level}")
    rows = slice(row * TILE, min((row + 1) * TILE, lv.height))
    cols = slice(col * TILE, min((col + 1) * TILE, lv.width))
    return lv.read(rows, cols)

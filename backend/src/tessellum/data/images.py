"""Tissue images: pyramids of the source's channels, and where they sit.

``uint8`` and ``uint16`` pixels are kept as they are. Other types are stored as
``uint16`` with a linear scaling per channel, so that
``value = stored * scale + offset``.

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
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass
from functools import cache
from typing import Any, Literal, Protocol

import numpy as np
from pydantic import BaseModel, ValidationInfo, field_validator

TILE = 256
SHARD = 4 * TILE
"""Tiles are stored in files of 4 x 4; an image is read in bands as high."""
COARSEST = 512
"""Levels halve until the longest side is at most this many pixels."""
AUTO_PERCENTILES = (0.5, 99.5)
BINS = 256
ALL = slice(None)

Kind = Literal["colour", "channels"]
Scaling = tuple[float, float]
"""Scale and offset, from stored to source values."""
UNIT: Scaling = (1 / 65535, 0.0)
"""The scaling of colours that the source has as fractions, from 0 to 1."""

COLOURS = [["r", "g", "b"], ["red", "green", "blue"]]
UNNAMED = re.compile(r"(?:channel)?[\s:_-]*(?:\d+:)*(\d*)")
"""Names that may only number the planes, such as ``0``, ``Channel 1`` or
``channel:0:2``, in lower case. The group is the plane's number."""


class Read(Protocol):
    """Reads rows, columns and channels, to an array ``(h, w, c)`` as stored."""

    def __call__(self, rows: slice, cols: slice, channels: slice = ALL) -> np.ndarray:
        """Read a region."""
        ...


class Channel(BaseModel, frozen=True):
    """One channel, described from the coarsest level, in the source's values.

    Attributes:
        name: Its name in the source, or ``Channel 1`` and so on.
        limits: Lowest and highest value.
        auto: The range to show it at first: the 0.5th and 99.5th percentiles
            of the pixels above the lowest value, which is that of empty ones.
            The limits when those are equal, as with only two values.
        histogram: Pixels in each of 256 equal bins between the limits.
    """

    name: str
    limits: tuple[float, float]
    auto: tuple[float, float]
    histogram: list[int]

    @field_validator("auto")
    @classmethod
    def _not_empty(
        cls, auto: tuple[float, float], info: ValidationInfo
    ) -> tuple[float, float]:
        # Here, so that it holds for images that were stored without it too.
        return auto if auto[0] < auto[1] else info.data.get("limits", auto)


@dataclass(frozen=True)
class ImageLevel:
    """One resolution of an image, read a region at a time."""

    height: int
    width: int
    read: Read
    scale: tuple[float, float] = (1.0, 1.0)
    """Level-0 pixels per pixel of this level, along x then y."""


@dataclass(frozen=True)
class SampleImage:
    """A sample's tissue image, as a pyramid, finest level first."""

    levels: list[ImageLevel]
    to_sample: np.ndarray
    """3 x 3 affine from level-0 pixel edges ``(u, v, 1)`` to sample ``(x, y, 1)``."""
    name: str
    """Which source image this is, such as ``hires``."""
    channels: list[Channel]
    kind: Kind
    scaling: list[Scaling] | None = None
    """One per channel, from stored to source values; None when they are equal."""
    cutoffs: list[float] | None = None
    """The values that version 0.2.0 or earlier mapped to 0 and 255, when it
    reduced a source with more bits. None when the values were kept."""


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
        transparency, or if they are three 8-bit planes without names. Names
        that only count the planes, from 0 or 1, are none; other numbers, such
        as wavelengths, are names.
    """
    plain = [name.strip().lower() for name in names]
    if plain[:3] in COLOURS and plain[3:] in ([], ["a"], ["alpha"]):
        return True
    if len(plain) != 3 or dtype != np.uint8:
        return False
    numbers = [m[1] for name in plain if (m := UNNAMED.fullmatch(name))]
    return numbers in (["", "", ""], ["0", "1", "2"], ["1", "2", "3"])


def name_channels(names: Sequence[str], kind: Kind) -> list[str]:
    """Give every channel a name of its own.

    Args:
        names: The names in the source; empty for a channel without one.
        kind: What the image is.

    Returns:
        ``Red``, ``Green`` and ``Blue`` for a colour image. For others, the
        names in the source, with ``Channel 1`` and so on for those that are
        empty, and a number after one that is taken.
    """
    if kind == "colour":
        return ["Red", "Green", "Blue"]
    found: list[str] = []
    for i, name in enumerate(names, 1):
        base = name.strip() or f"Channel {i}"
        unique, n = base, 2
        while unique in found:
            unique, n = f"{base} ({n})", n + 1
        found.append(unique)
    return found


def describe_channels(
    coarsest: np.ndarray, names: Sequence[str], scaling: list[Scaling] | None
) -> list[Channel]:
    """Describe each channel from the coarsest level.

    Args:
        coarsest: Its pixels as stored, ``(h, w, c)``.
        names: The channels' names.
        scaling: From stored to source values, for each channel.

    Returns:
        The channels.
    """
    found = []
    planes = np.moveaxis(to_source(coarsest, scaling), -1, 0)
    for name, values in zip(names, planes, strict=True):
        low, high = _automatic_range(values)
        found.append(
            Channel(
                name=name,
                limits=(float(values.min()), float(values.max())),
                auto=(low, high),
                histogram=_histogram(values),
            )
        )
    return found


def _automatic_range(values: np.ndarray) -> tuple[float, float]:
    # Scanners fill what they did not scan with one value, often most of the
    # image. Counted in, it would leave the tissue no room between the two.
    signal = values[values > values.min()]
    low, high = np.percentile(signal if signal.size else values, AUTO_PERCENTILES)
    return float(low), float(high)


def _histogram(values: np.ndarray) -> list[int]:
    try:
        found = np.histogram(values, BINS)[0]
    except ValueError:
        # Between values that hardly differ there is no room for the edges of
        # the bins, unless they are counted from the lowest.
        found = np.histogram(values - values.min(), BINS)[0]
    return [int(n) for n in found]


def scaling_for(
    dtype: np.dtype, parts: Iterable[tuple[slice, np.ndarray]], n: int, kind: Kind
) -> list[Scaling] | None:
    """Choose how values are stored in 16 bits; look at all of them if needed.

    Args:
        dtype: The type of the source's pixels.
        parts: All its pixels, a part ``(h, w, c)`` at a time, each with the
            channels it holds. Not read for ``uint8`` and ``uint16``, which are
            stored as they are.
        n: How many channels there are.
        kind: What the image is. Each channel has a scaling of its own, so that
            a bright one takes no detail from a faint one. Colours share one.
            Fractions of a colour are of 1, not of the brightest pixel.

    Returns:
        Scale and offset of each channel, or None when values are stored as
        they are. Whole numbers of a channel that span no more than 16 bits are
        stored exactly.
    """
    if dtype.kind == "u" and dtype.itemsize <= 2:
        return None
    low, high = [np.inf] * n, [-np.inf] * n
    for channels, part in parts:
        planes = np.moveaxis(part, -1, 0)
        for c, plane in zip(range(n)[channels], planes, strict=True):
            found = plane[np.isfinite(plane)]
            if found.size:
                low[c] = min(low[c], float(found.min()))
                high[c] = max(high[c], float(found.max()))
    if kind == "colour":
        low, high = [min(low)] * n, [max(high)] * n
    return [_scaling(dtype, *ends, kind) for ends in zip(low, high, strict=True)]


def _scaling(dtype: np.dtype, low: float, high: float, kind: Kind) -> Scaling:
    if low > high:
        return (1.0, 0.0)  # nothing but missing values
    if dtype.kind == "f" and kind == "colour" and low >= 0 and high <= 1:
        return UNIT
    if dtype.kind != "f" and high - low <= 65535:
        return (1.0, low)
    return ((high - low) / 65535 or 1.0, low)


def to_stored(pixels: np.ndarray, scaling: list[Scaling] | None) -> np.ndarray:
    """Convert source values to the ones that are stored.

    Args:
        pixels: Source values, ``(h, w, c)``.
        scaling: From stored to source values, for each of these channels; None
            to keep them.

    Returns:
        ``uint8`` or ``uint16``, in this computer's byte order. Missing values
        become the lowest.
    """
    if scaling is None:
        return pixels.astype(pixels.dtype.newbyteorder("="), copy=False)
    scale, offset = np.asarray(scaling, np.float64).T
    found = (pixels.astype(np.float64) - offset) / scale
    found = np.nan_to_num(found, nan=0.0, posinf=65535.0, neginf=0.0)
    return np.clip(np.rint(found), 0, 65535).astype(np.uint16)


def to_source(stored: np.ndarray, scaling: list[Scaling] | None) -> np.ndarray:
    """Convert stored values back to those of the source.

    Args:
        stored: Pixels as stored, ``(h, w, c)``.
        scaling: Scale and offset of each of these channels, or None.

    Returns:
        Source values.
    """
    if scaling is None:
        return stored
    scale, offset = np.asarray(scaling, np.float64).T
    return np.asarray(stored * scale + offset)


def halve(pixels: np.ndarray) -> np.ndarray:
    """Average 2 x 2 blocks; an odd last row or column is repeated first.

    Args:
        pixels: ``uint8`` or ``uint16`` array ``(h, w, c)``.

    Returns:
        Array ``(ceil(h / 2), ceil(w / 2), c)`` of the same type.
    """
    h, w, c = pixels.shape
    padded = np.pad(pixels, ((0, h % 2), (0, w % 2), (0, 0)), mode="edge")
    blocks = padded.reshape(padded.shape[0] // 2, 2, padded.shape[1] // 2, 2, c)
    return np.rint(blocks.mean(axis=(1, 3))).astype(pixels.dtype)


def level_sizes(height: int, width: int) -> list[tuple[int, int]]:
    """Heights and widths, halving until the longest side is small enough.

    Args:
        height: Rows of the image.
        width: Its columns.

    Returns:
        The size of each level, finest first.
    """
    sizes = [(height, width)]
    while max(sizes[-1]) > COARSEST:
        sizes.append(((sizes[-1][0] + 1) // 2, (sizes[-1][1] + 1) // 2))
    return sizes


def region_reader(array: Any) -> Read:
    """A ``read`` function over an array-like of shape ``(h, w, c)``.

    Args:
        array: A numpy, zarr or similar array.

    Returns:
        A function from rows, columns and channels to a numpy array.
    """

    def read(rows: slice, cols: slice, channels: slice = ALL) -> np.ndarray:
        return np.asarray(array[rows, cols, channels])

    return read


def pyramid(height: int, width: int, read: Read) -> list[ImageLevel]:
    """Levels halving from an image that has only one, until it is small enough.

    The finest is read when needed. The others are made in memory at first use,
    from bands of it.

    Args:
        height: Rows of the image.
        width: Its columns.
        read: Reads a region of it, as stored.

    Returns:
        The levels, finest first; level k scales by 2^k.
    """
    sizes = level_sizes(height, width)

    @cache
    def smaller(k: int) -> np.ndarray:
        finer = reader(k - 1)
        rows = range(0, sizes[k - 1][0], SHARD)
        return np.concatenate([halve(finer(slice(r, r + SHARD), ALL)) for r in rows])

    def reader(k: int) -> Read:
        if k == 0:
            return read

        def read_smaller(rows: slice, cols: slice, channels: slice = ALL) -> np.ndarray:
            return smaller(k)[rows, cols, channels]

        return read_smaller

    return [
        ImageLevel(rows, cols, reader(k), (2.0**k, 2.0**k))
        for k, (rows, cols) in enumerate(sizes)
    ]


def create_level(
    root: Any, name: str, shape: tuple[int, int, int], dtype: Any, kind: Kind
) -> Any:
    """Create the array of one level.

    Args:
        root: The Zarr group.
        name: Where in it.
        shape: Rows, columns and channels.
        dtype: ``uint8`` or ``uint16``.
        kind: Colours are kept together. Each of other channels has its own
            tiles, so that a hidden one is not read.

    Returns:
        The array.
    """
    together = shape[2] if kind == "colour" else 1
    return root.create_array(
        name,
        shape=shape,
        dtype=dtype,
        chunks=(TILE, TILE, together),
        shards=(SHARD, SHARD, together),
    )


def bands(height: int, channels: int, kind: Kind) -> Iterator[tuple[slice, slice]]:
    """Rows and channels to read and write at a time, in step with the files.

    Args:
        height: Rows of the level.
        channels: How many channels it has.
        kind: As for ``create_level``.

    Yields:
        Rows and channels.
    """
    step = channels if kind == "colour" else 1
    for row in range(0, height, SHARD):
        for c in range(0, channels, step):
            yield slice(row, min(row + SHARD, height)), slice(c, c + step)


def tile(
    image: SampleImage, level: int, col: int, row: int, channels: slice = ALL
) -> np.ndarray:
    """One tile of a level: up to ``TILE`` x ``TILE`` pixels, smaller at edges.

    Args:
        image: The image.
        level: Level index, 0 the finest.
        col: Tile column.
        row: Tile row.
        channels: Which channels.

    Returns:
        Array ``(h, w, c)``, as stored.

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
    return lv.read(rows, cols, channels)


def channel_tile(
    image: SampleImage, level: int, col: int, row: int, channel: int
) -> np.ndarray:
    """One channel of a tile, for the interface to draw.

    Args:
        image: The image.
        level: Level index, 0 the finest.
        col: Tile column.
        row: Tile row.
        channel: Channel index.

    Returns:
        Array ``(h, w)``, as stored.

    Raises:
        KeyError: If the level, tile or channel is outside the image.
    """
    if not 0 <= channel < len(image.channels):
        raise KeyError(f"no channel {channel}; there are {len(image.channels)}")
    return tile(image, level, col, row, slice(channel, channel + 1))[..., 0]


def rgb8_tile(image: SampleImage, level: int, col: int, row: int) -> np.ndarray:
    """One tile as 8-bit RGB: colours as they are, or the first channel in grey.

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
    out = to_rgb8(image, tile(image, level, col, row, _shown(image)))
    return np.repeat(out, 3, axis=2) if out.shape[2] == 1 else np.ascontiguousarray(out)


def _shown(image: SampleImage) -> slice:
    return slice(3) if image.kind == "colour" else slice(1)


def to_rgb8(image: SampleImage, out: np.ndarray) -> np.ndarray:
    """Stored colours, or the first channel, as they are drawn in 8 bits.

    Pixels of more than 8 bits are drawn from the lowest to the highest
    automatic range of the channels shown.

    Args:
        image: The image.
        out: Stored pixels of its colours, or of its first channel.

    Returns:
        ``uint8`` array of the same shape.
    """
    shown = _shown(image)
    if out.dtype != np.uint8:
        ranges = [channel.auto for channel in image.channels[shown]]
        low, high = min(r[0] for r in ranges), max(r[1] for r in ranges)
        scaling = image.scaling and image.scaling[shown]
        if image.kind == "colour" and scaling and scaling[0] == UNIT:
            low, high = 0.0, 1.0
        span = high - low or 1.0  # all of one value: drawn at 0
        scaled = (to_source(out, scaling) - low) / span * 255.0
        out = np.clip(np.rint(scaled), 0, 255).astype(np.uint8)
    return out

"""Images added to a run: TIFF files copied as pyramids of 8-bit tiles."""

from __future__ import annotations

import datetime as dt
import shutil
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from xml.etree import ElementTree

import numpy as np
import zarr
from pydantic import BaseModel

from tessellum.data.images import (
    COARSEST,
    TILE,
    ImageLevel,
    SampleImage,
    cutoffs_for,
    halve,
    is_colour,
    region_reader,
    to_rgb8,
)
from tessellum.workflow.run import AnalysisRun, check_name

SHARD = 4 * TILE
"""Tiles are stored in files of 4 x 4; an image is read in bands as high."""

SAMPLE_STEPS = 512
"""Rows and columns looked at to choose how values become 8 bits."""

RESERVED = ("hires", "lowres", "fullres")
"""Names that tissue images inside datasets have."""


class RunImage(BaseModel, frozen=True):
    """An image kept with a run.

    Attributes:
        name: Its name.
        source: The file it was read from.
        source_bytes: That file's size.
        source_modified: When that file was last changed, UTC.
        levels: Height and width of each level, finest first; each is half
            the one before.
        cutoffs: Values mapped to 0 and 255, when the file has more bits.
        added: When it was added, UTC.
    """

    name: str
    source: str
    source_bytes: int
    source_modified: dt.datetime
    levels: list[tuple[int, int]]
    cutoffs: list[float] | None
    added: dt.datetime


def add_image(
    run: AnalysisRun,
    path: Path,
    name: str,
    progress: Callable[[float, str], None] = lambda fraction, message: None,
) -> RunImage:
    """Copy a TIFF or OME-TIFF into a run, as a pyramid.

    The file is read a band at a time and is not changed. Of an image with
    several planes or series the first is taken. Of one whose channels are not
    colours, such as stains, the first is shown in grey.

    Args:
        run: The run.
        path: The file.
        name: What to call it: letters, digits, ``.``, ``-`` and ``_``.
        progress: Receives the fraction done and a message; may raise to stop.

    Returns:
        The image's description.

    Raises:
        FileExistsError: If the run has an image of that name.
        FileNotFoundError: If there is no such file.
        ValueError: If the name cannot be used, or the file cannot be read.
    """
    check_name(name)
    if name in RESERVED:
        raise ValueError(f"{name!r} is what datasets call their own images")
    final = _folder(run, name)
    if final.exists():
        raise FileExistsError(f"run {run.name!r} already has an image {name!r}")
    if not path.is_file():
        raise FileNotFoundError(f"{path}: no such file")
    stat = path.stat()
    final.parent.mkdir(exist_ok=True)
    folder = final.with_name(f".{name}.tmp-{uuid.uuid4().hex[:8]}")
    try:
        with _open_tiff(path) as pixels:
            levels, cutoffs = _write(folder, pixels, progress)
        info = RunImage(
            name=name,
            source=str(path.resolve()),
            source_bytes=stat.st_size,
            source_modified=dt.datetime.fromtimestamp(stat.st_mtime, dt.UTC),
            levels=levels,
            cutoffs=cutoffs,
            added=dt.datetime.now(dt.UTC),
        )
        text = info.model_dump_json(indent=2) + "\n"
        (folder / "image.json").write_text(text, "utf-8")
        folder.rename(final)
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    return info


def run_images(run: AnalysisRun) -> list[RunImage]:
    """Return the images of a run, by name.

    Args:
        run: The run.

    Returns:
        Their descriptions.
    """
    files = sorted((run.path / "images").glob("[!.]*/image.json"))
    return [RunImage.model_validate_json(file.read_text("utf-8")) for file in files]


def open_image(run: AnalysisRun, name: str) -> SampleImage:
    """Open an image of a run.

    Args:
        run: The run.
        name: The image's name.

    Returns:
        Its pyramid, in its own pixels.

    Raises:
        KeyError: If the run has no such image.
    """
    check_name(name)
    folder = _folder(run, name)
    if not folder.is_dir():
        raise KeyError(f"run {run.name!r} has no image {name!r}")
    info = RunImage.model_validate_json((folder / "image.json").read_text("utf-8"))
    root: Any = zarr.open_group(folder, mode="r")
    levels = [
        ImageLevel(height, width, region_reader(root[str(k)]), (2.0**k, 2.0**k))
        for k, (height, width) in enumerate(info.levels)
    ]
    return SampleImage(levels, np.eye(3), info.cutoffs, name)


def _folder(run: AnalysisRun, name: str) -> Path:
    return run.path / "images" / name


@contextmanager
def _open_tiff(path: Path) -> Iterator[_Plane]:
    """Open the first plane of a TIFF's first series, to read lazily."""
    import tifffile

    try:
        file = tifffile.TiffFile(path)
    except tifffile.TiffFileError as error:
        raise ValueError(f"{path.name}: not a TIFF file: {error}") from error
    with file:
        if not file.series:
            raise ValueError(f"{path.name}: has no image")
        series = file.series[0]
        if series.dataoffset is None:
            array: Any = zarr.open_array(series.aszarr(level=0), mode="r")
        else:
            # Not compressed, and in one piece: often a single strip, which
            # would otherwise be read whole.
            array = np.memmap(
                path,
                dtype=series.dtype.newbyteorder(file.byteorder),
                mode="r",
                offset=series.dataoffset,
                shape=series.shape,
            )
        yield _Plane(array, series.axes, path.name, _channel_names(file))


def _channel_names(file: Any) -> list[str]:
    """The names of an OME-TIFF's channels; empty when the file has none."""
    if not file.is_ome:
        return []
    pixels = ElementTree.fromstring(file.ome_metadata).find("{*}Image/{*}Pixels")
    found = [] if pixels is None else pixels.findall("{*}Channel")
    return [channel.get("Name", "") for channel in found]


class _Plane:
    """Rows and columns of an image whose other axes may come in any order."""

    def __init__(self, array: Any, axes: str, name: str, channels: list[str]):
        if "Y" not in axes or "X" not in axes:
            raise ValueError(f"{name}: not an image: its axes are {axes}")
        self._array, self._axes = array, axes
        # The samples of one pixel are its colour, and a fourth its transparency.
        # Planes of their own may be stains instead.
        axis = next((a for a in "SC" if a in axes), None)
        n = 1 if axis is None else array.shape[axes.index(axis)]
        names = channels if len(channels) == n else [""] * n
        colour = n in (3, 4) if axis == "S" else is_colour(names, array.dtype)
        self._colours = axis if colour else None
        self.height = int(array.shape[axes.index("Y")])
        self.width = int(array.shape[axes.index("X")])

    def read(self, rows: slice, cols: slice) -> np.ndarray:
        at = {"Y": rows, "X": cols, self._colours: slice(3)}
        found = np.asarray(self._array[tuple(at.get(a, 0) for a in self._axes)])
        left = [a for a in self._axes if a in at]
        order = [left.index(a) for a in ("Y", "X", self._colours) if a in left]
        return found.transpose(order)


def _write(
    folder: Path, pixels: _Plane, progress: Callable[[float, str], None]
) -> tuple[list[tuple[int, int]], list[float] | None]:
    height, width = pixels.height, pixels.width
    sizes = [(height, width)]
    while max(sizes[-1]) > COARSEST:
        sizes.append(((sizes[-1][0] + 1) // 2, (sizes[-1][1] + 1) // 2))
    total = sum(rows * cols for rows, cols in sizes)
    progress(0.0, "Reading the image")
    cutoffs = _cutoffs(pixels)
    root: Any = zarr.create_group(folder)
    done = 0
    previous: Any = None
    for k, (rows, cols) in enumerate(sizes):
        out = root.create_array(
            str(k),
            shape=(rows, cols, 3),
            dtype=np.uint8,
            chunks=(TILE, TILE, 3),
            shards=(SHARD, SHARD, 3),
        )
        for start in range(0, rows, SHARD):
            stop = min(start + SHARD, rows)
            if k == 0:
                band = pixels.read(slice(start, stop), slice(None))
                out[start:stop] = to_rgb8(band, cutoffs)
            else:
                for left in range(0, cols, SHARD):
                    right = min(left + SHARD, cols)
                    finer = previous[2 * start : 2 * stop, 2 * left : 2 * right]
                    out[start:stop, left:right] = halve(np.asarray(finer))
            done += (stop - start) * cols
            progress(done / total, "Copying the image")
        previous = out
    return sizes, cutoffs


def _cutoffs(pixels: _Plane) -> list[float] | None:
    """Choose cutoffs from rows spread over the image, not from all of it."""
    first = pixels.read(slice(0, 1), slice(None))
    if first.dtype == np.uint8:
        return None
    step = max(1, pixels.height // SAMPLE_STEPS)
    across = max(1, pixels.width // SAMPLE_STEPS)
    rows = range(0, pixels.height, step)
    looked = [pixels.read(slice(r, r + 1), slice(None))[:, ::across] for r in rows]
    return cutoffs_for(np.concatenate(looked))

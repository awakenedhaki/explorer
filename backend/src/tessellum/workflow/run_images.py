"""Images added to a run: TIFF files copied as pyramids of tiles."""

from __future__ import annotations

import datetime as dt
import math
import shutil
import struct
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
    ALL,
    SHARD,
    Channel,
    ImageLevel,
    Kind,
    SampleImage,
    Scaling,
    bands,
    create_level,
    describe_channels,
    halve,
    is_colour,
    level_sizes,
    name_channels,
    region_reader,
    scaling_for,
    to_stored,
)
from tessellum.workflow.run import AnalysisRun, check_name

RESERVED = ("hires", "lowres", "fullres")
CUT_SHORT = "is cut short. Copy or save it again"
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
        added: When it was added, UTC.
        kind: Whether its channels are red, green and blue.
        channels: Its channels.
        scaling: Scale and offset of each channel, from stored to source
            values; None when they are equal.
        cutoffs: Values that version 0.2.0 mapped to 0 and 255, when the file
            had more bits. None when the values were kept.
    """

    name: str
    source: str
    source_bytes: int
    source_modified: dt.datetime
    levels: list[tuple[int, int]]
    added: dt.datetime
    # Version 0.2.0 kept images as 8-bit RGB, without these.
    kind: Kind = "colour"
    channels: list[Channel] = []
    scaling: list[Scaling] | None = None
    cutoffs: list[float] | None = None


def add_image(
    run: AnalysisRun,
    path: Path,
    name: str,
    progress: Callable[[float, str], None] = lambda fraction, message: None,
) -> RunImage:
    """Copy a TIFF or OME-TIFF into a run, as a pyramid.

    The file is read a band at a time and is not changed. Of several depths,
    times or series the first is taken, with all its channels. An image in
    several files, one per channel, is read whole from any of them. Of a set of
    files with an image each, the one in this file is taken. A file is refused
    when channels would be lost, when it does not say what its pages are, or when
    part of what is read is missing.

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
            levels, channels, scaling = _write(folder, pixels, progress)
            info = RunImage(
                name=name,
                source=str(path.resolve()),
                source_bytes=stat.st_size,
                source_modified=dt.datetime.fromtimestamp(stat.st_mtime, dt.UTC),
                levels=levels,
                added=dt.datetime.now(dt.UTC),
                kind=pixels.kind,
                channels=channels,
                scaling=scaling,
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
    return [_describe(file.parent) for file in files]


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
    info = _describe(folder)
    root: Any = zarr.open_group(folder, mode="r")
    levels = [
        ImageLevel(height, width, region_reader(root[str(k)]), (2.0**k, 2.0**k))
        for k, (height, width) in enumerate(info.levels)
    ]
    return SampleImage(
        levels, np.eye(3), name, info.channels, info.kind, info.scaling, info.cutoffs
    )


def _describe(folder: Path) -> RunImage:
    info = RunImage.model_validate_json((folder / "image.json").read_text("utf-8"))
    if info.channels:
        return info
    root: Any = zarr.open_group(folder, mode="r")
    coarsest = np.asarray(root[str(len(info.levels) - 1)][:])
    channels = describe_channels(coarsest, name_channels([], "colour"), None)
    return info.model_copy(update={"channels": channels})


def _folder(run: AnalysisRun, name: str) -> Path:
    return run.path / "images" / name


@contextmanager
def _open_tiff(path: Path) -> Iterator[_Plane]:
    """Open the first plane of the first image in a TIFF, to read lazily."""
    import tifffile

    try:
        file = tifffile.TiffFile(path)
    except tifffile.TiffFileError as error:
        raise ValueError(f"{path.name}: not a TIFF file: {error}") from error
    with file:
        _check_pages(file)
        _check_described(file, path.name)
        if not file.series:
            raise ValueError(f"{path.name}: has no image")
        # A set of files may hold several images: take the first in this one.
        k = next((k for k, s in enumerate(file.series) if _is_in(s, file)), 0)
        series: Any = file.series[k]
        _check_complete(series, file, path.name)
        source = series.pages[0].parent
        if series.dataoffset is None or not _is_in(series, source, whole=True):
            array: Any = zarr.open_array(series.aszarr(level=0), mode="r")
        else:
            # Not compressed, and in one piece: often a single strip, which
            # would otherwise be read whole.
            array = np.memmap(
                source.filehandle.path,
                dtype=series.dtype.newbyteorder(source.byteorder),
                mode="r",
                offset=series.dataoffset,
                shape=series.shape,
            )
        yield _Plane(array, series.axes, path.name, _channel_names(file, k))


def _check_pages(file: Any) -> None:
    """Refuse a file that ends before the last of its pages is described.

    ``tifffile`` leaves out the pages after that, and only logs it.
    """
    path, tiff = Path(file.filehandle.path), file.tiff
    start, seen = file.pages.first.offset, set()
    with path.open("rb") as raw:  # tifffile closes the other files of a set
        while start and start not in seen:
            seen.add(start)
            raw.seek(start)
            count = raw.read(tiff.tagnosize)
            if len(count) == tiff.tagnosize:
                tags = struct.unpack(tiff.tagnoformat, count)[0]
                raw.seek(start + tiff.tagnosize + tags * tiff.tagsize)
            after = raw.read(tiff.offsetsize)
            if len(after) < tiff.offsetsize:
                raise ValueError(f"{path.name}: {CUT_SHORT}")
            start = struct.unpack(tiff.offsetformat, after)[0]


def _is_in(series: Any, file: Any, *, whole: bool = False) -> bool:
    """Whether any page of an image, or the whole of it, is in a file."""
    path = file.filehandle.path
    found = [p is not None and p.parent.filehandle.path == path for p in series.pages]
    return all(found) if whole else any(found)


def _pages_read(series: Any) -> list[Any]:
    """The pages with the first depth and time of an image, in every channel."""
    pages = list(series.pages)
    for k in range(len(series.shape) + 1):
        if math.prod(series.shape[:k]) == len(pages):
            first = tuple(ALL if axis in "SC" else 0 for axis in series.axes[:k])
            numbers = np.arange(len(pages)).reshape(series.shape[:k])[first]
            return [pages[n] for n in np.ravel(numbers)]
    return pages


def _check_complete(series: Any, file: Any, name: str) -> None:
    """Refuse an image when part of what is read of it is missing.

    ``tifffile`` fills what is missing with zeros, or with what lies after it.
    """
    pages = _pages_read(series)
    if any(page is None for page in pages):
        if file.is_ome and "FileName=" in file.ome_metadata:
            raise ValueError(
                f"{name}: part of this image is in other files, which are "
                "missing. Keep the files of an image in one folder"
            )
        raise ValueError(
            f"{name}: is not complete: it describes more channels than it holds"
        )
    for other in {id(page.parent): page.parent for page in pages}.values():
        if other is not file:
            _check_pages(other)
    for page in pages:
        path = Path(page.parent.filehandle.path)
        ends = np.add(page.dataoffsets, page.databytecounts, dtype=np.int64)
        end = int(ends.max(initial=0))
        if len(series.pages) == 1 and series.dataoffset is not None:
            end = series.dataoffset + series.nbytes  # one page describes them all
        if end > path.stat().st_size:
            raise ValueError(f"{path.name}: {CUT_SHORT}")


def _check_described(file: Any, name: str) -> None:
    """Refuse one file of an OME image that another file describes."""
    if not file.is_ome:
        return
    part = ElementTree.fromstring(file.ome_metadata).find("{*}BinaryOnly")
    if part is not None:
        raise ValueError(
            f"{name}: one part of an image that is described in "
            f"{part.get('MetadataFile', 'another file')}. Add that file if it is a "
            "TIFF; if not, save the whole image as one OME-TIFF"
        )


def _channel_names(file: Any, k: int) -> list[str]:
    """The names of the channels of an OME-TIFF's series; empty without any."""
    if not file.is_ome:
        return []
    images = ElementTree.fromstring(file.ome_metadata).findall("{*}Image")
    if len(images) != len(file.series):  # tifffile leaves out those without data
        name = file.series[k].name
        images = [image for image in images if image.get("Name", "") == name]
        k = 0 if len(images) == 1 else len(images)
    found = images[k].findall("{*}Pixels/{*}Channel") if k < len(images) else []
    return [channel.get("Name", "") for channel in found]


def _check_axes(sizes: dict[str, int], channel: str | None, name: str) -> None:
    """Refuse an image with more than its channels, depths and times."""
    others = {a: n for a, n in sizes.items() if n > 1 and a not in ("Y", "X", "Z", "T")}
    others.pop(channel or "", None)
    if "C" in others:
        raise ValueError(
            f"{name}: has {others['C']} channels that are colour images themselves, "
            "and only one could be kept. Save each as a file of its own"
        )
    if others:
        raise ValueError(
            f"{name}: has {max(others.values())} pages, and does not say whether they "
            "are channels, depths or times. Save it as an OME-TIFF, which says so, or "
            "save the page you need as a file of its own"
        )


class _Plane:
    """Rows, columns and channels of an image whose axes may come in any order."""

    def __init__(self, array: Any, axes: str, name: str, channels: list[str]):
        if "Y" not in axes or "X" not in axes:
            raise ValueError(f"{name}: not an image: its axes are {axes}")
        self._array, self._axes = array, axes
        # The samples of one pixel are its colour, and a fourth its transparency.
        # Planes of their own may be stains instead.
        self._channel = next((a for a in "SC" if a in axes), None)
        _check_axes(dict(zip(axes, array.shape, strict=True)), self._channel, name)
        n = 1 if self._channel is None else array.shape[axes.index(self._channel)]
        names = channels if len(channels) == n else [""] * n
        samples = self._channel == "S" and n in (3, 4)
        self.kind: Kind = (
            "colour" if samples or is_colour(names, array.dtype) else "channels"
        )
        self.names = name_channels(names, self.kind)
        self.dtype = array.dtype
        self.height = int(array.shape[axes.index("Y")])
        self.width = int(array.shape[axes.index("X")])

    def read(self, rows: slice, cols: slice, channels: slice) -> np.ndarray:
        at = {"Y": rows, "X": cols, self._channel: channels}
        found = np.asarray(self._array[tuple(at.get(a, 0) for a in self._axes)])
        left = [a for a in self._axes if a in at]
        order = [left.index(a) for a in ("Y", "X", self._channel) if a in left]
        found = found.transpose(order)
        return found if found.ndim == 3 else found[:, :, None]


def _write(
    folder: Path, pixels: _Plane, progress: Callable[[float, str], None]
) -> tuple[list[tuple[int, int]], list[Channel], list[Scaling] | None]:
    n = len(pixels.names)
    sizes = level_sizes(pixels.height, pixels.width)
    total = n * sum(rows * cols for rows, cols in sizes)
    progress(0.0, "Reading the image")

    def parts() -> Iterator[tuple[slice, np.ndarray]]:
        for rows, channels in bands(pixels.height, n, pixels.kind):
            progress(0.0, "Reading the image")  # may raise, to stop
            yield channels, pixels.read(rows, ALL, channels)

    scaling = scaling_for(pixels.dtype, parts(), n, pixels.kind)
    dtype = np.uint8 if pixels.dtype == np.uint8 else np.uint16
    root: Any = zarr.create_group(folder)
    done = 0
    previous: Any = None
    for k, (height, width) in enumerate(sizes):
        out = create_level(root, str(k), (height, width, n), dtype, pixels.kind)
        for rows, channels in bands(height, n, pixels.kind):
            if k == 0:
                found = pixels.read(rows, ALL, channels)
                out[rows, :, channels] = to_stored(found, scaling and scaling[channels])
            else:
                finer_rows = slice(2 * rows.start, 2 * rows.stop)
                for left in range(0, width, SHARD):
                    right = min(left + SHARD, width)
                    finer = previous[finer_rows, 2 * left : 2 * right, channels]
                    out[rows, left:right, channels] = halve(np.asarray(finer))
            done += (rows.stop - rows.start) * width * (channels.stop - channels.start)
            progress(done / total, "Copying the image")
        previous = out
    coarsest = np.asarray(previous[:])
    return sizes, describe_channels(coarsest, pixels.names, scaling), scaling

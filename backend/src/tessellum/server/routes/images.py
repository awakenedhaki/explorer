"""Tissue images: pyramid description, JPEG tiles and tiles of one channel."""

from __future__ import annotations

import io
from typing import Annotated, Literal

import numpy as np
from fastapi import APIRouter, Body, Query, Request, Response
from PIL import Image
from pydantic import BaseModel, Field, FiniteFloat

from tessellum.data.dataset import Dataset
from tessellum.data.images import (
    TILE,
    Channel,
    Kind,
    SampleImage,
    Scaling,
    channel_tile,
    rgb8_tile,
)
from tessellum.data.stains import WHITE, background_of, box_pixels, vector_of
from tessellum.server.binary import BINARY_RESPONSE, array_response
from tessellum.server.deps import DATASET_HEADER, DatasetDep, read

router = APIRouter()
JPEG_QUALITY = 90
# The same address can be a tile of another dataset, as its header says.
CACHE = {"Cache-Control": "private, max-age=86400", "Vary": DATASET_HEADER}


ImageName = Annotated[
    str | None, Query(description="One of the sample's images; the default without.")
]


class ImageLevelInfo(BaseModel):
    """One level: its size, and level-0 pixels per pixel along x and y."""

    width: int
    height: int
    scale_x: float
    scale_y: float


class ImageInfo(BaseModel):
    """A sample's image pyramid, finest level first.

    ``to_sample`` is the 3 x 3 affine from level-0 pixel edges (pixel
    ``(col, row)`` spans ``[col, col + 1) x [row, row + 1)``) to the sample's
    coordinates. Pixels are kept as in the source, or in 16 bits with
    ``scaling``, the scale and offset of each channel back to the source's
    values. ``cutoffs`` is None, except for an image that version 0.2.0 or
    earlier reduced to 8 bits: the values it mapped to 0 and 255.
    """

    sample: str
    source: str
    tile_size: int
    levels: list[ImageLevelInfo]
    to_sample: list[list[float]]
    kind: Kind
    channels: list[Channel]
    scaling: list[Scaling] | None
    cutoffs: list[float] | None


class ImageRanges(BaseModel):
    """What the samples that have an image of one name share.

    ``samples`` counts them. ``ranges`` goes from the lowest to the highest of
    their automatic ranges, by channel name. A channel of one value in every
    sample has none.
    """

    samples: int
    ranges: dict[str, tuple[float, float]]


Point = tuple[FiniteFloat, FiniteFloat]
Light = Annotated[float, Field(ge=1, le=255)]


class StainBox(BaseModel):
    """A box over a clean area of an image, to read a colour from.

    ``corners`` are in level-0 pixel edges, in order. ``background`` is used to
    read a stain.
    """

    read: Literal["stain", "background"]
    corners: tuple[Point, Point, Point, Point]
    background: tuple[Light, Light, Light] = WHITE


class BoxColour(BaseModel):
    """Of red, green and blue: a stain's vector, or the background from 1 to 255."""

    colour: tuple[float, float, float]


def _image(ds: Dataset, sample: str, name: str | None) -> SampleImage:
    image = ds.image(sample, name)
    if image is None:
        raise KeyError(f"sample {sample!r} has no tissue image")
    return image


def describe_image(ds: Dataset, sample: str, name: str | None = None) -> ImageInfo:
    """Describe a sample's image pyramid.

    Args:
        ds: The open dataset.
        sample: A spatial sample.
        name: One of its images; None for the default.

    Returns:
        Levels, tile size and the affine.
    """
    image = _image(ds, sample, name)
    return ImageInfo(
        sample=sample,
        source=image.name,
        tile_size=TILE,
        levels=[
            ImageLevelInfo(
                width=lv.width,
                height=lv.height,
                scale_x=lv.scale[0],
                scale_y=lv.scale[1],
            )
            for lv in image.levels
        ],
        to_sample=image.to_sample.tolist(),
        kind=image.kind,
        channels=image.channels,
        scaling=image.scaling,
        cutoffs=image.cutoffs,
    )


def shared_ranges(ds: Dataset, name: str) -> ImageRanges:
    """Combine the automatic ranges of the images of one name.

    Args:
        ds: The open dataset.
        name: The images' name.

    Returns:
        A range for each channel, in the source's values.

    Raises:
        KeyError: If no sample has such an image.
    """
    having = [sample for sample in ds.samples() if name in ds.images(sample)]
    if not having:
        raise KeyError(f"no sample has an image {name!r}")
    ranges: dict[str, tuple[float, float]] = {}
    for sample in having:
        for channel in _image(ds, sample, name).channels:
            low, high = channel.auto
            if low < high:
                before = ranges.get(channel.name, channel.auto)
                ranges[channel.name] = (min(low, before[0]), max(high, before[1]))
    return ImageRanges(samples=len(having), ranges=ranges)


def jpeg_tile(
    ds: Dataset, sample: str, name: str | None, level: int, col: int, row: int
) -> bytes:
    """Encode one tile as JPEG.

    Args:
        ds: The open dataset.
        sample: A spatial sample.
        name: One of its images; None for the default.
        level: Level, 0 the finest.
        col: Tile column.
        row: Tile row.

    Returns:
        JPEG bytes.
    """
    return encode_jpeg(rgb8_tile(_image(ds, sample, name), level, col, row))


def raw_tile(
    request: Request, image: SampleImage, level: int, col: int, row: int, channel: int
) -> Response:
    """Encode one channel of a tile, without loss.

    Args:
        request: The request, to see whether the client accepts gzip.
        image: The image.
        level: Level, 0 the finest.
        col: Tile column.
        row: Tile row.
        channel: Channel index.

    Returns:
        The response, which the browser may keep.
    """
    pixels = channel_tile(image, level, col, row, channel)
    response = array_response(pixels, request, gzip_min_bytes=0)
    response.headers.update(CACHE | {"Vary": f"{DATASET_HEADER}, Accept-Encoding"})
    return response


def read_box(image: SampleImage, box: StainBox) -> BoxColour:
    """Read a stain or the background from a box on an image.

    Args:
        image: The image.
        box: Where, and what to read.

    Returns:
        The colour.

    Raises:
        ValueError: If the box is too large, covers no pixel, or has almost no
            colour for a stain.
    """
    pixels = box_pixels(image, box.corners)
    if box.read == "background":
        return BoxColour(colour=background_of(pixels))
    return BoxColour(colour=vector_of(pixels, box.background))


def _box(ds: Dataset, sample: str, name: str | None, box: StainBox) -> BoxColour:
    return read_box(_image(ds, sample, name), box)


def _raw(
    request: Request, ds: Dataset, sample: str, name: str | None, *at: int
) -> Response:
    return raw_tile(request, _image(ds, sample, name), *at)


def encode_jpeg(pixels: np.ndarray) -> bytes:
    """Encode 8-bit RGB pixels as JPEG.

    Args:
        pixels: ``uint8`` array ``(h, w, 3)``.

    Returns:
        JPEG bytes.
    """
    out = io.BytesIO()
    Image.fromarray(pixels, "RGB").save(out, "JPEG", quality=JPEG_QUALITY)
    return out.getvalue()


@router.get("/images/{sample}/info")
async def image_info(
    sample: str, request: Request, ds: DatasetDep, name: ImageName = None
) -> ImageInfo:
    """An image pyramid of a sample: levels, tile size and the affine to the sample."""
    return await read(request, describe_image, ds, sample, name)


@router.get(
    "/images/{sample}/tiles/{level}/{col}/{row}",
    response_class=Response,
    responses={200: {"content": {"image/jpeg": {}}, "description": "A JPEG tile."}},
)
async def image_tile(
    sample: str,
    level: int,
    col: int,
    row: int,
    request: Request,
    ds: DatasetDep,
    name: ImageName = None,
) -> Response:
    """One 256-pixel tile, JPEG at quality 90, smaller at the image edges.

    Of an image whose channels are not colours, the first is drawn in grey.
    """
    body = await read(request, jpeg_tile, ds, sample, name, level, col, row)
    return Response(body, media_type="image/jpeg", headers=CACHE)


@router.get(
    "/images/{sample}/raw/{level}/{col}/{row}",
    response_class=Response,
    responses=BINARY_RESPONSE,
)
async def image_raw_tile(
    sample: str,
    level: int,
    col: int,
    row: int,
    channel: int,
    request: Request,
    ds: DatasetDep,
    name: ImageName = None,
) -> Response:
    """One channel of a tile, as stored: rows by columns."""
    at = (level, col, row, channel)
    return await read(request, _raw, request, ds, sample, name, *at)


@router.post("/images/{sample}/stain")
async def image_stain(
    sample: str,
    request: Request,
    ds: DatasetDep,
    box: Annotated[StainBox, Body()],
    name: ImageName = None,
) -> BoxColour:
    """The colour of a stain, or of the background, in a box on an image."""
    return await read(request, _box, ds, sample, name, box)


@router.get("/image-ranges/{name}")
async def image_ranges(name: str, request: Request, ds: DatasetDep) -> ImageRanges:
    """The automatic range of each channel over every sample with the image."""
    return await read(request, shared_ranges, ds, name)

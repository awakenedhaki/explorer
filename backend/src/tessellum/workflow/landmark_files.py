"""Files of landmarks, to share where an image lies with another user.

JSON holds everything needed to repeat the fit and to tell whether the file
belongs to an image and a dataset. CSV holds the pairs alone, for other
programs. Neither has a folder name.
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import math
import re
from collections.abc import Sequence
from contextlib import suppress
from typing import Literal

from pydantic import BaseModel, ValidationError

from tessellum import __version__
from tessellum.workflow.run_images import RunImage
from tessellum.workflow.transforms import FromLandmarks, Landmark, Matrix, Model, fit

FORMAT = "tessellum-landmarks"
VERSION = 1
COLUMNS = ("image_x", "image_y", "sample_x", "sample_y")


class ImageIdentity(BaseModel, frozen=True):
    """The image that landmarks are on; ``file`` is without its folders."""

    name: str
    file: str
    width: int
    height: int


class DatasetIdentity(BaseModel, frozen=True):
    """The dataset and sample that landmarks are on."""

    checksum: str
    sample: str
    microns_per_unit: float | None


class Result(BaseModel, frozen=True):
    """The fit when the file was written. It is not used when one is opened."""

    matrix: Matrix
    residuals: list[float]
    rms: float


class LandmarkFile(BaseModel, frozen=True):
    """The contents of a JSON file; ``result`` is None without a fit."""

    format: Literal["tessellum-landmarks"] = "tessellum-landmarks"
    version: Literal[1] = 1
    app_version: str
    exported: dt.datetime
    image: ImageIdentity
    dataset: DatasetIdentity
    model: Model
    mirrored: bool
    landmarks: list[Landmark]
    result: Result | None


class Note(BaseModel, frozen=True):
    """Something to know about a file that was opened."""

    kind: Literal["warning", "info"]
    text: str


def image_identity(image: RunImage) -> ImageIdentity:
    """Say which image landmarks are on.

    Args:
        image: The image.

    Returns:
        Its name, file name and size.
    """
    height, width = image.levels[0]
    file = re.split(r"[\\/]", image.source)[-1]
    return ImageIdentity(name=image.name, file=file, width=width, height=height)


def write_json(
    origin: FromLandmarks, image: ImageIdentity, dataset: DatasetIdentity
) -> str:
    """Write landmarks as JSON.

    Args:
        origin: The landmarks and the kind of fit.
        image: The image they are on.
        dataset: The dataset and sample they are on.

    Returns:
        The file's text.

    Raises:
        ValueError: If there are none, or one lies outside the image.
    """
    _check_landmarks(origin.landmarks, image)
    result = None
    # Too few pairs yet, or on one line: they are still of use.
    with suppress(ValueError):
        found = fit(origin)
        if math.isfinite(found.rms):
            result = Result(
                matrix=found.matrix.tolist(), residuals=found.residuals, rms=found.rms
            )
    file = LandmarkFile(
        app_version=__version__,
        exported=dt.datetime.now(dt.UTC),
        image=image,
        dataset=dataset,
        model=origin.model,
        mirrored=origin.mirrored,
        landmarks=origin.landmarks,
        result=result,
    )
    return file.model_dump_json(indent=2) + "\n"


def write_csv(origin: FromLandmarks, image: ImageIdentity) -> str:
    """Write the pairs alone, as CSV.

    Args:
        origin: The landmarks.
        image: The image they are on.

    Returns:
        The file's text, with a row per pair.

    Raises:
        ValueError: If there are none, or one lies outside the image.
    """
    _check_landmarks(origin.landmarks, image)
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(["pair", *COLUMNS])
    for i, pair in enumerate(origin.landmarks, 1):
        writer.writerow([i, *pair.image, *pair.sample])
    return out.getvalue()


def read_file(text: str, name: str) -> LandmarkFile | list[Landmark]:
    """Read a file of landmarks.

    Args:
        text: Its contents.
        name: Its name; ``.json`` is read as JSON, others as CSV.

    Returns:
        The contents of a JSON file, or the pairs of a CSV file.

    Raises:
        ValueError: If it is not such a file, or has no pairs.
    """
    text = text.removeprefix("\ufeff")
    try:
        if name.lower().endswith(".json"):
            file = _read_json(text)
            _check_landmarks(file.landmarks)
            return file
        landmarks = _read_csv(text)
        _check_landmarks(landmarks)
    except ValueError as error:
        raise ValueError(f"{name}: {error}") from error
    return landmarks


def check_file(
    file: LandmarkFile | list[Landmark],
    image: ImageIdentity,
    dataset: DatasetIdentity,
) -> list[Note]:
    """Check that a file belongs to an image and a dataset.

    The errors of a fit cannot tell, because they depend only on the pairs.

    Args:
        file: What ``read_file`` returns.
        image: The image it is opened for.
        dataset: The dataset and sample it is opened for.

    Returns:
        What the user should know before saving.

    Raises:
        ValueError: If the image has another size, or a landmark lies outside.
    """
    if isinstance(file, list):
        _check_landmarks(file, image)
        text = (
            "A CSV file does not say which image and dataset it belongs to. "
            "Check the placement by eye."
        )
        return [Note(kind="warning", text=text)]
    theirs = file.image
    if (theirs.width, theirs.height) != (image.width, image.height):
        raise ValueError(
            f"the landmarks are on an image of {theirs.width:,} by {theirs.height:,} "
            f"pixels, and {image.name} has {image.width:,} by {image.height:,}"
        )
    _check_landmarks(file.landmarks, image)
    notes = []
    if file.dataset.checksum != dataset.checksum:
        # The checksum has the file's modification time, which a copy can change.
        text = (
            "The landmarks may be from another dataset, or from another copy of "
            "this one. Check the placement by eye."
        )
        notes.append(Note(kind="warning", text=text))
    if file.dataset.sample != dataset.sample:
        text = (
            f"The landmarks were placed on sample {file.dataset.sample}, and are "
            f"opened on {dataset.sample}."
        )
        notes.append(Note(kind="info", text=text))
    return notes


def _read_json(text: str) -> LandmarkFile:
    try:
        found = json.loads(text)
    except ValueError as error:
        raise ValueError("not a JSON file") from error
    if not isinstance(found, dict) or found.get("format") != FORMAT:
        raise ValueError("not a file of landmarks from Tessellum")
    if found.get("version") != VERSION:
        raise ValueError(
            f"the file has version {found.get('version')}, and this Tessellum "
            f"opens version {VERSION}"
        )
    try:
        # Strict, so that text is not taken for a number.
        return LandmarkFile.model_validate_json(text, strict=True)
    except ValidationError as error:
        first = error.errors()[0]
        where = ", ".join(
            str(part + 1 if isinstance(part, int) else part) for part in first["loc"]
        )
        raise ValueError(f"{where}: {first['msg'].lower()}") from error


def _read_csv(text: str) -> list[Landmark]:
    rows = csv.DictReader(text.splitlines(), skipinitialspace=True)
    if not set(COLUMNS) <= set(rows.fieldnames or ()):
        raise ValueError(f"it needs the columns {', '.join(COLUMNS)}")
    landmarks = []
    for i, row in enumerate(rows, 1):
        try:
            u, v, x, y = (float(row[column]) for column in COLUMNS)
        except (TypeError, ValueError) as error:
            raise ValueError(f"pair {i} does not have four numbers") from error
        landmarks.append(Landmark(image=(u, v), sample=(x, y)))
    return landmarks


def _check_landmarks(
    landmarks: Sequence[Landmark], image: ImageIdentity | None = None
) -> None:
    if not landmarks:
        raise ValueError("there are no pairs of landmarks")
    for i, pair in enumerate(landmarks, 1):
        if not all(map(math.isfinite, (*pair.image, *pair.sample))):
            raise ValueError(f"pair {i} is not a place")
        u, v = pair.image
        if image and not (0 <= u <= image.width and 0 <= v <= image.height):
            raise ValueError(
                f"pair {i} lies outside the image, which has {image.width:,} by "
                f"{image.height:,} pixels"
            )

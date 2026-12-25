"""2D affine transforms between images and samples, and fitting them.

A transform is a 3 x 3 matrix for column vectors: ``matrix @ (x, y, 1)``. It
leads from the pixels of an image to the coordinates of a sample's cells.
"""

from __future__ import annotations

import csv
import datetime as dt
import json
import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Annotated, Literal

import numpy as np
from pydantic import BaseModel, Field

Model = Literal["similarity", "affine"]
Matrix = list[list[float]]
Point = tuple[float, float]

FLAT = 1e-6
"""Points spread less than this across than along lie on one line."""

MIRROR_GAIN = 0.5
"""Suggest mirroring when it brings the error under this part of what it is."""

SUSPECT_GAIN = 1 / 3
"""Suspect a landmark when the others' error without it is under this part."""


class Landmark(BaseModel, frozen=True):
    """The same place in the image and in the sample."""

    image: Point
    sample: Point


class FromLandmarks(BaseModel, frozen=True):
    """A transform fitted to landmarks.

    Attributes:
        model: ``similarity`` turns, scales evenly and shifts; ``affine`` can
            also stretch and shear.
        mirrored: For ``similarity``: the image is a mirror image. An affine
            transform finds that itself.
        landmarks: The pairs.
    """

    kind: Literal["landmarks"] = "landmarks"
    model: Model = "similarity"
    mirrored: bool = False
    landmarks: list[Landmark]


class FromMatrix(BaseModel, frozen=True):
    """A transform read from a file.

    Attributes:
        file: The file's name.
        matrix: What it holds, 3 x 3.
        inverted: Whether the file's matrix leads the other way, to the image.
        pixel_size: What one unit of the matrix's other side is in the
            sample's units; None when they are the same.
    """

    kind: Literal["matrix"] = "matrix"
    file: str
    matrix: Matrix
    inverted: bool = False
    pixel_size: float | None = Field(default=None, gt=0, allow_inf_nan=False)


Origin = Annotated[FromLandmarks | FromMatrix, Field(discriminator="kind")]


class Transform(BaseModel, frozen=True):
    """A saved transform.

    Attributes:
        name: The image's name; regions refer to it as ``image:<name>``.
        sample: The sample it leads to.
        source: Coordinate system it takes: ``image:<name>``, in pixels.
        target: Coordinate system it gives: ``global``, the sample's.
        matrix: 3 x 3.
        origin: How it was made; ``matrix`` follows from it.
        created: When it was saved, UTC.
    """

    name: str
    sample: str
    source: str
    target: str
    matrix: Matrix
    origin: Origin
    created: dt.datetime


@dataclass(frozen=True)
class Fit:
    """A fitted transform and its errors, in the sample's units.

    Attributes:
        matrix: 3 x 3.
        residuals: Distance of each landmark from where the fit puts it.
        rms: Root mean square of the residuals.
        leave_one_out: Distance of each landmark from where a fit to the
            others puts it; None when they are too few or on one line.
        suspect: Index of the landmark without which the others agree far
            better; None if there is none, or too few to tell. The largest
            ``leave_one_out`` need not be the misplaced one, because that one
            also draws the fits that the others are judged by.
        exact: Whether there are only as many landmarks as the fit needs. The
            residuals are then 0 whatever the landmarks.
        try_mirrored: Whether a mirrored fit is much better.
    """

    matrix: np.ndarray
    residuals: list[float]
    rms: float
    leave_one_out: list[float | None]
    suspect: int | None
    exact: bool
    try_mirrored: bool


# Matrices ---------------------------------------------------------------------


def compose(first: np.ndarray, second: np.ndarray) -> np.ndarray:
    """Return the transform that applies one, then another.

    Args:
        first: 3 x 3.
        second: 3 x 3.

    Returns:
        3 x 3.
    """
    return np.asarray(second @ first)


def invert(matrix: np.ndarray) -> np.ndarray:
    """Return the transform that leads back.

    Args:
        matrix: 3 x 3 affine.

    Returns:
        3 x 3.

    Raises:
        ValueError: If there is none, because the matrix flattens the plane.
    """
    linear, shift = matrix[:2, :2], matrix[:2, 2]
    _check_invertible(linear)
    out = np.eye(3)
    out[:2, :2] = np.linalg.inv(linear)
    out[:2, 2] = -out[:2, :2] @ shift
    return out


def apply(matrix: np.ndarray, points: np.ndarray) -> np.ndarray:
    """Transform points.

    Args:
        matrix: 3 x 3.
        points: Shape ``(n, 2)``.

    Returns:
        Shape ``(n, 2)``.
    """
    # Not a matrix product, which can round equal points differently: the first
    # and last corner of an outline have to stay equal.
    x, y = points[:, 0], points[:, 1]
    rows = [matrix[i, 0] * x + matrix[i, 1] * y + matrix[i, 2] for i in range(2)]
    return np.stack(rows, axis=1)


def scaling(factor: float) -> np.ndarray:
    """Return an even scaling about the origin.

    Args:
        factor: The scale.

    Returns:
        3 x 3.
    """
    return np.diag([factor, factor, 1.0])


def read_matrix(text: str, name: str) -> Matrix:
    """Read a matrix from JSON or CSV, such as Xenium Explorer's alignment file.

    Args:
        text: The file's contents: 2 or 3 rows of 3 numbers. A matrix written
            for row vectors, with the shift in its last row, is turned.
        name: The file's name; ``.json`` is read as JSON, others as CSV.

    Returns:
        3 x 3.

    Raises:
        ValueError: If it is not an affine transform that can be undone.
    """
    text = text.removeprefix("\ufeff")
    try:
        if name.lower().endswith(".json"):
            rows = json.loads(text)
        else:
            rows = [row for row in csv.reader(text.splitlines()) if any(row)]
        matrix = np.array([[float(value) for value in row] for row in rows])
    except (TypeError, ValueError) as error:
        raise ValueError(
            f"{name}: not a matrix: it needs 2 or 3 rows of 3 numbers"
        ) from error
    if matrix.shape == (2, 3):
        matrix = np.vstack([matrix, [0, 0, 1]])
    if matrix.shape != (3, 3) or not np.isfinite(matrix).all():
        raise ValueError(f"{name}: not a matrix: it needs 2 or 3 rows of 3 numbers")
    last = [0.0, 0.0, 1.0]
    if matrix[2].tolist() != last and matrix[:, 2].tolist() == last:
        matrix = matrix.T
    if matrix[2].tolist() != last:
        raise ValueError(f"{name}: the last row must be 0, 0, 1")
    try:
        _check_invertible(matrix[:2, :2])
    except ValueError as error:
        raise ValueError(f"{name}: {error}") from error
    return [[float(value) for value in row] for row in matrix]


def derive(origin: FromLandmarks | FromMatrix) -> np.ndarray:
    """Work out a transform's matrix from how it was made.

    Args:
        origin: Landmarks, or a file's matrix and how to use it.

    Returns:
        3 x 3 from image pixels to the sample's coordinates.

    Raises:
        ValueError: If the landmarks do not fix a transform, or the matrix
            cannot be undone.
    """
    if isinstance(origin, FromLandmarks):
        return fit(origin).matrix
    matrix = np.array(origin.matrix, np.float64)
    if matrix.shape != (3, 3) or matrix[2].tolist() != [0, 0, 1]:
        raise ValueError(f"{origin.file}: not a 3 x 3 affine matrix")
    onward = invert(matrix) if origin.inverted else matrix
    _check_invertible(onward[:2, :2])
    if origin.pixel_size is None:
        return onward
    return compose(onward, scaling(origin.pixel_size))


def is_mirrored(matrix: np.ndarray) -> bool:
    """Tell whether a transform turns the image over.

    Args:
        matrix: 3 x 3.

    Returns:
        True if it does.
    """
    return bool(np.linalg.det(matrix[:2, :2]) < 0)


# Fitting ----------------------------------------------------------------------


def fit(origin: FromLandmarks) -> Fit:
    """Fit a transform to landmarks by least squares, and measure its errors.

    Args:
        origin: The landmarks and the model.

    Returns:
        The fit.

    Raises:
        ValueError: If the landmarks are too few, or do not fix a transform:
            for ``similarity`` all in one place, for ``affine`` on one line.
    """
    image = np.array([pair.image for pair in origin.landmarks], np.float64)
    sample = np.array([pair.sample for pair in origin.landmarks], np.float64)
    needed = 2 if origin.model == "similarity" else 3
    n = len(origin.landmarks)
    if n < needed:
        raise ValueError(f"place at least {needed} landmarks; there are {n}")
    if not (np.isfinite(image).all() and np.isfinite(sample).all()):
        raise ValueError("a landmark is not a number")
    matrix = _solve(image, sample, origin.model, origin.mirrored)
    residuals = _distances(matrix, image, sample)
    rms = _rms(residuals)
    without = [
        _left_out(image, sample, i, origin.model, origin.mirrored) for i in range(n)
    ]
    return Fit(
        matrix=matrix,
        residuals=residuals.tolist(),
        rms=rms,
        leave_one_out=[error for error, _ in without],
        suspect=_suspect([rest for _, rest in without], rms, n - 1 - needed),
        exact=n == needed,
        try_mirrored=origin.model == "similarity"
        and n > needed
        and _rms(
            _distances(
                _solve(image, sample, "similarity", not origin.mirrored), image, sample
            )
        )
        < MIRROR_GAIN * rms,
    )


def _solve(
    image: np.ndarray, sample: np.ndarray, model: Model, mirrored: bool
) -> np.ndarray:
    centre, onto = image.mean(axis=0), sample.mean(axis=0)
    x, y = image - centre, sample - onto
    # Relative to the size of the numbers: equal points can differ by rounding.
    if _spread(x)[0] <= 1e-12 * max(1.0, np.abs(image).max()):
        raise ValueError("the landmarks are all in one place in the image")
    if _spread(y)[0] <= 1e-12 * max(1.0, np.abs(sample).max()):
        raise ValueError("the landmarks are all in one place in the sample")
    linear = _similarity(x, y, mirrored) if model == "similarity" else _affine(x, y)
    _check_invertible(linear)
    out = np.eye(3)
    out[:2, :2] = linear
    out[:2, 2] = onto - linear @ centre
    return out


def _similarity(x: np.ndarray, y: np.ndarray, mirrored: bool) -> np.ndarray:
    """Return the turn and scale: one complex factor, which has no more freedom."""
    z = x[:, 0] + 1j * x[:, 1]
    w = y[:, 0] + 1j * y[:, 1]
    if mirrored:
        z = z.conj()
    factor = np.vdot(z, w) / np.vdot(z, z)
    a, b = factor.real, factor.imag
    return np.array([[a, b], [b, -a]]) if mirrored else np.array([[a, -b], [b, a]])


def _affine(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    for points, where in ((x, "image"), (y, "sample")):
        along, across = _spread(points)
        if across <= FLAT * along:
            raise ValueError(f"the landmarks lie on one line in the {where}")
    solution, *_ = np.linalg.lstsq(x, y, rcond=None)
    return np.asarray(solution.T)


def _spread(centred: np.ndarray) -> tuple[float, float]:
    along, across = np.linalg.svd(centred, compute_uv=False)[:2]
    return float(along), float(across)


def _left_out(
    image: np.ndarray, sample: np.ndarray, i: int, model: Model, mirrored: bool
) -> tuple[float | None, float | None]:
    """Fit without one landmark: its distance, and the error of the others."""
    others = np.arange(len(image)) != i
    if others.sum() < (2 if model == "similarity" else 3):
        return None, None
    try:
        matrix = _solve(image[others], sample[others], model, mirrored)
    except ValueError:  # the others are on one line, or in one place
        return None, None
    distances = _distances(matrix, image, sample)
    return float(distances[i]), _rms(distances[others])


def _suspect(rest: list[float | None], rms: float, spare: int) -> int | None:
    """Return the landmark to doubt, given the others' error without each."""
    known = [(error, i) for i, error in enumerate(rest) if error is not None]
    if spare < 2 or not known:  # so few agree by chance
        return None
    error, i = min(known)
    return i if error < SUSPECT_GAIN * rms else None


def _distances(matrix: np.ndarray, image: np.ndarray, sample: np.ndarray) -> np.ndarray:
    return np.asarray(np.linalg.norm(apply(matrix, image) - sample, axis=1))


def _rms(residuals: Sequence[float] | np.ndarray) -> float:
    return math.sqrt(float(np.mean(np.square(residuals))))


def _check_invertible(linear: np.ndarray) -> None:
    along, across = np.linalg.svd(linear, compute_uv=False)
    if not np.isfinite(along) or across <= 1e-9 * along or along == 0:
        raise ValueError("the matrix flattens the image to a line, so it is no use")

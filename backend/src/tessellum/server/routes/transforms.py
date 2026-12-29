"""Images added to a run, and the transforms that place them on a sample."""

from __future__ import annotations

from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Body, Request, Response
from pydantic import BaseModel, Field

from tessellum.data.dataset import Dataset
from tessellum.data.images import TILE, rgb8_tile
from tessellum.jobs import JobContext, JobRunner
from tessellum.server.binary import BINARY_RESPONSE
from tessellum.server.deps import DatasetDep, RunDep, read
from tessellum.server.routes.cells import describe_sample
from tessellum.server.routes.images import (
    CACHE,
    BoxColour,
    StainBox,
    encode_jpeg,
    raw_tile,
    read_box,
)
from tessellum.server.routes.summaries import JobStatus, status_of
from tessellum.workflow import landmark_files as lf
from tessellum.workflow import transforms as tf
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.run_images import RunImage, add_image, open_image, run_images

router = APIRouter()


class NewImage(BaseModel):
    """A TIFF file on the machine that runs the app."""

    path: str = Field(description="The file's full path.")
    name: str


class RunImageInfo(RunImage, frozen=True):
    """An image kept with the run, and how it is cut into tiles."""

    tile_size: int


class TextFile(BaseModel):
    """A text file's name and contents."""

    name: str
    text: str


class FitResult(BaseModel):
    """A fitted transform; distances are in the sample's units.

    ``residuals`` are 0 when ``exact``: there are only as many landmarks as
    the fit needs. ``leave_one_out`` is how far each landmark is from where
    the others put it, None when they cannot say.
    """

    matrix: list[list[float]]
    residuals: list[float]
    rms: float
    leave_one_out: list[float | None]
    suspect: int | None = Field(
        description="Index of the landmark without which the others agree far better."
    )
    exact: bool
    try_mirrored: bool


class NewTransform(BaseModel):
    """How to place an image on a sample."""

    sample: str
    origin: tf.Origin


class LandmarksToWrite(BaseModel):
    """Landmarks as they are now, saved or not, and the file to write."""

    sample: str
    origin: tf.FromLandmarks
    form: Literal["json", "csv"] = "json"


class LandmarksToRead(TextFile):
    """A file of landmarks, and the sample to open it on."""

    sample: str


class OpenedLandmarks(BaseModel):
    """The pairs of a file, which are not saved.

    ``model`` and ``mirrored`` are None when the file does not say, as in CSV.
    """

    landmarks: list[tf.Landmark]
    model: tf.Model | None
    mirrored: bool | None
    notes: list[lf.Note]


@router.get("/runs/{run}/images")
async def images(request: Request, run: RunDep) -> list[RunImageInfo]:
    """The images added to the run."""
    found = await read(request, run_images, run)
    return [RunImageInfo(**image.model_dump(), tile_size=TILE) for image in found]


@router.post("/runs/{run}/images")
async def new_image(
    request: Request, run: RunDep, body: Annotated[NewImage, Body()]
) -> JobStatus:
    """Start copying an image; poll ``GET /api/jobs/{id}`` for it."""
    path = Path(body.path.strip()).expanduser()
    if not path.is_absolute():
        raise ValueError(f"{body.path!r}: give the file's full path")

    def copy(context: JobContext) -> None:
        def progress(fraction: float, message: str) -> None:
            context.check()
            context.report(fraction, message)

        add_image(run, path, body.name.strip(), progress)

    runner: JobRunner = request.app.state.jobs
    return status_of(runner.status(runner.submit(copy)))


@router.get(
    "/runs/{run}/images/{name}/tiles/{level}/{col}/{row}",
    response_class=Response,
    responses={200: {"content": {"image/jpeg": {}}, "description": "A JPEG tile."}},
)
async def run_image_tile(
    request: Request, run: RunDep, name: str, level: int, col: int, row: int
) -> Response:
    """One tile of an added image."""
    body = await read(request, _jpeg, run, name, level, col, row)
    return Response(body, media_type="image/jpeg", headers=CACHE)


@router.get(
    "/runs/{run}/images/{name}/raw/{level}/{col}/{row}",
    response_class=Response,
    responses=BINARY_RESPONSE,
)
async def run_image_raw_tile(
    request: Request,
    run: RunDep,
    name: str,
    level: int,
    col: int,
    row: int,
    channel: int,
) -> Response:
    """One channel of a tile of an added image, as stored: rows by columns."""
    at = (level, col, row, channel)
    return await read(request, _raw, request, run, name, *at)


@router.post("/runs/{run}/images/{name}/stain")
async def run_image_stain(
    request: Request, run: RunDep, name: str, box: Annotated[StainBox, Body()]
) -> BoxColour:
    """The colour of a stain, or of the background, in a box on an added image."""
    return await read(request, _box, run, name, box)


@router.post("/runs/{run}/images/{name}/landmarks/file")
async def landmark_file(
    request: Request,
    ds: DatasetDep,
    run: RunDep,
    name: str,
    body: Annotated[LandmarksToWrite, Body()],
) -> TextFile:
    """Landmarks as a file to share. Nothing is saved."""
    return await read(request, _write_landmarks, ds, run, name, body)


@router.post("/runs/{run}/images/{name}/landmarks/open")
async def open_landmarks(
    request: Request,
    ds: DatasetDep,
    run: RunDep,
    name: str,
    body: Annotated[LandmarksToRead, Body()],
) -> OpenedLandmarks:
    """Check a file of landmarks against an image and the dataset. Nothing is saved."""
    return await read(request, _read_landmarks, ds, run, name, body)


@router.post("/transforms/matrix")
async def parse_matrix(body: Annotated[TextFile, Body()]) -> tf.FromMatrix:
    """Read a matrix from a file's text."""
    return tf.FromMatrix(file=body.name, matrix=tf.read_matrix(body.text, body.name))


@router.post("/transforms/fit")
async def fit_transform(body: Annotated[tf.FromLandmarks, Body()]) -> FitResult:
    """Fit a transform to landmarks, without saving it."""
    found = tf.fit(body)
    return FitResult(
        matrix=found.matrix.tolist(),
        residuals=found.residuals,
        rms=found.rms,
        leave_one_out=found.leave_one_out,
        suspect=found.suspect,
        exact=found.exact,
        try_mirrored=found.try_mirrored,
    )


@router.get("/runs/{run}/transforms")
async def transforms(request: Request, run: RunDep) -> list[tf.Transform]:
    """The transforms saved with the run."""
    return await read(request, run.transforms)


@router.put("/runs/{run}/transforms/{name}")
async def save_transform(
    request: Request,
    ds: DatasetDep,
    run: RunDep,
    name: str,
    body: Annotated[NewTransform, Body()],
) -> tf.Transform:
    """Save where an image lies, replacing any earlier transform of it."""
    if body.sample not in ds.samples():
        raise KeyError(f"no spatial sample {body.sample!r}")
    return await read(request, run.save_transform, name, body.sample, body.origin)


def _identities(
    ds: Dataset, run: AnalysisRun, name: str, sample: str
) -> tuple[lf.ImageIdentity, lf.DatasetIdentity]:
    image = next((image for image in run_images(run) if image.name == name), None)
    if image is None:
        raise KeyError(f"run {run.name!r} has no image {name!r}")
    if sample not in ds.samples():
        raise KeyError(f"no spatial sample {sample!r}")
    dataset = lf.DatasetIdentity(
        checksum=run.info.dataset_checksum,
        sample=sample,
        microns_per_unit=describe_sample(ds, sample).microns_per_unit,
    )
    return lf.image_identity(image), dataset


def _write_landmarks(
    ds: Dataset, run: AnalysisRun, name: str, body: LandmarksToWrite
) -> TextFile:
    image, dataset = _identities(ds, run, name, body.sample)
    if body.form == "json":
        text = lf.write_json(body.origin, image, dataset)
    else:
        text = lf.write_csv(body.origin, image)
    return TextFile(name=f"{name}-landmarks.{body.form}", text=text)


def _read_landmarks(
    ds: Dataset, run: AnalysisRun, name: str, body: LandmarksToRead
) -> OpenedLandmarks:
    file = lf.read_file(body.text, body.name)
    notes = lf.check_file(file, *_identities(ds, run, name, body.sample))
    if isinstance(file, list):
        return OpenedLandmarks(landmarks=file, model=None, mirrored=None, notes=notes)
    return OpenedLandmarks(
        landmarks=file.landmarks, model=file.model, mirrored=file.mirrored, notes=notes
    )


def _jpeg(run: AnalysisRun, name: str, level: int, col: int, row: int) -> bytes:
    return encode_jpeg(rgb8_tile(open_image(run, name), level, col, row))


def _box(run: AnalysisRun, name: str, box: StainBox) -> BoxColour:
    return read_box(open_image(run, name), box)


def _raw(request: Request, run: AnalysisRun, name: str, *at: int) -> Response:
    return raw_tile(request, open_image(run, name), *at)

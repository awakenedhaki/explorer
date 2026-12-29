"""Session files: what the interface shows, saved apart from the source data.

A session holds the views, the colouring, the selections and the window of one
dataset, named by its checksum. It is one JSON file in the user data directory, never
beside the source. Sets of cells are stored as bitmasks, one bit per cell.
"""

from __future__ import annotations

import base64
import binascii
import os
import uuid
import zlib
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Literal

import numpy as np
from platformdirs import user_data_dir
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from tessellum import __version__

WORKSPACE_VARIABLE = "TESSELLUM_WORKSPACE"
MAX_SETS = 50

Finite = Annotated[float, Field(allow_inf_nan=False)]
Fraction = Annotated[float, Field(ge=0, le=1)]
Density = Annotated[float, Field(ge=0, le=10)]
Light = Annotated[float, Field(ge=1, le=255)]
Pixels = Annotated[int, Field(ge=0, le=10_000)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Camera(_Strict):
    """Where a view looks: its centre in data coordinates, and log2 zoom."""

    target: tuple[Finite, Finite, Finite]
    zoom: Finite


class EmbeddingState(_Strict):
    """The embedding view."""

    name: str | None
    camera: Camera | None


class _Display(_Strict):
    """How a channel or a stain is drawn. A null is the default."""

    colour: Annotated[str, Field(pattern="^#[0-9A-Fa-f]{6}$")] | None = None
    range: tuple[Finite, Finite] | None = None
    gamma: Annotated[float, Field(ge=0.1, le=5)] | None = None


class ChannelDisplay(_Display):
    """How a channel is drawn. A null is the default, such as the automatic range."""

    visible: bool | None = None


class StainDisplay(_Display):
    """How a separated stain is drawn, and its optical density in each colour."""

    vector: tuple[Density, Density, Density] | None = None


class ImageDisplay(_Strict):
    """How an image is drawn, in every sample that has it.

    ``channels`` has the channels whose settings were changed. ``solo`` is the
    only one shown, if any. A null ``opacity`` is that of the spatial view.
    ``image_type``, ``view`` and ``stains`` are for colour images. ``stains``
    has the stains whose settings were changed, by name, and the residual.
    ``other`` names the stains of the type ``other``. A null ``background`` is
    white.
    """

    channels: dict[str, ChannelDisplay] = {}
    solo: str | None = None
    per_sample: bool = False
    opacity: Fraction | None = None
    image_type: Literal["fluorescence", "h&e", "h-dab", "other"] = "h&e"
    view: Literal["original", "stain-1", "stain-2", "stain-3", "residual"] = "original"
    stains: dict[str, StainDisplay] = {}
    other: Annotated[list[str], Field(max_length=3)] = []
    background: tuple[Light, Light, Light] | None = None


class ImageKey(_Strict):
    """An image of the dataset, or one that was added to the run."""

    name: str
    added: bool


class SpatialState(_Strict):
    """The spatial view.

    ``image`` is the one that is on; null for the sample's first, or for none
    if ``show_image`` is false. ``images`` has the settings by image name.
    """

    sample: str | None
    camera: Camera | None
    show_image: bool
    image_opacity: Fraction
    image: ImageKey | None = None
    images: dict[str, ImageDisplay] = {}
    cells: Literal["colour", "neutral", "hidden"] = "colour"


class ColouringState(_Strict):
    """What colours the cells, and how.

    ``value_range`` is null for the default range. ``hidden`` lists the
    categories filtered out.
    """

    kind: Literal["categorical", "continuous", "gene"] | None
    name: str | None
    layer: str | None
    colour_map: Literal["viridis", "cividis", "magma"]
    value_range: tuple[Finite, Finite] | None
    zeros_grey: bool
    hidden: list[str]


class CellSet(_Strict):
    """A named set of cells.

    ``cells`` has one bit per cell, in the dataset's order, first cell in the
    highest bit (``numpy.packbits``), compressed with zlib, in base64.
    """

    name: str = Field(min_length=1)
    cells: str


class Layout(_Strict):
    """Which parts of the window are open, and their sizes in pixels.

    ``left_tab`` and ``right_tab`` are the open tabs of the panels, and ``step``
    the workflow step that is open. The interface has narrower limits for the sizes.
    """

    left_tab: Literal["project", "workflow", "sets"] = "project"
    right_tab: Literal["step", "view"] = "view"
    centre: Literal["plots", "both", "map"] = "map"
    step: str | None = None
    left_width: Pixels = 226
    right_width: Pixels = 300
    code_height: Pixels = 160
    left_open: bool = True
    right_open: bool = True
    code_open: bool = False
    theme: Literal["system", "light", "dark"] = "system"


class Session(_Strict):
    """One dataset's views, colouring, selections and window.

    ``app_version`` and ``saved_at`` are set by the backend when it saves.
    ``run`` names the analysis run whose outputs are shown, if any.
    ``selection`` is the bitmask of the cells selected now, or null.
    """

    schema_version: Literal[1]
    dataset_checksum: str
    app_version: str | None = None
    saved_at: datetime | None = None
    run: str | None = None
    embedding: EmbeddingState
    spatial: SpatialState
    colouring: ColouringState
    point_size: float = Field(gt=0, le=100)
    opacity: Fraction
    selection: str | None
    sets: list[CellSet] = Field(max_length=MAX_SETS)
    layout: Layout = Layout()


class ChecksumMismatchError(ValueError):
    """The session belongs to another dataset, or to another version of it."""


def encode_mask(cells: np.ndarray, n_obs: int) -> str:
    """Encode a set of cells as a compressed bitmask.

    Args:
        cells: Cell indices, in any order.
        n_obs: Number of cells in the dataset.

    Returns:
        The bitmask, as described in ``CellSet``.
    """
    mask = np.zeros(n_obs, dtype=bool)
    mask[cells] = True
    return base64.b64encode(zlib.compress(np.packbits(mask).tobytes())).decode()


def decode_mask(encoded: str, n_obs: int) -> np.ndarray:
    """Decode a bitmask written by ``encode_mask`` or by the interface.

    Args:
        encoded: The bitmask.
        n_obs: Number of cells in the dataset.

    Returns:
        A boolean array, one value per cell.

    Raises:
        ValueError: If it is not a bitmask of ``n_obs`` cells.
    """
    size = (n_obs + 7) // 8
    try:
        # Never expand more than one byte past what the dataset needs.
        packed = zlib.decompressobj().decompress(
            base64.b64decode(encoded, validate=True), size + 1
        )
    except (binascii.Error, zlib.error) as error:
        raise ValueError(f"not a set of cells: {error}") from error
    if len(packed) != size:
        raise ValueError(f"not a set of cells for a dataset of {n_obs:,} cells")
    return np.unpackbits(np.frombuffer(packed, np.uint8), count=n_obs).astype(bool)


def data_dir() -> Path:
    """Return where sessions, analysis runs and prepared stores are kept.

    Returns:
        ``TESSELLUM_WORKSPACE`` when set, otherwise the user data directory.
    """
    chosen = os.environ.get(WORKSPACE_VARIABLE)
    return Path(chosen) if chosen else Path(user_data_dir("tessellum", appauthor=False))


def session_path(checksum: str) -> Path:
    """Return the file that holds a dataset's session.

    Args:
        checksum: The dataset's checksum.

    Returns:
        The path; the file may not exist.
    """
    return data_dir() / "sessions" / f"{checksum}.json"


def check_session(session: Session, checksum: str, n_obs: int) -> None:
    """Refuse a session that does not belong to the open dataset.

    Args:
        session: The session.
        checksum: The open dataset's checksum.
        n_obs: Its number of cells.

    Raises:
        ChecksumMismatchError: If the checksums differ; the message has both.
        ValueError: If a set of cells does not fit the dataset.
    """
    if session.dataset_checksum != checksum:
        raise ChecksumMismatchError(
            "this session is for another dataset, or the dataset has changed: the "
            f"session has checksum {session.dataset_checksum}, the open dataset "
            f"{checksum}"
        )
    if session.selection is not None:
        decode_mask(session.selection, n_obs)
    for cell_set in session.sets:
        decode_mask(cell_set.cells, n_obs)


def save_session(session: Session) -> Session:
    """Write a session to the user data directory, replacing the last one.

    Args:
        session: A session that passed ``check_session`` for the open dataset.

    Returns:
        The session as saved, with the package version and the time.
    """
    saved = session.model_copy(
        update={"app_version": __version__, "saved_at": datetime.now(UTC)}
    )
    path = session_path(saved.dataset_checksum)
    path.parent.mkdir(parents=True, exist_ok=True)
    # Written beside it and renamed, so a crash cannot leave half a file.
    partial = path.with_name(f"{path.name}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        partial.write_text(saved.model_dump_json(indent=2), encoding="utf-8")
        partial.replace(path)
    finally:
        partial.unlink(missing_ok=True)
    return saved


def load_session(checksum: str, n_obs: int) -> Session | None:
    """Read a dataset's saved session.

    Args:
        checksum: The dataset's checksum.
        n_obs: Its number of cells.

    Returns:
        The session, or ``None`` when none was saved.

    Raises:
        ValueError: If the file cannot be used; the message names it.
    """
    path = session_path(checksum)
    if not path.is_file():
        return None
    try:
        session = Session.model_validate_json(path.read_text(encoding="utf-8"))
        check_session(session, checksum, n_obs)
    except ValidationError as error:
        first = error.errors()[0]
        where = ".".join(str(part) for part in first["loc"])
        raise ValueError(
            f"{path}: not a session this version can read ({where}: {first['msg']})"
        ) from error
    except ValueError as error:
        raise ValueError(f"{path}: {error}") from error
    return session

"""The ``Dataset`` protocol that every reader implements, and ``open_dataset``.

The server depends only on this module. Arrays are ``float32`` or ``int32``,
in the dataset's cell order.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal, Protocol

import numpy as np

from tessellum.data.images import SampleImage

MAX_CATEGORIES = 1_000
"""String columns with more distinct values than this cannot be coloured."""

LOD_SEED = 0
"""Seed of the permutation that chooses which cells an overview draws."""

ColumnKind = Literal["categorical", "continuous", "unsupported"]


@dataclass(frozen=True)
class ColumnInfo:
    """Description of one cell metadata column.

    Attributes:
        name: Column name.
        kind: ``categorical``, ``continuous``, or ``unsupported`` for columns
            that cannot be coloured.
        n_categories: Number of categories, for categorical columns.
        reason: Why the column is unsupported, for unsupported columns.
        step: The workflow step that wrote it; None for the source's columns.
    """

    name: str
    kind: ColumnKind
    n_categories: int | None = None
    reason: str | None = None
    step: str | None = None


@dataclass(frozen=True)
class Column:
    """Values of one cell metadata column.

    Attributes:
        name: Column name.
        values: ``float32`` values with ``NaN`` for missing, for continuous
            columns; otherwise ``None``.
        codes: ``int32`` category codes with ``-1`` for missing, for
            categorical columns; otherwise ``None``.
        categories: Category labels, indexed by code.
    """

    name: str
    values: np.ndarray | None = None
    codes: np.ndarray | None = None
    categories: list[str] = field(default_factory=list)

    @property
    def is_categorical(self) -> bool:
        """Whether the column holds category codes."""
        return self.codes is not None


@dataclass(frozen=True)
class SpatialCoords:
    """Coordinates of the cells, spots or bins of one sample.

    Attributes:
        coords: ``float32`` positions, shape ``(n, 2)``, x then y, in the
            sample's global coordinate system.
        indices: ``int32`` index of the cell each position belongs to.
    """

    coords: np.ndarray
    indices: np.ndarray


class Dataset(Protocol):
    """Read-only access to one dataset. No method writes."""

    path: Path
    n_obs: int
    n_vars: int

    def checksum(self) -> str:
        """Return a fast checksum of the source, for sessions and stores."""
        ...

    def obs_names(self) -> np.ndarray:
        """Return cell IDs as strings."""
        ...

    def obs_columns(self) -> list[ColumnInfo]:
        """Describe every cell metadata column."""
        ...

    def obs_column(self, name: str) -> Column:
        """Return the values of one cell metadata column."""
        ...

    def var_names(self) -> np.ndarray:
        """Return gene names as strings."""
        ...

    def gene_ids(self) -> np.ndarray | None:
        """Return gene identifiers as strings, when the dataset has them."""
        ...

    def layers(self) -> list[str]:
        """Return the names of expression layers other than the main matrix."""
        ...

    def embeddings(self) -> list[str]:
        """Return the names of stored embeddings with at least 2 dimensions."""
        ...

    def embedding(self, name: str) -> np.ndarray:
        """Return the first 2 dimensions of an embedding, ``(n_obs, 2)``."""
        ...

    def samples(self) -> list[str]:
        """Return the names of samples that have spatial coordinates."""
        ...

    def spatial(self, sample: str) -> SpatialCoords:
        """Return the coordinates of one sample's cells."""
        ...

    def scalefactors(self, sample: str) -> dict[str, float]:
        """Return a sample's 10x scale factors; empty when there are none."""
        ...

    def images(self, sample: str) -> list[str]:
        """Return the names of a sample's tissue images, the default first."""
        ...

    def image(self, sample: str, name: str | None = None) -> SampleImage | None:
        """Return an image as a pyramid; the default, or None, without a name."""
        ...

    def expression(self, gene: str, layer: str | None = None) -> np.ndarray:
        """Return one gene's values for every cell, ``float32``."""
        ...

    def lod_order(self) -> np.ndarray:
        """Return a seeded permutation of cells, ``uint32``, for subsampling."""
        ...

    def close(self) -> None:
        """Release open files."""
        ...


def image_name(names: list[str], sample: str, name: str | None) -> str | None:
    """Return the name of the image to read.

    Args:
        names: The sample's images, the default first.
        sample: The sample.
        name: The one asked for; None for the default.

    Returns:
        Its name, or None when there is no default.

    Raises:
        KeyError: If the sample has no image of that name.
    """
    if name is None:
        return names[0] if names else None
    if name not in names:
        raise KeyError(f"sample {sample!r} has no tissue image {name!r}")
    return name


def make_lod_order(n_obs: int) -> np.ndarray:
    """Shuffle the cells with ``LOD_SEED``.

    Args:
        n_obs: Number of cells.

    Returns:
        ``uint32`` permutation; any first part is an unbiased sample.
    """
    return np.random.default_rng(LOD_SEED).permutation(n_obs).astype(np.uint32)


def open_dataset(path: str | Path, *, table: str | None = None) -> Dataset:
    """Open a dataset read-only, choosing the reader from its path and contents.

    Args:
        path: An ``.h5ad`` file, an AnnData ``.zarr`` store, a SpatialData
            ``.zarr`` store or a prepared store.
        table: For SpatialData stores with several tables, the one to use.

    Returns:
        The dataset.

    Raises:
        FileNotFoundError: If the path does not exist.
        ValueError: If the path is not a supported dataset.
    """
    from tessellum.data.anndata_reader import AnnDataReader, is_anndata_zarr
    from tessellum.data.spatial_reader import SpatialDataReader, is_spatialdata
    from tessellum.data.store import PreparedStore, is_prepared_store

    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(f"{path}: no such file or directory")
    if path.is_file():
        if _is_hdf5(path):
            return AnnDataReader.open_h5ad(path)
        raise ValueError(f"{path}: not an HDF5 file, so not a readable .h5ad")
    if is_prepared_store(path):
        return PreparedStore(path)
    if is_spatialdata(path):
        return SpatialDataReader(path, table=table)
    if is_anndata_zarr(path):
        return AnnDataReader.open_zarr(path)
    raise ValueError(
        f"{path}: a folder, but neither an AnnData nor a SpatialData .zarr store"
    )


def _is_hdf5(path: Path) -> bool:
    with open(path, "rb") as f:
        return f.read(8) == b"\x89HDF\r\n\x1a\n"

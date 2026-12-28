"""Lazy, read-only reader for AnnData in ``.h5ad`` and ``.zarr`` form.

The reader works on the AnnData on-disk format directly, through ``h5py`` or
``zarr``, and decodes single elements with ``anndata.io.read_elem``. It never
reads the expression matrix whole: a gene is one column, read directly from
column-compressed or dense storage, or by a scan over row chunks from
row-compressed storage.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from functools import cached_property
from pathlib import Path
from typing import Any

import anndata as ad
import h5py
import numpy as np
import pandas as pd
import scipy.sparse as sp
import zarr

from tessellum.data.checksum import fast_checksum
from tessellum.data.dataset import (
    MAX_CATEGORIES,
    Column,
    ColumnInfo,
    SpatialCoords,
    image_name,
    make_lod_order,
)
from tessellum.data.images import (
    ALL,
    Kind,
    SampleImage,
    describe_channels,
    name_channels,
    pyramid,
    region_reader,
    scaling_for,
    scanpy_affine,
    to_stored,
)

logger = logging.getLogger(__name__)

SAMPLE_COLUMNS = ("library_id", "sample")
"""Cell columns that name the sample, in order of preference."""

SCAN_ENTRIES = 1 << 23
"""Stored values read at a time when scanning a row-compressed matrix."""

# An HDF5 or Zarr group or array; neither library ships usable type stubs.
Node = Any


class AnnDataReader:
    """Read one AnnData object from an open HDF5 file or Zarr group.

    Attributes:
        path: The file or store on disk, used for messages and the checksum.
        n_obs: Number of cells.
        n_vars: Number of genes.
    """

    def __init__(self, root: Node, path: Path, *, handle: h5py.File | None = None):
        """Wrap an AnnData group.

        Args:
            root: The group holding ``obs``, ``var``, ``X`` and the rest.
            path: The file or store on disk.
            handle: An open HDF5 file to close with ``close``.
        """
        self.root = root
        self.path = path
        self._handle = handle
        self.n_obs = len(self.obs_names())
        self.n_vars = len(self.var_names())
        self._warned_scan = False
        self._image_names: dict[str, list[str]] = {}
        self._images: dict[tuple[str, str], SampleImage] = {}

    @classmethod
    def open_h5ad(cls, path: Path) -> AnnDataReader:
        """Open an ``.h5ad`` file read-only.

        Args:
            path: The file.

        Returns:
            The reader.
        """
        handle = h5py.File(path, "r")
        return cls(handle, path, handle=handle)

    @classmethod
    def open_zarr(cls, path: Path) -> AnnDataReader:
        """Open an AnnData ``.zarr`` store read-only.

        Args:
            path: The store folder.

        Returns:
            The reader.
        """
        return cls(zarr.open_group(path, mode="r"), path)

    def lod_order(self) -> np.ndarray:
        """Return the seeded permutation of cells used for subsampling.

        Returns:
            ``uint32`` array, the same as a prepared store of this dataset has.
        """
        return make_lod_order(self.n_obs)

    def close(self) -> None:
        """Close the HDF5 file, if there is one."""
        if self._handle is not None:
            self._handle.close()

    def __enter__(self) -> AnnDataReader:
        """Return the reader, for ``with`` blocks."""
        return self

    def __exit__(self, *exc: object) -> None:
        """Close the reader at the end of a ``with`` block."""
        self.close()

    def checksum(self) -> str:
        """Return a fast checksum of the source file or store.

        Returns:
            Hex digest from ``fast_checksum``.
        """
        return fast_checksum(self.path)

    # Names -----------------------------------------------------------------

    def obs_names(self) -> np.ndarray:
        """Return cell IDs.

        Returns:
            Array of strings.
        """
        return self._index("obs")

    def var_names(self) -> np.ndarray:
        """Return gene names.

        Returns:
            Array of strings.
        """
        return self._index("var")

    def _index(self, key: str) -> np.ndarray:
        group = self.root[key]
        values = ad.io.read_elem(group[_attr(group, "_index")])
        return np.asarray(values).astype(str)

    def gene_ids(self) -> np.ndarray | None:
        """Return gene identifiers from ``var["gene_ids"]``, if present.

        Returns:
            Array of strings, or ``None``.
        """
        var = self.root["var"]
        if "gene_ids" not in var:
            return None
        return np.asarray(ad.io.read_elem(var["gene_ids"])).astype(str)

    @cached_property
    def _gene_index(self) -> dict[str, int]:
        index: dict[str, int] = {}
        for i, name in enumerate(self.var_names()):
            index.setdefault(str(name), i)
        return index

    # Cell metadata -----------------------------------------------------------

    def obs_columns(self) -> list[ColumnInfo]:
        """Describe every cell metadata column.

        Returns:
            One entry per column, in the stored order.
        """
        return list(self._column_infos.values())

    @cached_property
    def _column_infos(self) -> dict[str, ColumnInfo]:
        group = self.root["obs"]
        order = list(_attr(group, "column-order", []))
        return {name: _describe(name, group[name]) for name in order}

    def obs_column(self, name: str) -> Column:
        """Return the values of one cell metadata column.

        Args:
            name: Column name.

        Returns:
            Codes and categories for categorical columns, ``float32`` values
            for continuous ones.

        Raises:
            KeyError: If there is no such column.
            ValueError: If the column cannot be coloured.
        """
        info = self._column_infos.get(name)
        if info is None:
            raise KeyError(f"{self.path}: no cell column {name!r}")
        if info.kind == "unsupported":
            raise ValueError(f"{self.path}: column {name!r} {info.reason}")
        return to_column(name, ad.io.read_elem(self.root["obs"][name]))

    # Embeddings and coordinates ------------------------------------------------

    def embeddings(self) -> list[str]:
        """Return the names of stored embeddings with at least 2 dimensions.

        ``spatial`` is excluded; it is exposed through ``spatial``.

        Returns:
            Embedding names, as stored in ``obsm``.
        """
        if "obsm" not in self.root:
            return []
        group = self.root["obsm"]
        return [
            name
            for name in sorted(group.keys())
            if name != "spatial" and _is_2d_array(group[name])
        ]

    def embedding(self, name: str) -> np.ndarray:
        """Return the first 2 dimensions of an embedding.

        Args:
            name: Embedding name.

        Returns:
            ``float32`` array of shape ``(n_obs, 2)``.

        Raises:
            KeyError: If there is no such embedding.
        """
        if name not in self.embeddings():
            raise KeyError(f"{self.path}: no embedding {name!r}")
        return np.asarray(self.root["obsm"][name][:, :2], dtype=np.float32)

    def samples(self) -> list[str]:
        """Return the names of samples with spatial coordinates.

        The sample of each cell comes from the first column in
        ``SAMPLE_COLUMNS`` that exists. Without one, all cells form one sample,
        named after the single ``uns["spatial"]`` entry if there is one.

        Returns:
            Sample names; empty when there are no coordinates.
        """
        if self._spatial_xy is None:
            return []
        return self._sample_groups[1]

    def spatial(self, sample: str) -> SpatialCoords:
        """Return the coordinates of one sample's cells.

        Args:
            sample: A name from ``samples``.

        Returns:
            Coordinates from ``obsm["spatial"]`` and the cells they belong to.

        Raises:
            KeyError: If there is no such sample.
        """
        if sample not in self.samples():
            raise KeyError(f"{self.path}: no spatial sample {sample!r}")
        codes, names = self._sample_groups
        indices = np.flatnonzero(codes == names.index(sample)).astype(np.int32)
        assert self._spatial_xy is not None
        return SpatialCoords(self._spatial_xy[indices], indices)

    @cached_property
    def _spatial_xy(self) -> np.ndarray | None:
        if "obsm" not in self.root or "spatial" not in self.root["obsm"]:
            return None
        node = self.root["obsm"]["spatial"]
        if not _is_2d_array(node):
            return None
        return np.asarray(node[:, :2], dtype=np.float32)

    @cached_property
    def _sample_groups(self) -> tuple[np.ndarray, list[str]]:
        for name in SAMPLE_COLUMNS:
            info = self._column_infos.get(name)
            if info is not None and info.kind == "categorical":
                column = self.obs_column(name)
                assert column.codes is not None
                return column.codes, column.categories
        keys = list(self.root["uns"]["spatial"].keys()) if self._has_uns_spatial else []
        label = keys[0] if len(keys) == 1 else "sample"
        return np.zeros(self.n_obs, np.int32), [label]

    def scalefactors(self, sample: str) -> dict[str, float]:
        """Return the 10x scale factors stored for one sample.

        They come from ``uns["spatial"][sample]["scalefactors"]``, or from the
        only entry of ``uns["spatial"]`` when the dataset has one sample, as
        scanpy and squidpy store them.

        Args:
            sample: A name from ``samples``.

        Returns:
            Numeric scale factors by name, such as ``spot_diameter_fullres``,
            ``bin_size_um`` or ``microns_per_pixel``; empty when there are none.

        Raises:
            KeyError: If there is no such sample.
        """
        library = self._library(sample)
        if library is None or "scalefactors" not in library:
            return {}
        group = library["scalefactors"]
        found: dict[str, float] = {}
        for name in group:
            value = np.asarray(group[name][()])
            if value.shape == () and np.issubdtype(value.dtype, np.number):
                found[str(name)] = float(value)
        return found

    def images(self, sample: str) -> list[str]:
        """Return the names of a sample's tissue images.

        Args:
            sample: A name from ``samples``.

        Returns:
            Those that can be placed on the sample, the default first.

        Raises:
            KeyError: If there is no such sample.
        """
        if sample not in self._image_names:
            self._image_names[sample] = self._find_images(sample)
        return self._image_names[sample]

    def image(self, sample: str, name: str | None = None) -> SampleImage | None:
        """Return a tissue image of a sample, as a pyramid.

        Args:
            sample: A name from ``samples``.
            name: A name from ``images``; None for the default.

        Returns:
            The image; None when the sample has none and no name is given.

        Raises:
            KeyError: If there is no such sample or image.
        """
        name = image_name(self.images(sample), sample, name)
        if name is None:
            return None
        if (sample, name) not in self._images:
            self._images[sample, name] = self._read_image(sample, name)
        return self._images[sample, name]

    def _find_images(self, sample: str) -> list[str]:
        """Those of ``uns["spatial"][sample]["images"]``: hires, lowres, others."""
        library = self._library(sample)
        if library is None or "images" not in library:
            return []
        stored = [str(name) for name in library["images"]]
        first = [name for name in ("hires", "lowres") if name in stored]
        names = first + [name for name in stored if name not in first]
        placed = [
            name
            for name in names
            if self._index_affine(library, sample, name, name == names[0]) is not None
        ]
        for name in names:
            if name not in placed:
                logger.warning(
                    "%s: sample %r has a %s image but no tissue_%s_scalef to place it",
                    self.path,
                    sample,
                    name,
                    name,
                )
        return placed

    def _index_affine(
        self, library: Any, sample: str, name: str, first: bool
    ) -> np.ndarray | None:
        """From the sample to an image's pixel indices; None when not known.

        ``image_affine``, when there is one, is of the first image. Others are
        placed by their ``tissue_<name>_scalef``.
        """
        if first and "image_affine" in library:
            return np.asarray(library["image_affine"][()], dtype=np.float64)
        scale = self.scalefactors(sample).get(f"tissue_{name}_scalef")
        if scale is None:
            return None
        return np.array([[scale, 0.0, 0.0], [0.0, scale, 0.0]])

    def _read_image(self, sample: str, name: str) -> SampleImage:
        library: Any = self._library(sample)
        first = name == self.images(sample)[0]
        index_affine = self._index_affine(library, sample, name, first)
        assert index_affine is not None  # images() lists only those with one
        pixels = np.asarray(library["images"][name][()])
        if pixels.ndim == 2:
            pixels = pixels[:, :, None]
        kind: Kind = "colour" if pixels.shape[2] in (3, 4) else "channels"
        pixels = pixels[:, :, : 3 if kind == "colour" else 1]
        scaling = scaling_for(pixels.dtype, [(ALL, pixels)], pixels.shape[2], kind)
        stored = to_stored(pixels, scaling)
        height, width = stored.shape[:2]
        levels = pyramid(height, width, region_reader(stored))
        names = name_channels([""], kind)
        channels = describe_channels(levels[-1].read(ALL, ALL), names, scaling)
        affine = scanpy_affine(index_affine)
        return SampleImage(levels, affine, name, channels, kind, scaling)

    def _library(self, sample: str) -> Node | None:
        """The ``uns["spatial"]`` entry for a sample, if there is one."""
        if sample not in self.samples():
            raise KeyError(f"{self.path}: no spatial sample {sample!r}")
        if not self._has_uns_spatial:
            return None
        libraries = self.root["uns"]["spatial"]
        if sample in libraries:
            return libraries[sample]
        if len(libraries) == 1 and len(self.samples()) == 1:
            return libraries[next(iter(libraries.keys()))]
        return None

    @property
    def _has_uns_spatial(self) -> bool:
        return "uns" in self.root and "spatial" in self.root["uns"]

    # Expression ----------------------------------------------------------------

    def layers(self) -> list[str]:
        """Return the names of stored layers.

        Returns:
            Layer names.
        """
        return sorted(self.root["layers"].keys()) if "layers" in self.root else []

    def expression(self, gene: str, layer: str | None = None) -> np.ndarray:
        """Return one gene's values for every cell.

        Args:
            gene: Gene name, as in ``var_names``.
            layer: A layer name, or ``None`` for the main matrix.

        Returns:
            ``float32`` array of length ``n_obs``.

        Raises:
            KeyError: If the gene or layer does not exist, or there is no main
                matrix.
            ValueError: If the matrix is stored in an unsupported encoding.
        """
        column = self._gene_index.get(gene)
        if column is None:
            raise KeyError(f"{self.path}: no gene {gene!r}")
        matrix = self._matrix(layer)
        encoding = _attr(matrix, "encoding-type", "array")
        if encoding == "csc_matrix":
            return self._read_csc(matrix, column)
        if encoding == "csr_matrix":
            return self._scan_csr(matrix, column)
        if encoding == "array":
            return np.asarray(matrix[:, column], dtype=np.float32)
        raise ValueError(f"{self.path}: unsupported matrix encoding {encoding!r}")

    def _matrix(self, layer: str | None) -> Node:
        if layer is None:
            if "X" not in self.root:
                raise KeyError(f"{self.path}: no main matrix X; choose a layer")
            return self.root["X"]
        if layer not in self.layers():
            raise KeyError(f"{self.path}: no layer {layer!r}; has {self.layers()}")
        return self.root["layers"][layer]

    def _read_csc(self, matrix: Node, column: int) -> np.ndarray:
        start, end = (int(v) for v in matrix["indptr"][column : column + 2])
        out = np.zeros(self.n_obs, np.float32)
        out[matrix["indices"][start:end]] = matrix["data"][start:end]
        return out

    def _scan_csr(self, matrix: Node, column: int) -> np.ndarray:
        if not self._warned_scan:
            logger.warning(
                "%s stores expression by cell, so reading one gene scans the "
                "whole matrix. Run `tessellum prepare` to make gene reads fast.",
                self.path,
            )
            self._warned_scan = True
        indptr = np.asarray(matrix["indptr"][:], dtype=np.int64)
        indices, data = matrix["indices"], matrix["data"]
        out = np.zeros(self.n_obs, np.float32)
        for row, end in ranges_by_entries(indptr, SCAN_ENTRIES):
            start_entry, end_entry = int(indptr[row]), int(indptr[end])
            hits = np.flatnonzero(indices[start_entry:end_entry] == column)
            if hits.size:
                rows = np.searchsorted(indptr, start_entry + hits, "right") - 1
                out[rows] = np.asarray(data[start_entry:end_entry])[hits]
        return out

    # Whole-matrix access, for prepare -------------------------------------------

    def has_main_matrix(self) -> bool:
        """Say whether the file has a main matrix ``X``.

        Returns:
            False when expression is only in layers.
        """
        return "X" in self.root

    def matrix_encoding(self, layer: str | None = None) -> str:
        """Return how a matrix is stored.

        Args:
            layer: A layer name, or ``None`` for the main matrix.

        Returns:
            ``csr_matrix``, ``csc_matrix`` or ``array``.
        """
        return str(_attr(self._matrix(layer), "encoding-type", "array"))

    def row_blocks(
        self, layer: str | None = None, max_entries: int = SCAN_ENTRIES
    ) -> Iterator[tuple[int, sp.csr_matrix]]:
        """Yield a row-stored or dense matrix as consecutive blocks of rows.

        Args:
            layer: A layer name, or ``None`` for the main matrix.
            max_entries: Stored values per block, at most (a single row may
                exceed it).

        Yields:
            The first row of each block and the block as ``float32`` CSR.

        Raises:
            ValueError: For column-compressed matrices; read them with
                ``csc_parts``.
        """
        matrix = self._matrix(layer)
        encoding = self.matrix_encoding(layer)
        if encoding == "array":
            rows = max(1, max_entries // max(1, self.n_vars))
            for row in range(0, self.n_obs, rows):
                dense = np.asarray(matrix[row : row + rows], dtype=np.float32)
                yield row, sp.csr_matrix(dense)
            return
        if encoding != "csr_matrix":
            raise ValueError(f"{self.path}: {encoding} is not stored by row")
        indptr = np.asarray(matrix["indptr"][:], dtype=np.int64)
        for row, end in ranges_by_entries(indptr, max_entries):
            start_entry, end_entry = int(indptr[row]), int(indptr[end])
            block = sp.csr_matrix(
                (
                    np.asarray(matrix["data"][start_entry:end_entry], np.float32),
                    np.asarray(matrix["indices"][start_entry:end_entry], np.int64),
                    indptr[row : end + 1] - start_entry,
                ),
                shape=(end - row, self.n_vars),
            )
            yield row, block

    def csc_parts(self, layer: str | None = None) -> tuple[np.ndarray, Node, Node]:
        """Return the parts of a column-compressed matrix without reading them.

        Args:
            layer: A layer name, or ``None`` for the main matrix.

        Returns:
            ``indptr`` as ``int64``, and the ``indices`` and ``data`` arrays
            on disk.
        """
        matrix = self._matrix(layer)
        indptr = np.asarray(matrix["indptr"][:], dtype=np.int64)
        return indptr, matrix["indices"], matrix["data"]


def ranges_by_entries(
    indptr: np.ndarray, max_entries: int
) -> Iterator[tuple[int, int]]:
    """Split rows (or genes) into ranges holding at most ``max_entries`` values.

    Args:
        indptr: Offsets of each row in the stored values, length ``n + 1``.
        max_entries: Values per range, at most; a single row may exceed it.

    Yields:
        ``(start, end)`` row ranges covering every row once, in order.
    """
    n_rows = len(indptr) - 1
    row = 0
    while row < n_rows:
        end = int(np.searchsorted(indptr, indptr[row] + max_entries, "right")) - 1
        end = min(max(end, row + 1), n_rows)
        yield row, end
        row = end


def is_anndata_zarr(path: Path) -> bool:
    """Tell whether a folder is an AnnData ``.zarr`` store.

    Args:
        path: A folder.

    Returns:
        True when its root is encoded as ``anndata``.
    """
    try:
        group = zarr.open_group(path, mode="r")
    except Exception:  # not a Zarr store at all
        return False
    return bool(group.attrs.get("encoding-type") == "anndata")


def _attr(node: Node, key: str, default: Any = None) -> Any:
    value = node.attrs.get(key, default)
    return value.decode() if isinstance(value, bytes) else value


def _is_2d_array(node: Node) -> bool:
    shape = getattr(node, "shape", None)
    return shape is not None and len(shape) == 2 and shape[1] >= 2


def _describe(name: str, node: Node) -> ColumnInfo:
    """Describe a column from its encoding, reading values only for strings."""
    encoding = _attr(node, "encoding-type", "array")
    if encoding == "categorical":
        return categorical_info(name, node["categories"].shape[0])
    if encoding in ("nullable-integer", "nullable-float"):
        return ColumnInfo(name, "continuous")
    if encoding == "nullable-boolean":
        return ColumnInfo(name, "categorical", 2)
    if encoding == "array" and node.dtype.kind in "iuf":
        return ColumnInfo(name, "continuous")
    if encoding == "array" and node.dtype.kind == "b":
        return ColumnInfo(name, "categorical", 2)
    if encoding in ("string-array", "nullable-string-array"):
        values = pd.Series(ad.io.read_elem(node))
        return categorical_info(name, int(values.nunique(dropna=True)))
    return ColumnInfo(
        name, "unsupported", reason=f"has unsupported encoding {encoding}"
    )


def categorical_info(name: str, n: int) -> ColumnInfo:
    """Describe a categorical column, unsupported when it has too many categories.

    Args:
        name: Column name.
        n: Number of categories.

    Returns:
        The description.
    """
    if n > MAX_CATEGORIES:
        reason = f"has {n} distinct values; at most {MAX_CATEGORIES} can be coloured"
        return ColumnInfo(name, "unsupported", n, reason)
    return ColumnInfo(name, "categorical", n)


def to_column(name: str, values: Any) -> Column:
    """Convert decoded column values into codes or ``float32`` values.

    Args:
        name: Column name.
        values: Numbers, booleans, strings or a categorical.

    Returns:
        The column.
    """
    if isinstance(values, pd.Categorical):
        categories = [str(c) for c in values.categories]
        return Column(name, codes=values.codes.astype(np.int32), categories=categories)
    series = pd.Series(values)
    if pd.api.types.is_bool_dtype(series.dtype):
        codes = series.map({False: 0, True: 1}).fillna(-1).to_numpy(np.int32)
        return Column(name, codes=codes, categories=["False", "True"])
    if pd.api.types.is_numeric_dtype(series.dtype):
        floats = series.to_numpy(dtype=np.float64, na_value=np.nan)
        return Column(name, values=floats.astype(np.float32))
    codes, uniques = pd.factorize(series, sort=True)
    return Column(
        name, codes=codes.astype(np.int32), categories=[str(u) for u in uniques]
    )

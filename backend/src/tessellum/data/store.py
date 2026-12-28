"""The prepared store: a gene-major copy of a dataset, built for fast reads.

``write_store`` converts any AnnData or SpatialData reader into a Zarr folder
in which one gene is one contiguous read. ``PreparedStore`` reads it back
through the ``Dataset`` protocol. Layout::

    <name>.tessellum.zarr/
      manifest.json      schema version, source, checksum, and what is stored
      obs/_index         cell IDs
      obs/<key>          float32 values, or int32 codes with categories in attrs
      var/names          gene names
      var/gene_ids       gene identifiers, when the source has them
      X/indptr           int64, length n_vars + 1
      X/indices          uint32 cell indices, gene by gene
      X/data             float32 values
      coords/<key>       float32 (n_obs, 2) per embedding
      spatial/<key>/     coords and indices per sample
      lod/order          uint32 seeded permutation of cells for subsampling

Columns, embeddings and samples are stored under numbered keys, because their
names may contain characters Zarr paths cannot; ``manifest.json`` maps names
to keys. The store is written to a temporary folder beside the output and
renamed into place with its manifest, so a failed or cancelled run leaves no
half-written store.
"""

from __future__ import annotations

import datetime as dt
import json
import shutil
import uuid
from collections.abc import Callable, Iterator
from functools import cached_property
from pathlib import Path
from typing import Any

import numpy as np
import zarr

from tessellum import __version__
from tessellum.data.anndata_reader import AnnDataReader, ranges_by_entries
from tessellum.data.checksum import fast_checksum
from tessellum.data.dataset import (
    LOD_SEED,
    Column,
    ColumnInfo,
    SpatialCoords,
    image_name,
    make_lod_order,
)
from tessellum.data.images import (
    ALL,
    Channel,
    ImageLevel,
    SampleImage,
    bands,
    create_level,
    describe_channels,
    name_channels,
    region_reader,
)

SCHEMA_VERSION = 3
"""Version 2 adds tissue images as 8-bit RGB; version 3 keeps their channels."""
READABLE = (2, 3)
MANIFEST = "manifest.json"
SUFFIX = ".tessellum.zarr"
BLOCK_ENTRIES = 1 << 28
"""Values gathered in memory per pass over the source, at most: about 2 GB."""
BYTES_PER_ENTRY = 16
"""Memory to plan for each gathered value, with room for sorting."""


def is_prepared_store(path: Path) -> bool:
    """Tell whether a path is a prepared store.

    Args:
        path: Any path.

    Returns:
        True when it is a folder holding ``manifest.json``.
    """
    return path.is_dir() and (path / MANIFEST).is_file()


def default_output(source: Path) -> Path:
    """Return the default store path: beside the source, with ``SUFFIX``.

    Args:
        source: The input file or folder.

    Returns:
        For ``data/x.h5ad`` or ``data/x.zarr``, ``data/x.tessellum.zarr``.
    """
    name = source.name
    for suffix in (".h5ad", ".zarr"):
        name = name.removesuffix(suffix)
    return source.parent / f"{name}{SUFFIX}"


def check_output(source: Path, out: Path, *, force: bool = False) -> None:
    """Refuse output paths that could touch the source or other data.

    Args:
        source: The input file or folder.
        out: The intended store path.
        force: Allow replacing an existing prepared store.

    Raises:
        ValueError: If the output is the source, lies inside it, or contains it.
        FileExistsError: If the output exists and ``force`` is not set, or it
            exists and is not a prepared store.
    """
    src, dst = source.resolve(), out.resolve()
    if dst == src or src in dst.parents:
        raise ValueError(f"{out}: the output must not be inside the input {source}")
    if dst in src.parents:
        raise ValueError(f"{out}: the output must not contain the input {source}")
    if dst.exists():
        if not is_prepared_store(dst):
            raise FileExistsError(
                f"{out} exists and is not a prepared store; refusing to replace it"
            )
        if not force:
            raise FileExistsError(f"{out} exists; pass --force to replace it")


def write_store(
    dataset: AnnDataReader,
    out_path: Path,
    layer: str | None = None,
    chunk_mb: int = 64,
    *,
    force: bool = False,
    source: Path | None = None,
    memory_budget_bytes: int | None = None,
    progress: Callable[[float], None] = lambda fraction: None,
) -> Path:
    """Write a prepared store from a dataset, in bounded memory.

    Row-stored and dense matrices are converted in passes: one counts the
    values per gene, then each further pass reads the source once and
    gathers the values of a block of genes holding at most ``BLOCK_ENTRIES``
    values, in cell order. Column-compressed matrices are copied directly.

    Args:
        dataset: The source reader.
        out_path: The store folder to create.
        layer: The matrix to store: a layer name, or ``None`` for ``X``.
        chunk_mb: Target size of one stored chunk of ``X/indices`` or
            ``X/data``.
        force: Replace an existing prepared store at ``out_path``.
        source: The original input, when ``dataset`` reads a converted copy
            of it (vendor folders). Recorded in the manifest and protected by
            the output checks. Defaults to ``dataset.path``.
        memory_budget_bytes: Memory to plan for; less means more passes.
        progress: Receives the fraction done, often. An exception it raises
            stops the work and leaves nothing behind.

    Returns:
        The store path.
    """
    source = source or dataset.path
    check_output(source, out_path, force=force)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.parent / f".{out_path.name}.tmp-{uuid.uuid4().hex[:8]}"
    try:
        root = zarr.open_group(tmp, mode="w")
        block = BLOCK_ENTRIES
        if memory_budget_bytes is not None:
            block = max(1, min(block, memory_budget_bytes // BYTES_PER_ENTRY))
        manifest = _write_contents(
            root, dataset, layer, chunk_mb * 2**20 // 4, block, progress
        )
        manifest["source_path"] = str(source.resolve())
        manifest["source_checksum"] = fast_checksum(source)
        (tmp / MANIFEST).write_text(json.dumps(manifest, indent=2) + "\n")
        if out_path.exists():  # check_output allowed it: a store, with force
            shutil.rmtree(out_path)
        tmp.rename(out_path)
    finally:
        if tmp.exists():
            shutil.rmtree(tmp)
    return out_path


def _write_contents(
    root: Any,
    dataset: AnnDataReader,
    layer: str | None,
    chunk_entries: int,
    block_entries: int,
    progress: Callable[[float], None],
) -> dict[str, Any]:
    _strings(root, "obs/_index", dataset.obs_names())
    columns = []
    for i, info in enumerate(dataset.obs_columns()):
        entry: dict[str, Any] = {"name": info.name, "key": str(i), "kind": info.kind}
        if info.kind == "categorical":
            column = dataset.obs_column(info.name)
            array = root.create_array(f"obs/{i}", data=column.codes)
            array.attrs["categories"] = column.categories
            entry["n_categories"] = len(column.categories)
        elif info.kind == "continuous":
            root.create_array(f"obs/{i}", data=dataset.obs_column(info.name).values)
        else:
            entry["reason"] = info.reason
        columns.append(entry)

    _strings(root, "var/names", dataset.var_names())
    gene_ids = dataset.gene_ids()
    if gene_ids is not None:
        _strings(root, "var/gene_ids", gene_ids)

    embeddings = []
    for i, name in enumerate(dataset.embeddings()):
        root.create_array(f"coords/{i}", data=dataset.embedding(name))
        embeddings.append({"name": name, "key": str(i)})
    samples = []
    written: dict[int, dict[str, Any]] = {}  # an image may be in several samples
    for i, sample in enumerate(dataset.samples()):
        coords = dataset.spatial(sample)
        root.create_array(f"spatial/{i}/coords", data=coords.coords)
        root.create_array(f"spatial/{i}/indices", data=coords.indices)
        sample_entry: dict[str, Any] = {
            "name": sample,
            "key": str(i),
            "scalefactors": dataset.scalefactors(sample),
        }
        images = []
        for j, name in enumerate(dataset.images(sample)):
            image = dataset.image(sample, name)
            assert image is not None  # it has a name
            if id(image) not in written:
                written[id(image)] = _write_image(root, f"images/{i}/{j}", image)
            images.append(written[id(image)])
        sample_entry["images"] = images
        samples.append(sample_entry)

    root.create_array("lod/order", data=make_lod_order(dataset.n_obs))
    nnz = _write_matrix(root, dataset, layer, chunk_entries, block_entries, progress)

    return {
        "schema_version": SCHEMA_VERSION,
        "source_path": "",
        "source_checksum": "",
        "package_version": __version__,
        "created": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
        "matrix": layer or "X",
        "n_obs": dataset.n_obs,
        "n_vars": dataset.n_vars,
        "nnz": nnz,
        "columns": columns,
        "embeddings": embeddings,
        "samples": samples,
        "lod_seed": LOD_SEED,
    }


def _write_image(root: Any, prefix: str, image: SampleImage) -> dict[str, Any]:
    """Write each level as it is, a band at a time; return its manifest entry."""
    n = len(image.channels)
    dtype = image.levels[-1].read(slice(1), slice(1)).dtype
    for k, level in enumerate(image.levels):
        shape = (level.height, level.width, n)
        out = create_level(root, f"{prefix}/{k}", shape, dtype, image.kind)
        for rows, channels in bands(level.height, n, image.kind):
            out[rows, :, channels] = level.read(rows, ALL, channels)
    return {
        "key": prefix,
        "source": image.name,
        "kind": image.kind,
        "channels": [channel.model_dump() for channel in image.channels],
        "scaling": image.scaling,
        "levels": [[lv.height, lv.width] for lv in image.levels],
        "scales": [list(lv.scale) for lv in image.levels],
        "to_sample": np.asarray(image.to_sample).tolist(),
    }


def _strings(root: Any, name: str, values: np.ndarray) -> None:
    root.create_array(name, shape=values.shape, dtype=str)[:] = values


def _write_matrix(
    root: Any,
    dataset: AnnDataReader,
    layer: str | None,
    chunk_entries: int,
    block_entries: int,
    progress: Callable[[float], None],
) -> int:
    """Write ``X`` gene by gene and return the number of stored values."""
    if dataset.matrix_encoding(layer) == "csc_matrix":
        indptr, indices, data = dataset.csc_parts(layer)
        out_indices, out_data = _matrix_arrays(root, indptr, chunk_entries)
        for start, end in _spans(int(indptr[-1]), chunk_entries):
            progress(start / int(indptr[-1]))
            out_indices[start:end] = np.asarray(indices[start:end], np.uint32)
            out_data[start:end] = np.asarray(data[start:end], np.float32)
        return int(indptr[-1])

    counts = np.zeros(dataset.n_vars, np.int64)
    for row0, block in dataset.row_blocks(layer):
        progress(row0 / dataset.n_obs / 10)  # counting takes little of the time
        counts += np.bincount(block.indices, minlength=dataset.n_vars)
    indptr = np.concatenate([[0], np.cumsum(counts)])
    out_indices, out_data = _matrix_arrays(root, indptr, chunk_entries)
    passes = list(ranges_by_entries(indptr, block_entries))
    for n, (first, last) in enumerate(passes):
        base, size = int(indptr[first]), int(indptr[last] - indptr[first])
        rows = np.empty(size, np.uint32)
        values = np.empty(size, np.float32)
        cursor = indptr[first:last] - base
        for row0, block in dataset.row_blocks(layer):
            progress(0.1 + 0.9 * (n + row0 / dataset.n_obs) / len(passes))
            keep = (block.indices >= first) & (block.indices < last)
            if not keep.any():
                continue
            genes = block.indices[keep] - first
            block_rows = np.repeat(np.arange(block.shape[0]), np.diff(block.indptr))
            order = np.argsort(genes, kind="stable")  # rows stay ascending per gene
            genes = genes[order]
            per_gene = np.bincount(genes, minlength=last - first)
            group_start = np.cumsum(per_gene) - per_gene
            position = cursor[genes] + np.arange(len(genes)) - group_start[genes]
            rows[position] = row0 + block_rows[keep][order]
            values[position] = block.data[keep][order]
            cursor += per_gene
        out_indices[base : base + size] = rows
        out_data[base : base + size] = values
    return int(indptr[-1])


def _matrix_arrays(
    root: Any, indptr: np.ndarray, chunk_entries: int
) -> tuple[Any, Any]:
    root.create_array("X/indptr", data=indptr.astype(np.int64))
    nnz = int(indptr[-1])
    chunks = (max(1, min(chunk_entries, nnz)),)
    indices = root.create_array(
        "X/indices", shape=(nnz,), dtype=np.uint32, chunks=chunks
    )
    data = root.create_array("X/data", shape=(nnz,), dtype=np.float32, chunks=chunks)
    return indices, data


def _spans(total: int, step: int) -> Iterator[tuple[int, int]]:
    for start in range(0, total, step):
        yield start, min(start + step, total)


class PreparedStore:
    """Read a prepared store through the ``Dataset`` protocol.

    Attributes:
        path: The store folder.
        manifest: The parsed ``manifest.json``.
        n_obs: Number of cells.
        n_vars: Number of genes.
    """

    def __init__(self, path: Path):
        """Open a prepared store read-only.

        Args:
            path: The store folder.

        Raises:
            ValueError: If the store was written with another schema version.
        """
        self.path = path
        self.manifest: dict[str, Any] = json.loads((path / MANIFEST).read_text())
        version = self.manifest.get("schema_version")
        if version not in READABLE:
            raise ValueError(
                f"{path}: store schema version {version}, but this version of "
                f"tessellum reads versions 2 and 3. Run `tessellum prepare` "
                "again on the source."
            )
        self.root: Any = zarr.open_group(path, mode="r")
        self.n_obs = int(self.manifest["n_obs"])
        self.n_vars = int(self.manifest["n_vars"])
        self._images: dict[tuple[str, str], SampleImage] = {}

    def close(self) -> None:
        """Nothing to release; present for the protocol."""

    def __enter__(self) -> PreparedStore:
        """Return the store, for ``with`` blocks."""
        return self

    def __exit__(self, *exc: object) -> None:
        """End a ``with`` block."""

    def checksum(self) -> str:
        """Return the source's checksum, recorded when the store was written.

        A session saved on the source therefore opens on its store too.

        Returns:
            Hex digest.
        """
        return str(self.manifest["source_checksum"])

    def obs_names(self) -> np.ndarray:
        """Return cell IDs.

        Returns:
            Array of strings.
        """
        return _read_strings(self.root["obs/_index"][:])

    def obs_columns(self) -> list[ColumnInfo]:
        """Describe every cell metadata column.

        Returns:
            One entry per column, in the source's order.
        """
        return [
            ColumnInfo(c["name"], c["kind"], c.get("n_categories"), c.get("reason"))
            for c in self.manifest["columns"]
        ]

    def obs_column(self, name: str) -> Column:
        """Return the values of one cell metadata column.

        Args:
            name: Column name.

        Returns:
            Codes and categories, or ``float32`` values.

        Raises:
            KeyError: If there is no such column.
            ValueError: If the column cannot be coloured.
        """
        entry = _find(self.manifest["columns"], name, self.path, "cell column")
        if entry["kind"] == "unsupported":
            raise ValueError(f"{self.path}: column {name!r} {entry['reason']}")
        array = self.root[f"obs/{entry['key']}"]
        if entry["kind"] == "categorical":
            categories = list(array.attrs["categories"])
            return Column(name, codes=array[:], categories=categories)
        return Column(name, values=array[:])

    def var_names(self) -> np.ndarray:
        """Return gene names.

        Returns:
            Array of strings.
        """
        return _read_strings(self.root["var/names"][:])

    def gene_ids(self) -> np.ndarray | None:
        """Return gene identifiers, when the source had them.

        Returns:
            Array of strings, or ``None``.
        """
        if "gene_ids" not in self.root["var"]:
            return None
        return _read_strings(self.root["var/gene_ids"][:])

    def layers(self) -> list[str]:
        """Return other layers: none, since a store holds one matrix.

        Returns:
            An empty list.
        """
        return []

    def embeddings(self) -> list[str]:
        """Return embedding names.

        Returns:
            Names, as in the source.
        """
        return [e["name"] for e in self.manifest["embeddings"]]

    def embedding(self, name: str) -> np.ndarray:
        """Return an embedding.

        Args:
            name: Embedding name.

        Returns:
            ``float32`` array of shape ``(n_obs, 2)``.
        """
        entry = _find(self.manifest["embeddings"], name, self.path, "embedding")
        return np.asarray(self.root[f"coords/{entry['key']}"][:])

    def samples(self) -> list[str]:
        """Return sample names.

        Returns:
            Names, as in the source.
        """
        return [s["name"] for s in self.manifest["samples"]]

    def spatial(self, sample: str) -> SpatialCoords:
        """Return the coordinates of one sample's cells.

        Args:
            sample: A name from ``samples``.

        Returns:
            Coordinates and the cells they belong to.
        """
        entry = _find(self.manifest["samples"], sample, self.path, "spatial sample")
        group = self.root[f"spatial/{entry['key']}"]
        return SpatialCoords(group["coords"][:], group["indices"][:])

    def scalefactors(self, sample: str) -> dict[str, float]:
        """Return a sample's 10x scale factors, as copied from the source.

        Args:
            sample: A name from ``samples``.

        Returns:
            Scale factors by name; empty when the source had none.
        """
        entry = _find(self.manifest["samples"], sample, self.path, "spatial sample")
        return dict(entry.get("scalefactors", {}))

    def images(self, sample: str) -> list[str]:
        """Return the names of a sample's tissue images.

        Args:
            sample: A name from ``samples``.

        Returns:
            Their names, the default first.
        """
        return [str(info["source"]) for info in self._image_entries(sample)]

    def image(self, sample: str, name: str | None = None) -> SampleImage | None:
        """Return a stored image pyramid of a sample.

        Args:
            sample: A name from ``samples``.
            name: A name from ``images``; None for the default.

        Returns:
            The image; None when the source had none and no name is given.

        Raises:
            KeyError: If there is no such sample or image.
        """
        names = self.images(sample)
        name = image_name(names, sample, name)
        if name is None:
            return None
        if (sample, name) not in self._images:
            info = self._image_entries(sample)[names.index(name)]
            self._images[sample, name] = self._read_image(sample, info)
        return self._images[sample, name]

    def _image_entries(self, sample: str) -> list[dict[str, Any]]:
        entry = _find(self.manifest["samples"], sample, self.path, "spatial sample")
        old = entry.get("image")  # version 2: one image, reduced to 8-bit RGB
        return [old] if old else list(entry.get("images", []))

    def _read_image(self, sample: str, info: dict[str, Any]) -> SampleImage:
        entry = _find(self.manifest["samples"], sample, self.path, "spatial sample")
        key = info.get("key", f"images/{entry['key']}")
        levels = [
            ImageLevel(
                height,
                width,
                region_reader(self.root[f"{key}/{k}"]),
                (float(scale[0]), float(scale[1])),
            )
            for k, ((height, width), scale) in enumerate(
                zip(info["levels"], info["scales"], strict=True)
            )
        ]
        affine, name = np.asarray(info["to_sample"]), info["source"]
        if "channels" not in info:  # version 2
            coarsest = levels[-1].read(ALL, ALL)
            channels = describe_channels(coarsest, name_channels([], "colour"), None)
            cutoffs = info["cutoffs"]
            return SampleImage(
                levels, affine, name, channels, "colour", cutoffs=cutoffs
            )
        channels = [Channel.model_validate(channel) for channel in info["channels"]]
        scaling = info["scaling"] and [tuple(one) for one in info["scaling"]]
        return SampleImage(levels, affine, name, channels, info["kind"], scaling)

    def lod_order(self) -> np.ndarray:
        """Return the seeded permutation of cells used for subsampling.

        Returns:
            ``uint32`` array of length ``n_obs``.
        """
        return np.asarray(self.root["lod/order"][:])

    @cached_property
    def _gene_index(self) -> dict[str, int]:
        index: dict[str, int] = {}
        for i, name in enumerate(self.var_names()):
            index.setdefault(str(name), i)
        return index

    @cached_property
    def _indptr(self) -> np.ndarray:
        return np.asarray(self.root["X/indptr"][:], dtype=np.int64)

    def csc_parts(self, layer: str | None = None) -> tuple[np.ndarray, Any, Any]:
        """Return the gene-major matrix's parts without reading them.

        Args:
            layer: ``None``, or the name of the matrix the store holds.

        Returns:
            ``indptr`` as ``int64``, and the ``indices`` and ``data`` arrays.
        """
        self._check_layer(layer)
        return self._indptr, self.root["X/indices"], self.root["X/data"]

    def _check_layer(self, layer: str | None) -> None:
        stored = self.manifest["matrix"]
        if layer is not None and layer != stored:
            raise KeyError(
                f"{self.path}: no layer {layer!r}; the store holds {stored!r}. "
                f"Run `tessellum prepare --layer {layer}` on the source."
            )

    def expression(self, gene: str, layer: str | None = None) -> np.ndarray:
        """Return one gene's values for every cell, in one contiguous read.

        Args:
            gene: Gene name.
            layer: ``None``, or the name of the matrix the store holds.

        Returns:
            ``float32`` array of length ``n_obs``.

        Raises:
            KeyError: If the gene is unknown, or the layer is not the one stored.
        """
        self._check_layer(layer)
        column = self._gene_index.get(gene)
        if column is None:
            raise KeyError(f"{self.path}: no gene {gene!r}")
        start, end = int(self._indptr[column]), int(self._indptr[column + 1])
        out = np.zeros(self.n_obs, np.float32)
        out[self.root["X/indices"][start:end]] = self.root["X/data"][start:end]
        return out


def _read_strings(values: Any) -> np.ndarray:
    """Zarr returns variable-width strings; convert them to NumPy ``str``."""
    return np.asarray(values, dtype=object).astype(str)


def _find(
    entries: list[dict[str, Any]], name: str, path: Path, what: str
) -> dict[str, Any]:
    for entry in entries:
        if entry["name"] == name:
            return entry
    raise KeyError(f"{path}: no {what} {name!r}")

"""The datasets of a folder: which there are, and opening them.

The folder is only read. A dataset that is not a prepared store is prepared
into the workspace first. Every path a client gives is relative to the folder
and must stay inside it.
"""

from __future__ import annotations

import json
import os
import stat
from collections.abc import Iterator
from pathlib import Path, PurePosixPath
from typing import Literal

from pydantic import BaseModel

from tessellum.data.anndata_reader import AnnDataReader, is_anndata_zarr
from tessellum.data.checksum import fast_checksum
from tessellum.data.dataset import open_dataset
from tessellum.data.spatial_reader import is_spatialdata
from tessellum.data.store import (
    MANIFEST,
    SCHEMA_VERSION,
    default_output,
    is_prepared_store,
    write_store,
)
from tessellum.jobs import JobContext

DEPTH = 3
"""Folders below the data folder that are searched, counting the file's own."""

Kind = Literal["AnnData", "SpatialData", "prepared"]


class DatasetEntry(BaseModel):
    """A dataset in the folder.

    ``path`` is relative to the folder. ``size`` is in bytes, for files only.
    ``prepared`` says whether it opens at once: it is a prepared store, or the
    workspace holds one made from it.
    """

    path: str
    kind: Kind
    size: int | None
    prepared: bool


def find_datasets(folder: Path, workspace: Path) -> list[DatasetEntry]:
    """List the datasets in a folder, to a depth of ``DEPTH``.

    Links that lead out of the folder are left out, and so are hidden names
    and what cannot be read.

    Args:
        folder: The data folder.
        workspace: Where prepared stores are kept.

    Returns:
        The datasets, by path.
    """
    root = folder.resolve()
    entries = []
    for path, kind in _walk(root, root, 1):
        relative = path.relative_to(root).as_posix()
        ready = kind == "prepared" or _store_of(workspace, path, relative).is_dir()
        size = path.stat().st_size if path.is_file() else None
        entries.append(
            DatasetEntry(path=relative, kind=kind, size=size, prepared=ready)
        )
    return sorted(entries, key=lambda entry: entry.path.lower())


def resolve_inside(folder: Path, relative: str) -> Path:
    """Return the path of a dataset, refusing any outside the folder.

    Args:
        folder: The data folder.
        relative: A path relative to it, as ``find_datasets`` gives.

    Returns:
        The path below the folder. Links are followed only for the check.

    Raises:
        ValueError: If the path is absolute, has ``..``, or leaves the folder
            through a link.
        FileNotFoundError: If there is nothing there.
    """
    parts = PurePosixPath(relative.replace("\\", "/"))
    absolute = parts.is_absolute() or Path(relative).drive  # a drive, on Windows
    if absolute or ".." in parts.parts or not parts.parts:
        raise ValueError(f"{relative!r}: give a path inside the data folder")
    root = folder.resolve()
    path = root.joinpath(*parts.parts)
    if root not in path.resolve().parents:
        raise ValueError(f"{relative!r} is not inside the data folder")
    if not path.exists():
        raise FileNotFoundError(f"{relative}: no such dataset in the data folder")
    return path


def ready_store(folder: Path, workspace: Path, relative: str) -> Path | None:
    """Return the store to open for a dataset, when there is an up-to-date one.

    Args:
        folder: The data folder.
        workspace: Where prepared stores are kept.
        relative: The dataset's path.

    Returns:
        The dataset itself if it is a prepared store, or the workspace's copy.
        ``None`` if it has to be prepared, also when it has changed since.
    """
    source = resolve_inside(folder, relative)
    if is_prepared_store(source):
        return source
    store = _store_of(workspace, source, relative)
    if not is_prepared_store(store):
        return None
    manifest = json.loads((store / MANIFEST).read_text("utf-8"))
    current = manifest.get("schema_version") == SCHEMA_VERSION and manifest.get(
        "source_checksum"
    ) == fast_checksum(source)
    return store if current else None


def prepare_into(
    context: JobContext,
    folder: Path,
    workspace: Path,
    relative: str,
    memory_budget_bytes: int,
) -> None:
    """Prepare a dataset into the workspace; a job.

    Args:
        context: The job's progress and cancel flag.
        folder: The data folder.
        workspace: Where prepared stores are kept.
        relative: The dataset's path.
        memory_budget_bytes: Memory to plan for.

    Raises:
        ValueError: If the dataset is a prepared store already.
    """
    source = resolve_inside(folder, relative)

    def progress(fraction: float) -> None:
        context.check()
        context.report(fraction, "Preparing")

    progress(0.0)
    dataset = open_dataset(source)
    try:
        if not isinstance(dataset, AnnDataReader):
            raise ValueError(f"{relative} is already a prepared store")
        write_store(
            dataset,
            _store_of(workspace, source, relative),
            force=True,
            memory_budget_bytes=memory_budget_bytes,
            progress=progress,
        )
    finally:
        dataset.close()


def _store_of(workspace: Path, source: Path, relative: str) -> Path:
    # A folder per dataset, so x.h5ad and x.zarr do not share a store.
    return workspace / "prepared" / relative / default_output(source).name


def _walk(root: Path, folder: Path, depth: int) -> Iterator[tuple[Path, Kind]]:
    try:
        names = sorted(os.listdir(folder))
    except OSError:
        return
    for name in names:
        path = folder / name
        if name.startswith("."):
            continue
        try:
            inside = root in path.resolve().parents
            mode = path.stat().st_mode if inside else 0
            kind = _kind(path, mode)
        except (OSError, RuntimeError):  # a broken or circular link
            continue
        if kind is not None:
            yield path, kind
        elif stat.S_ISDIR(mode) and path.suffix != ".zarr" and depth < DEPTH:
            yield from _walk(root, path, depth + 1)


def _kind(path: Path, mode: int) -> Kind | None:
    if stat.S_ISREG(mode):
        return "AnnData" if path.suffix == ".h5ad" else None
    if not stat.S_ISDIR(mode) or path.suffix != ".zarr":
        return None
    if is_prepared_store(path):
        return "prepared"
    if is_spatialdata(path):
        return "SpatialData"
    return "AnnData" if is_anndata_zarr(path) else None

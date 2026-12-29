"""Analysis runs: one analysis of one dataset, in a store of its own.

A run is ``<workspace>/<dataset name>/<run name>.analysis.zarr``. The source is
never written. Each step has a folder under ``steps/`` that appears complete,
with its record, or not at all: it is written under a temporary name and then
renamed. A step is stale when an input has been re-run since, which is seen by
comparing the hashes in its record with the inputs' records.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import logging
import re
import shutil
import uuid
from collections.abc import Iterable, Mapping
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from typing import Any, Literal

import numpy as np
import zarr
from filelock import FileLock, Timeout
from pydantic import BaseModel

from tessellum import __version__
from tessellum.data.anndata_reader import categorical_info, to_column
from tessellum.data.dataset import Column, ColumnInfo, Dataset
from tessellum.session import data_dir
from tessellum.workflow import transforms as tf
from tessellum.workflow.step import Flag

logger = logging.getLogger(__name__)

SCHEMA_VERSION = 1
SUFFIX = ".analysis.zarr"
TRANSFORM = "transform:"
"""Starts the name of an input that is a transform and not a step."""
PACKAGES = (
    "numpy",
    "scipy",
    "scanpy",
    "anndata",
    "numba",
    "pynndescent",
    "umap-learn",
    "igraph",
    "pydeseq2",
)
"""Packages whose versions every record holds, beside this one's."""

StepStatus = Literal["not run", "done", "stale"]


class RunInfo(BaseModel):
    """The contents of ``run.json``."""

    schema_version: int
    dataset_path: str
    dataset_table: str | None
    dataset_checksum: str
    n_obs: int
    n_vars: int
    created: dt.datetime
    app_version: str


class StepRecord(BaseModel):
    """How a step's outputs were made.

    Attributes:
        step: The step's name.
        method: The method chosen, or the step's name when it has only one.
        parameters: Every parameter, defaults included.
        seed: The seed given to the step.
        memory_budget_bytes: Memory it planned for, which sets the size of the
            chunks. None in records made before this was kept.
        versions: Version by package; None for one that is not installed.
        started: Start time, UTC.
        finished: End time, UTC.
        inputs: Hash of the record of each step this one read.
        flags: What the diagnostic advised.
    """

    step: str
    method: str
    parameters: dict[str, Any]
    seed: int
    memory_budget_bytes: int | None = None
    versions: dict[str, str | None]
    started: dt.datetime
    finished: dt.datetime
    inputs: dict[str, str]
    flags: list[Flag]


class StepReview(BaseModel):
    """That someone looked at a step's flags. It is kept apart from the record.

    Attributes:
        reviewed: When, UTC.
        record: Hash of the record it is about. It counts for no other one.
    """

    reviewed: dt.datetime
    record: str


class RunBusyError(RuntimeError):
    """Another step is running in this run."""


class StepWriter:
    """Writes one step's outputs into its temporary folder."""

    def __init__(self, path: Path, n_obs: int, n_vars: int):
        """Create the folder.

        Args:
            path: The temporary folder; must not exist.
            n_obs: Cells in the dataset.
            n_vars: Genes in the dataset.
        """
        self._root: Any = zarr.create_group(path)
        self._written: set[tuple[str, str]] = set()
        self._length = {"obs": n_obs, "var": n_vars, "obsm": n_obs}

    def obs(self, name: str, values: Any) -> None:
        """Write one value per cell: numbers, booleans or a categorical.

        Args:
            name: Column name.
            values: One value per cell, in the dataset's order.
        """
        self._column("obs", name, values)

    def var(self, name: str, values: Any) -> None:
        """Write one value per gene: numbers, booleans or a categorical.

        Args:
            name: Column name.
            values: One value per gene, in the dataset's order.
        """
        self._column("var", name, values)

    def obsm(self, name: str, values: np.ndarray) -> None:
        """Write coordinates.

        Args:
            name: Embedding name.
            values: A row per cell and at least 2 columns.

        Raises:
            ValueError: If the shape is wrong.
        """
        if values.ndim != 2 or values.shape[1] < 2:
            raise ValueError(f"obsm {name!r} needs at least 2 columns")
        self._array("obsm", name, np.asarray(values, np.float32))

    def uns(self, name: str, values: np.ndarray) -> None:
        """Write any other array, such as loadings or a result table's column.

        Args:
            name: Array name.
            values: The array, numeric.
        """
        self._array("uns", name, np.asarray(values))

    def data(self, name: str, value: Any) -> None:
        """Write diagnostic data that is not an array.

        Args:
            name: Its name.
            value: Anything JSON can hold.
        """
        self._root.require_group("uns").attrs[name] = value

    def _column(self, kind: str, name: str, values: Any) -> None:
        column = to_column(name, values)
        array = column.codes if column.is_categorical else column.values
        assert array is not None
        stored = self._array(kind, name, array)
        if column.is_categorical:
            stored.attrs["categories"] = column.categories

    def _array(self, kind: str, name: str, values: np.ndarray) -> Any:
        expected = self._length.get(kind)
        if expected is not None and len(values) != expected:
            raise ValueError(
                f"{kind} {name!r} has {len(values):,} rows; expected {expected:,}"
            )
        if (kind, name) in self._written:
            raise ValueError(f"there are two {kind} outputs named {name!r}")
        self._written.add((kind, name))
        # A table's column can have any name; a file cannot.
        key = name if _is_name(name) else f"named-{uuid.uuid4().hex}"
        array = self._root.create_array(f"{kind}/{key}", data=values)
        array.attrs["name"] = name
        return array


class AnalysisRun:
    """One run: its information, and its steps' records and outputs."""

    def __init__(self, path: Path, *, pending: Mapping[str, Path] | None = None):
        """Read a run's information. Use ``open_run`` to open one.

        Args:
            path: The run's folder.
            pending: Folders to read in place of steps being written.

        Raises:
            FileNotFoundError: If there is no run there.
            ValueError: If another version of the app wrote it.
        """
        file = path / "run.json"
        if not file.is_file():
            raise FileNotFoundError(f"{path}: no analysis run there")
        raw = json.loads(file.read_text("utf-8"))
        if raw.get("schema_version") != SCHEMA_VERSION:
            raise ValueError(
                f"{path}: run format {raw.get('schema_version')}; this version of "
                f"tessellum reads format {SCHEMA_VERSION}"
            )
        self.path = path
        self.info = RunInfo.model_validate(raw)
        self._pending = dict(pending or {})

    @property
    def name(self) -> str:
        """The run's name."""
        return self.path.name.removesuffix(SUFFIX)

    def with_pending(self, step: str, path: Path) -> AnalysisRun:
        """Return a view that reads one step from the folder it is written in.

        Args:
            step: The step.
            path: Its temporary folder.

        Returns:
            The view.
        """
        return AnalysisRun(self.path, pending={**self._pending, step: path})

    def lock(self) -> FileLock:
        """Return the lock that one running step holds.

        The operating system releases it when the process ends, however it
        ends.
        """
        return FileLock(self.path / "run.lock")

    def check_dataset(self, dataset: Dataset) -> None:
        """Refuse a dataset that is not the one the run analysed.

        Args:
            dataset: The open dataset.

        Raises:
            ValueError: If the checksums or the SpatialData tables differ.
        """
        table = table_of(dataset)
        if table != self.info.dataset_table:
            raise ValueError(
                f"run {self.name!r} is for table {self.info.dataset_table!r}, "
                f"not {table!r}"
            )
        found = dataset.checksum()
        if found != self.info.dataset_checksum:
            raise ValueError(
                f"run {self.name!r} is for another dataset, or the dataset has "
                f"changed: the run has checksum {self.info.dataset_checksum}, "
                f"{dataset.path} has {found}"
            )

    # Records and status -------------------------------------------------------

    def steps(self) -> list[str]:
        """Return the steps with outputs, in the order they finished."""
        folder = self.path / "steps"
        found = [p.name for p in folder.iterdir() if (p / "record.json").is_file()]
        records = {name: self.record(name) for name in found if _is_name(name)}
        return sorted(records, key=lambda name: records[name].finished)

    def record(self, step: str) -> StepRecord:
        """Return a step's record.

        Args:
            step: The step.

        Returns:
            The record.

        Raises:
            KeyError: If the step has not been run.
        """
        return StepRecord.model_validate_json(self._record_bytes(step))

    def status(self, step: str) -> StepStatus:
        """Say whether a step has outputs, and whether they are up to date.

        Args:
            step: The step.

        Returns:
            ``stale`` when any step it read, directly or not, was re-run since,
            or a transform it used was changed.
        """
        if step.startswith(TRANSFORM):
            saved = self._transform_file(step.removeprefix(TRANSFORM)).is_file()
            return "done" if saved else "not run"
        try:
            inputs = self.record(step).inputs
        except KeyError:
            return "not run"
        current = all(
            self.status(name) == "done" and self.record_hash(name) == recorded
            for name, recorded in inputs.items()
        )
        return "done" if current else "stale"

    def changed_inputs(self, step: str) -> list[str]:
        """Say why a step is stale.

        Args:
            step: A step that has been run.

        Returns:
            What it read, directly or not, that was made again or is gone since:
            steps, and transforms with ``transform:`` before their name.

        Raises:
            KeyError: If the step has not been run.
        """
        changed: dict[str, None] = {}  # in order, each once
        for name, recorded in self.record(step).inputs.items():
            status = self.status(name)
            if status == "not run" or self.record_hash(name) != recorded:
                changed[name] = None
            elif status == "stale":
                changed |= dict.fromkeys(self.changed_inputs(name))
        return list(changed)

    def record_hash(self, step: str) -> str:
        """Return the SHA-256 of a step's record.

        Args:
            step: The step.

        Returns:
            Hexadecimal digest. It differs each time the step is run.
        """
        return hashlib.sha256(self._record_bytes(step)).hexdigest()

    def input_hashes(self, steps: Iterable[str]) -> dict[str, str]:
        """Return the record hashes of the steps another one reads.

        Args:
            steps: The steps.

        Returns:
            Hash by step.

        Raises:
            ValueError: If one has not been run, or is stale.
        """
        for step in steps:
            status = self.status(step)
            if status != "done":
                problem = (
                    "has not been run" if status == "not run" else "is out of date"
                )
                raise ValueError(f"step {step!r} {problem}; run it first")
        return {step: self.record_hash(step) for step in steps}

    # Reviews ------------------------------------------------------------------

    def review(self, step: str) -> StepReview | None:
        """Return the review of a step's present results.

        Args:
            step: The step.

        Returns:
            The review; None without one, or when the step was run again since.

        Raises:
            KeyError: If the step has not been run.
        """
        current = self.record_hash(step)
        file = self._review_file(step)
        if not file.is_file():
            return None
        found = StepReview.model_validate_json(file.read_text("utf-8"))
        return found if found.record == current else None

    def save_review(self, step: str) -> StepReview:
        """Note that a step's flags were looked at. The record is not touched.

        Args:
            step: The step.

        Returns:
            The review.

        Raises:
            KeyError: If the step has not been run.
        """
        review = StepReview(
            reviewed=dt.datetime.now(dt.UTC), record=self.record_hash(step)
        )
        file = self._review_file(step)
        file.parent.mkdir(exist_ok=True)
        _replace_text(file, review.model_dump_json(indent=2) + "\n")
        return review

    def delete_review(self, step: str) -> None:
        """Take a review back. Without one, nothing happens.

        Args:
            step: The step.

        Raises:
            KeyError: If the step has not been run.
        """
        self.record_hash(step)
        self._review_file(step).unlink(missing_ok=True)

    def unreviewed_inputs(self, step: str, depends_on: Iterable[str]) -> list[str]:
        """Return the steps a step reads whose flags nobody has reviewed.

        Args:
            step: The step.
            depends_on: Steps it always reads. Those that it read through a
                chosen column are in its record, once it has been run.

        Returns:
            Names of steps.
        """
        read = dict.fromkeys(depends_on)
        if self.status(step) != "not run":
            read |= dict.fromkeys(self.record(step).inputs)
        return [
            name
            for name in read
            if not name.startswith(TRANSFORM)
            and self.status(name) != "not run"
            and self.record(name).flags
            and self.review(name) is None
        ]

    def _review_file(self, step: str) -> Path:
        return self.path / "reviews" / f"{step}.json"

    # Outputs ------------------------------------------------------------------

    def columns(
        self, step: str, kind: Literal["obs", "var"] = "obs"
    ) -> list[ColumnInfo]:
        """Describe the per-cell or per-gene columns a step wrote.

        Args:
            step: The step.
            kind: ``obs`` for cells, ``var`` for genes.

        Returns:
            Name and kind of each column.
        """
        infos = []
        for name, array in self._arrays(step, kind).items():
            categories = array.attrs.get("categories")
            if categories is None:
                infos.append(ColumnInfo(name, "continuous"))
            else:
                infos.append(categorical_info(name, len(categories)))
        return infos

    def column(
        self, step: str, name: str, kind: Literal["obs", "var"] = "obs"
    ) -> Column:
        """Return one column a step wrote.

        Args:
            step: The step.
            name: Column name.
            kind: ``obs`` for cells, ``var`` for genes.

        Returns:
            Its values, or codes and categories.
        """
        array = self._output(step, kind, name)
        categories = array.attrs.get("categories")
        if categories is None:
            return Column(name, values=array[:])
        return Column(name, codes=array[:], categories=list(categories))

    def mask(
        self, step: str, name: str, kind: Literal["obs", "var"] = "obs"
    ) -> np.ndarray:
        """Return a column of booleans a step wrote.

        Args:
            step: The step.
            name: Column name.
            kind: ``obs`` for cells, ``var`` for genes.

        Returns:
            A boolean per cell or gene.

        Raises:
            ValueError: If the column holds something else.
        """
        column = self.column(step, name, kind)
        if column.codes is None or column.categories != ["False", "True"]:
            raise ValueError(f"{step}: {name!r} does not hold booleans")
        found: np.ndarray = column.codes == 1
        return found

    def embeddings(self, step: str) -> list[str]:
        """Return the names of the coordinates a step wrote.

        Args:
            step: The step.

        Returns:
            Embedding names.
        """
        return list(self._arrays(step, "obsm"))

    def embedding(self, step: str, name: str) -> np.ndarray:
        """Return coordinates a step wrote, every dimension.

        Args:
            step: The step.
            name: Embedding name.

        Returns:
            ``float32``, a row per cell.
        """
        return np.asarray(self._output(step, "obsm", name)[:])

    def array(self, step: str, name: str) -> np.ndarray:
        """Return any other array a step wrote.

        Args:
            step: The step.
            name: Array name.

        Returns:
            The array.
        """
        return np.asarray(self._output(step, "uns", name)[...])

    def data(self, step: str, name: str) -> Any:
        """Return diagnostic data a step wrote.

        Args:
            step: The step.
            name: Its name.

        Returns:
            What ``StepWriter.data`` was given.
        """
        root: Any = zarr.open_group(self._folder(step), mode="r")
        return root["uns"].attrs[name]

    # Writing ------------------------------------------------------------------

    def temporary(self, step: str) -> Path:
        """Return a new temporary folder name for a step.

        Args:
            step: The step.

        Returns:
            A path that does not exist.
        """
        check_name(step)
        return self.path / "steps" / f"{step}.tmp-{uuid.uuid4().hex[:8]}"

    def commit(self, step: str, written: Path) -> None:
        """Put a finished step in place, replacing earlier outputs.

        Args:
            step: The step.
            written: Its temporary folder, with its record.
        """
        final = self.path / "steps" / step
        old = final.with_name(f"{step}.old-{uuid.uuid4().hex[:8]}")
        if final.exists():
            final.rename(old)
        written.rename(final)
        shutil.rmtree(old, ignore_errors=True)

    def save_table(self, name: str, text: str) -> Path:
        """Keep a copy of an uploaded table with the run.

        Args:
            name: File name, ending in ``.csv`` or ``.tsv``.
            text: The file's contents.

        Returns:
            Where it is.

        Raises:
            FileExistsError: If the run has another table of that name, which
                a record may refer to.
            ValueError: If the name cannot be used.
        """
        return self._save("tables", "table", (".csv", ".tsv"), name, text)

    def tables(self) -> list[Path]:
        """Return the uploaded tables, by name."""
        return self._saved("tables")

    def table(self, name: str) -> Path:
        """Return where an uploaded table is.

        Args:
            name: Its file name.

        Returns:
            The path.

        Raises:
            KeyError: If the run has no such table.
        """
        path = self.path / "tables" / name
        if path not in self.tables():
            raise KeyError(f"run {self.name!r} has no table {name!r}")
        return path

    def save_regions(self, name: str, text: str) -> Path:
        """Keep a copy of a file of regions with the run.

        Args:
            name: File name, ending in ``.geojson`` or ``.json``.
            text: The file's contents.

        Returns:
            Where it is.

        Raises:
            FileExistsError: If the run has another such file of that name.
            ValueError: If the name cannot be used.
        """
        return self._save("regions", "region file", (".geojson", ".json"), name, text)

    def region_files(self) -> list[Path]:
        """Return the files of regions, by name."""
        return self._saved("regions")

    def region_file(self, name: str) -> Path:
        """Return where a file of regions is.

        Args:
            name: Its file name.

        Returns:
            The path.

        Raises:
            KeyError: If the run has no such file.
        """
        path = self.path / "regions" / name
        if path not in self.region_files():
            raise KeyError(f"run {self.name!r} has no region file {name!r}")
        return path

    def _saved(self, folder: str) -> list[Path]:
        found = (self.path / folder).glob("*")
        return sorted(p for p in found if p.is_file() and _is_name(p.name))

    def _save(
        self, folder: str, kind: str, endings: tuple[str, str], name: str, text: str
    ) -> Path:
        check_name(name)
        if not name.lower().endswith(endings):
            raise ValueError(f"{name!r}: a {kind} must end in {' or '.join(endings)}")
        if "\ufffd" in text:
            raise ValueError(f"{name}: not UTF-8 text; save it as UTF-8")
        path = self.path / folder / name
        data = text.encode()
        if path.exists():
            if path.read_bytes() != data:
                raise FileExistsError(
                    f"run {self.name!r} already has a different {kind} {name!r}; "
                    "rename the new one"
                )
            return path
        path.parent.mkdir(exist_ok=True)
        tmp = path.with_name(f".{name}.tmp-{uuid.uuid4().hex[:8]}")
        tmp.write_bytes(data)
        tmp.rename(path)
        return path

    def transforms(self) -> list[tf.Transform]:
        """Return the saved transforms, by name."""
        files = sorted((self.path / "regions" / "transforms").glob("[!.]*.json"))
        return [tf.Transform.model_validate_json(f.read_text("utf-8")) for f in files]

    def transform(self, name: str) -> tf.Transform:
        """Return a saved transform.

        Args:
            name: Its image's name.

        Returns:
            The transform.

        Raises:
            KeyError: If the run has none of that name.
        """
        for found in self.transforms():
            if found.name == name:
                return found
        raise KeyError(f"run {self.name!r} has no transform for image {name!r}")

    def save_transform(
        self, name: str, sample: str, origin: tf.FromLandmarks | tf.FromMatrix
    ) -> tf.Transform:
        """Save the transform of an image, replacing any earlier one.

        Steps that used an earlier one become stale.

        Args:
            name: The image's name.
            sample: The sample it leads to.
            origin: How it is made.

        Returns:
            The transform.

        Raises:
            RunBusyError: If a step is running, which may be reading it.
            ValueError: If the name cannot be used, or there is no transform
                that fits.
        """
        check_name(name)
        matrix = tf.derive(origin)
        if any(
            (old.name, old.sample, old.origin) == (name, sample, origin)
            for old in self.transforms()
        ):
            return self.transform(name)
        saved = tf.Transform(
            name=name,
            sample=sample,
            source=f"image:{name}",
            target="global",
            matrix=matrix.tolist(),
            origin=origin,
            created=dt.datetime.now(dt.UTC),
        )
        path = self._transform_file(name)
        try:
            with self.lock().acquire(timeout=1):
                path.parent.mkdir(parents=True, exist_ok=True)
                _replace_text(path, saved.model_dump_json(indent=2) + "\n")
        except Timeout as error:
            raise RunBusyError(f"run {self.name!r}: a step is running") from error
        return saved

    def _transform_file(self, name: str) -> Path:
        return self.path / "regions" / "transforms" / f"{name}.json"

    def clear_unfinished(self) -> None:
        """Remove what an interrupted step left. Call it holding the lock."""
        for folder in (self.path / "steps").iterdir():
            step, _, suffix = folder.name.rpartition(".")
            if suffix.startswith("old-") and not folder.with_name(step).exists():
                folder.rename(folder.with_name(step))  # stopped while replacing
            elif suffix.startswith(("old-", "tmp-")):
                shutil.rmtree(folder)

    def _folder(self, step: str) -> Path:
        return self._pending.get(step, self.path / "steps" / step)

    def _record_bytes(self, step: str) -> bytes:
        if step.startswith(TRANSFORM):
            return self._transform_file(step.removeprefix(TRANSFORM)).read_bytes()
        file = self._folder(step) / "record.json"
        if not _is_name(step) or not file.is_file():
            raise KeyError(f"run {self.name!r}: step {step!r} has not been run")
        return file.read_bytes()

    def _arrays(self, step: str, kind: str) -> dict[str, Any]:
        folder = self._folder(step)
        if not folder.is_dir():
            raise KeyError(f"run {self.name!r}: step {step!r} has not been run")
        root: Any = zarr.open_group(folder, mode="r")
        arrays = root[kind].arrays() if kind in root else ()
        return dict(sorted((str(a.attrs["name"]), a) for _, a in arrays))

    def _output(self, step: str, kind: str, name: str) -> Any:
        arrays = self._arrays(step, kind)
        if name not in arrays:
            raise KeyError(f"run {self.name!r}: step {step!r} has no {kind} {name!r}")
        return arrays[name]


def _replace_text(path: Path, text: str) -> None:
    """Write a file so that it is never seen half written."""
    tmp = path.with_name(f".{path.stem}.tmp-{uuid.uuid4().hex[:8]}")
    tmp.write_text(text, "utf-8")
    tmp.replace(path)


def create_run(
    dataset: Dataset, name: str, *, workspace: Path | None = None
) -> AnalysisRun:
    """Create an empty run.

    Args:
        dataset: The dataset to analyse.
        name: Run name: letters, digits, ``.``, ``-`` and ``_``.
        workspace: Folder for runs; the user data directory when None.

    Returns:
        The run.

    Raises:
        FileExistsError: If the dataset has a run of that name.
        ValueError: If the name cannot be used, or the workspace is inside
            the dataset.
    """
    path = run_path(dataset, name, workspace)
    source = dataset.path.resolve()
    if source == path.resolve() or source in path.resolve().parents:
        raise ValueError(f"{path}: a run must not be inside the dataset {source}")
    if path.exists():
        raise FileExistsError(f"{path}: there is already an analysis of that name")
    info = RunInfo(
        schema_version=SCHEMA_VERSION,
        dataset_path=str(source),
        dataset_table=table_of(dataset),
        dataset_checksum=dataset.checksum(),
        n_obs=dataset.n_obs,
        n_vars=dataset.n_vars,
        created=dt.datetime.now(dt.UTC),
        app_version=__version__,
    )
    tmp = path.with_name(f".{path.name}.tmp-{uuid.uuid4().hex[:8]}")
    try:
        root: Any = zarr.create_group(tmp)
        root.create_group("steps")
        (tmp / "run.json").write_text(info.model_dump_json(indent=2) + "\n", "utf-8")
        tmp.rename(path)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return AnalysisRun(path)


def open_run(path: Path) -> AnalysisRun:
    """Open a run, tidying up if a step was interrupted.

    Args:
        path: The run's folder.

    Returns:
        The run.
    """
    run = AnalysisRun(path)
    try:
        with run.lock().acquire(timeout=0):
            run.clear_unfinished()
    except Timeout:
        pass  # a step is running, and owns what is there
    return run


def list_runs(dataset: Dataset, *, workspace: Path | None = None) -> list[Path]:
    """Return the runs of a dataset, oldest first.

    Args:
        dataset: The dataset.
        workspace: Folder for runs; the user data directory when None.

    Returns:
        Their folders. Runs of another dataset of the same name are left out,
        and so, with a warning in the log, are runs that cannot be read.
    """
    checksum = dataset.checksum()
    found = []
    for path in runs_folder(dataset, workspace).glob(f"*{SUFFIX}"):
        if path.name.startswith("."):
            continue
        try:
            run = AnalysisRun(path)
        except (OSError, ValueError) as error:
            logger.warning("left out of the list of runs: %s", error)
            continue
        if run.info.dataset_checksum == checksum:
            found.append(run)
    return [run.path for run in sorted(found, key=lambda run: run.info.created)]


def run_path(dataset: Dataset, name: str, workspace: Path | None = None) -> Path:
    """Return the folder of a run.

    Args:
        dataset: The dataset.
        name: The run's name.
        workspace: Folder for runs; the user data directory when None.

    Returns:
        The folder, which may not exist.
    """
    check_name(name)
    return runs_folder(dataset, workspace) / f"{name}{SUFFIX}"


def runs_folder(dataset: Dataset, workspace: Path | None = None) -> Path:
    """Return the folder that holds a dataset's runs.

    Args:
        dataset: The dataset.
        workspace: Folder for runs; the user data directory when None.

    Returns:
        The folder, which may not exist.
    """
    name = dataset.path.name
    for suffix in (".h5ad", ".zarr", ".tessellum"):
        name = name.removesuffix(suffix)
    return (workspace or data_dir() / "runs") / name


def table_of(dataset: Dataset) -> str | None:
    """Return the table a SpatialData store was opened with.

    Args:
        dataset: The dataset.

    Returns:
        Its name; None for other kinds of dataset.
    """
    table: str | None = getattr(dataset, "table", None)
    return table


def package_versions() -> dict[str, str | None]:
    """Return the versions a record holds.

    Returns:
        Version by package; None for one that is not installed.
    """
    versions: dict[str, str | None] = {"tessellum": __version__}
    for package in PACKAGES:
        try:
            versions[package] = version(package)
        except PackageNotFoundError:
            versions[package] = None
    return versions


def _is_name(name: str) -> bool:
    return re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.\-]{0,99}", name) is not None and (
        re.search(r"\.(tmp|old)-", name) is None and not name.endswith(".")
    )


def check_name(name: str) -> None:
    """Refuse a name that cannot safely name a file on every system.

    Args:
        name: Name of a run, step or output.

    Raises:
        ValueError: If it has other characters, or is too long.
    """
    if not _is_name(name):
        raise ValueError(
            f"{name!r} cannot be used as a name: use up to 100 letters, digits, "
            "'.', '-' and '_', starting with a letter, digit or '_'"
        )

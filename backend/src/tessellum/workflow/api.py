"""The workflow from Python: what the interface does, without the interface.

    from tessellum.workflow import api

    run = api.create_run("pbmc.tessellum.zarr", "first")
    table = api.add_table(run, "samples.csv")
    api.sample_metadata(run, samples=api.SampleTable(
        file=table, key="sample", dataset_key="sample"))

Steps run in the current process. Interrupt one (Ctrl+C) to cancel it; it
leaves nothing behind.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any, Literal

import numpy as np

from tessellum.data.dataset import open_dataset
from tessellum.session import CellSet, encode_mask
from tessellum.workflow import execute, registry, run_images
from tessellum.workflow import run as runs
from tessellum.workflow.geojson import parse_features
from tessellum.workflow.landmark_files import read_file
from tessellum.workflow.rerun import check_files, version_differences
from tessellum.workflow.run import AnalysisRun, StepRecord
from tessellum.workflow.step import MEMORY_BUDGET, StepParams
from tessellum.workflow.steps.clustering import ClusteringParams
from tessellum.workflow.steps.de import DeParams, HistogramChecks, de_table
from tessellum.workflow.steps.features import FeaturesParams
from tessellum.workflow.steps.labels import (
    GroupLabels,
    LabelledCells,
    LabelsManualParams,
)
from tessellum.workflow.steps.markers import MarkersParams, marker_table
from tessellum.workflow.steps.neighbours import NeighboursParams
from tessellum.workflow.steps.normalise import NormaliseParams
from tessellum.workflow.steps.pca import PcaParams
from tessellum.workflow.steps.qc import Bounds, GeneList, QcParams
from tessellum.workflow.steps.regions import (
    DrawnRegion,
    RegionFile,
    RegionsParams,
    RegionTable,
)
from tessellum.workflow.steps.sample_metadata import (
    CellTable,
    SampleMetadataParams,
    SampleTable,
)
from tessellum.workflow.steps.umap import UmapParams
from tessellum.workflow.tables import check_table
from tessellum.workflow.transforms import (
    Fit,
    FromLandmarks,
    FromMatrix,
    Landmark,
    Model,
    Transform,
    fit,
    read_matrix,
)

__all__ = [
    "Bounds",
    "CellSet",
    "CellTable",
    "ClusteringParams",
    "DeParams",
    "DrawnRegion",
    "FeaturesParams",
    "FromLandmarks",
    "FromMatrix",
    "GeneList",
    "GroupLabels",
    "HistogramChecks",
    "LabelledCells",
    "LabelsManualParams",
    "Landmark",
    "MarkersParams",
    "NeighboursParams",
    "NormaliseParams",
    "PcaParams",
    "QcParams",
    "RegionFile",
    "RegionTable",
    "RegionsParams",
    "SampleTable",
    "UmapParams",
    "add_image",
    "add_regions",
    "add_table",
    "cell_set",
    "check_files",
    "clustering",
    "create_run",
    "de",
    "de_table",
    "features",
    "fit_landmarks",
    "labels_manual",
    "marker_table",
    "markers",
    "matrix_file",
    "neighbours",
    "normalise",
    "open_run",
    "pca",
    "place_image",
    "qc",
    "read_landmarks",
    "regions",
    "run_step",
    "sample_metadata",
    "umap",
    "version_differences",
]


def create_run(
    dataset: str | Path,
    name: str,
    *,
    workspace: str | Path | None = None,
    table: str | None = None,
    checksum: str | None = None,
) -> AnalysisRun:
    """Create an empty run of a dataset.

    Args:
        dataset: Path of the dataset, which is only read.
        name: Run name: letters, digits, ``.``, ``-`` and ``_``.
        workspace: Folder for runs; the user data directory when None.
        table: For SpatialData stores with several tables, the one to use.
        checksum: What the dataset's checksum must be; not compared when None.

    Returns:
        The run.

    Raises:
        FileExistsError: If the dataset has a run of that name.
        ValueError: If the dataset has another checksum.
    """
    source = open_dataset(dataset, table=table)
    try:
        if checksum is not None and source.checksum() != checksum:
            raise ValueError(f"{dataset}: not the dataset of the original run")
        folder = None if workspace is None else Path(workspace)
        return runs.create_run(source, name, workspace=folder)
    finally:
        source.close()


def open_run(path: str | Path) -> AnalysisRun:
    """Open a run made here or in the interface.

    Args:
        path: The run's ``.analysis.zarr`` folder.

    Returns:
        The run.
    """
    return runs.open_run(Path(path))


def run_step(
    run: AnalysisRun,
    step: str,
    params: dict[str, Any] | StepParams | None = None,
    *,
    seed: int = 0,
    memory_budget_bytes: int = MEMORY_BUDGET,
    progress: Callable[[float, str], None] = lambda fraction, message: None,
) -> StepRecord:
    """Run one step and wait for it.

    Args:
        run: The run.
        step: The step's name.
        params: Parameters that differ from their defaults, or all of them as
            the step's own class.
        seed: Seed for anything random; it is recorded.
        memory_budget_bytes: Memory to plan for.
        progress: Receives the fraction done and a message.

    Returns:
        The step's record.

    Raises:
        KeyError: If there is no such step.
        ValueError: If a parameter is not valid, an earlier step is missing
            or stale, or the dataset has changed.
    """
    chosen = registry.get_step(step)
    given = params.model_dump() if isinstance(params, StepParams) else params
    checked = chosen.params.model_validate(given or {})
    dataset = open_dataset(run.info.dataset_path, table=run.info.dataset_table)
    try:
        return execute.execute_step(
            run,
            dataset,
            chosen,
            checked,
            seed=seed,
            memory_budget_bytes=memory_budget_bytes,
            progress=progress,
        )
    finally:
        dataset.close()


def add_table(run: AnalysisRun, path: str | Path) -> str:
    """Copy a table into a run, so that the run stays complete.

    Args:
        run: The run.
        path: A ``.csv`` or ``.tsv`` file, UTF-8.

    Returns:
        The name steps refer to it by.

    Raises:
        FileExistsError: If the run has a different table of that name.
        ValueError: If it cannot be read as a table.
    """
    path = Path(path)
    text = path.read_bytes().decode("utf-8", errors="replace")
    check_table(text, path.name)
    return run.save_table(path.name, text).name


def add_regions(run: AnalysisRun, path: str | Path) -> str:
    """Copy a file of regions into a run, so that the run stays complete.

    Args:
        run: The run.
        path: A GeoJSON FeatureCollection, UTF-8.

    Returns:
        The name the regions step refers to it by.

    Raises:
        FileExistsError: If the run has a different file of that name.
        ValueError: If it is not a FeatureCollection.
    """
    path = Path(path)
    text = path.read_bytes().decode("utf-8", errors="replace")
    parse_features(text, path.name)
    return run.save_regions(path.name, text).name


def add_image(
    run: AnalysisRun,
    path: str | Path,
    name: str,
    *,
    progress: Callable[[float, str], None] = lambda fraction, message: None,
) -> None:
    """Copy a TIFF or OME-TIFF into a run, to place it over a sample.

    An image is not needed to use a transform for regions drawn on it.

    Args:
        run: The run.
        path: The file, which is only read.
        name: What to call it.
        progress: Receives the fraction done and a message.

    Raises:
        FileExistsError: If the run has an image of that name.
        ValueError: If the file cannot be read.
    """
    run_images.add_image(run, Path(path), name, progress)


def matrix_file(
    path: str | Path, *, inverted: bool = False, pixel_size: float | None = None
) -> FromMatrix:
    """Read a transform from a file, such as Xenium Explorer's alignment file.

    Args:
        path: A 3 x 3 or 2 x 3 matrix as ``.csv`` or ``.json``.
        inverted: Whether it leads from the sample to the image.
        pixel_size: What one unit of the sample's side of the matrix is in
            the cells' units. For Xenium Explorer, whose matrix leads to
            pixels: 0.2125 if the cells are in micrometres.

    Returns:
        What ``place_image`` takes.

    Raises:
        ValueError: If it is not such a matrix.
    """
    path = Path(path)
    matrix = read_matrix(path.read_text("utf-8"), path.name)
    return FromMatrix(
        file=path.name, matrix=matrix, inverted=inverted, pixel_size=pixel_size
    )


def read_landmarks(
    path: str | Path, *, model: Model = "similarity", mirrored: bool = False
) -> FromLandmarks:
    """Read landmarks from a file that the interface exported.

    Whether they belong to an image and a dataset is not checked here; the
    interface does so when it opens the file.

    Args:
        path: A ``.json`` or ``.csv`` file.
        model: The kind of fit, for a CSV file, which does not say.
        mirrored: Whether the image is a mirror image, for a CSV file.

    Returns:
        What ``place_image`` takes.

    Raises:
        ValueError: If it is not such a file.
    """
    path = Path(path)
    file = read_file(path.read_text("utf-8"), path.name)
    if isinstance(file, list):
        return FromLandmarks(model=model, mirrored=mirrored, landmarks=file)
    return FromLandmarks(
        model=file.model, mirrored=file.mirrored, landmarks=file.landmarks
    )


def fit_landmarks(landmarks: FromLandmarks) -> Fit:
    """Fit a transform to landmarks, and measure its errors.

    Args:
        landmarks: The pairs and the model.

    Returns:
        The matrix, and the error at each landmark.

    Raises:
        ValueError: If the landmarks do not fix a transform.
    """
    return fit(landmarks)


def place_image(
    run: AnalysisRun, name: str, sample: str, origin: FromLandmarks | FromMatrix
) -> Transform:
    """Save where an image lies on a sample, replacing any earlier transform.

    Regions drawn on the image can then be used, with the coordinate system
    ``image:<name>``.

    Args:
        run: The run.
        name: The image's name.
        sample: The sample.
        origin: Landmarks, or what ``matrix_file`` returns.

    Returns:
        The transform.

    Raises:
        ValueError: If it does not fix a transform.
    """
    return run.save_transform(name, sample, origin)


def regions(run: AnalysisRun, params: RegionsParams) -> StepRecord:
    """Give each cell the region it lies in, and what is known about it.

    Args:
        run: The run.
        params: Region files, drawn regions and a region table.

    Returns:
        The step's record.

    Raises:
        KeyError: If a file does not exist.
        ValueError: If an ID is missing or repeated, or a coordinate system
            has no transform.
    """
    return run_step(run, "regions", params.model_dump())


def sample_metadata(
    run: AnalysisRun,
    *,
    cells: CellTable | None = None,
    samples: SampleTable | None = None,
) -> StepRecord:
    """Give each cell its sample, and what is known about that sample.

    Args:
        run: The run.
        cells: Table that assigns cells to samples.
        samples: Table that describes samples.

    Returns:
        The step's record.

    Raises:
        KeyError: If a table or column does not exist.
        ValueError: If a key is repeated, or none matches.
    """
    params = SampleMetadataParams(cells=cells, samples=samples)
    return run_step(run, "sample_metadata", params.model_dump())


def qc(run: AnalysisRun, params: QcParams | None = None) -> StepRecord:
    """Measure the quality of every cell, and mark those that fail.

    Args:
        run: The run.
        params: Thresholds and options; the defaults when None.

    Returns:
        The step's record.

    Raises:
        KeyError: If a column or table does not exist.
        ValueError: If the matrix does not hold counts.
    """
    return run_step(run, "qc", (params or QcParams()).model_dump())


def normalise(run: AnalysisRun, params: NormaliseParams | None = None) -> StepRecord:
    """Compute a size factor for every passing cell, and residuals if asked.

    Args:
        run: The run, with quality control done.
        params: Method and options; the defaults when None.

    Returns:
        The step's record.

    Raises:
        ValueError: If quality control is missing or out of date.
    """
    return run_step(run, "normalise", (params or NormaliseParams()).model_dump())


def features(run: AnalysisRun, params: FeaturesParams | None = None) -> StepRecord:
    """Select the genes that vary most.

    Args:
        run: The run, with normalisation done.
        params: Method and options; the defaults when None.

    Returns:
        The step's record.

    Raises:
        KeyError: If the batch column does not exist.
        ValueError: If an earlier step is missing or out of date.
    """
    return run_step(run, "features", (params or FeaturesParams()).model_dump())


def pca(run: AnalysisRun, params: PcaParams | None = None) -> StepRecord:
    """Compute the principal components of the selected genes.

    Args:
        run: The run, with feature selection done.
        params: Options; the defaults when None.

    Returns:
        The step's record.

    Raises:
        ValueError: If an earlier step is missing or out of date, or there are
            too few cells or genes.
    """
    return run_step(run, "pca", (params or PcaParams()).model_dump())


def neighbours(
    run: AnalysisRun, params: NeighboursParams | None = None, *, seed: int = 0
) -> StepRecord:
    """Link each cell to those most like it.

    Args:
        run: The run, with principal components computed.
        params: Options; the defaults when None.
        seed: Seed of the approximate search; it is recorded.

    Returns:
        The step's record.

    Raises:
        ValueError: If an earlier step is missing or out of date, or there are
            too few cells or components.
    """
    params = params or NeighboursParams()
    return run_step(run, "neighbours", params.model_dump(), seed=seed)


def umap(
    run: AnalysisRun,
    params: UmapParams | None = None,
    *,
    label: Literal["a", "b"] = "a",
    seed: int = 0,
) -> StepRecord:
    """Place cells in two dimensions with UMAP.

    Args:
        run: The run, with the neighbour graph computed.
        params: Options; the defaults when None.
        label: Which of the two results to write, ``X_umap_a`` or ``X_umap_b``.
        seed: Seed of the layout; it is recorded.

    Returns:
        The step's record.

    Raises:
        ValueError: If an earlier step is missing or out of date.
    """
    params = params or UmapParams()
    return run_step(run, f"umap_{label}", params.model_dump(), seed=seed)


def clustering(
    run: AnalysisRun, params: ClusteringParams | None = None, *, seed: int = 0
) -> StepRecord:
    """Group cells by the neighbour graph, at several resolutions.

    Args:
        run: The run, with the neighbour graph computed.
        params: Options; the defaults when None.
        seed: Seed of the search for clusters; it is recorded.

    Returns:
        The step's record.

    Raises:
        KeyError: If there is no such sample column.
        ValueError: If an earlier step is missing or out of date.
    """
    params = params or ClusteringParams()
    return run_step(run, "clustering", params.model_dump(), seed=seed)


def markers(run: AnalysisRun, params: MarkersParams, *, seed: int = 0) -> StepRecord:
    """Compare every gene between groups of cells. Read them with ``marker_table``.

    Args:
        run: The run, with normalisation done.
        params: The column with the groups, and options.
        seed: Seed for the cells drawn for the AUC; it is recorded.

    Returns:
        The step's record.

    Raises:
        KeyError: If there is no such column.
        ValueError: If the column cannot be used, or an earlier step is missing
            or out of date.
    """
    return run_step(run, "markers", params.model_dump(), seed=seed)


def labels_manual(run: AnalysisRun, params: LabelsManualParams) -> StepRecord:
    """Name the cells of each group. The changes since the last time are kept.

    Args:
        run: The run, with quality control done.
        params: A label for each group, and for any saved selections.

    Returns:
        The step's record.

    Raises:
        KeyError: If there is no such column.
        ValueError: If no label is given, a group does not exist, or an earlier
            step is missing or out of date.
    """
    return run_step(run, "labels_manual", params.model_dump())


def de(run: AnalysisRun, params: DeParams) -> StepRecord:
    """Compare conditions within cell groups, by sample. Read with ``de_table``.

    A group is not tested when a condition has fewer than 2 samples in it.

    Args:
        run: The run, with quality control done.
        params: The columns with groups, samples and conditions, and options.

    Returns:
        The step's record. Its flags say what to look at.

    Raises:
        KeyError: If there is no such column.
        ValueError: If the columns cannot be used, or an earlier step is missing
            or out of date.
    """
    return run_step(run, "de", params.model_dump())


def cell_set(run: AnalysisRun, name: str, cells: np.ndarray) -> CellSet:
    """Name a set of cells, for parameters such as ``QcParams.force_keep``.

    Args:
        run: The run.
        name: The set's name; it is recorded.
        cells: Cell indices in the dataset's order.

    Returns:
        The set.
    """
    return CellSet(name=name, cells=encode_mask(cells, run.info.n_obs))

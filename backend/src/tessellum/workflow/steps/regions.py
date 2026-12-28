"""Give each cell the region it lies in, and the metadata of that region."""

from __future__ import annotations

from typing import Annotated, Any

import numpy as np
import pandas as pd
from pydantic import Field

from tessellum.data.dataset import MAX_CATEGORIES
from tessellum.workflow import geojson as gj
from tessellum.workflow import transforms as tf
from tessellum.workflow.run import TRANSFORM, AnalysisRun
from tessellum.workflow.step import DiagnosticSet, Flag, Step, StepContext, StepParams
from tessellum.workflow.steps.sample_metadata import (
    TABLE,
    TABLE_COLUMN,
    CellKeys,
    SampleTable,
    match_rows,
    read_columns,
    write_columns,
)

NAME = "regions"
COLUMN = "region_id"
AMBIGUOUS = "ambiguous"
"""The value of cells in more than one region."""

GLOBAL = "global"
IMAGE = "image:"
OVERLAPS = 50
"""Overlapping pairs listed in the diagnostic; all are counted."""


class RegionFile(StepParams, frozen=True):
    """A GeoJSON file of regions in one sample."""

    file: str = Field(
        "",
        description="GeoJSON FeatureCollection, such as a QuPath export.",
        json_schema_extra={"widget": "region-file"},
    )
    sample: str | None = Field(
        None,
        description="Sample that the regions are in. Needed if there are several.",
        json_schema_extra={"widget": "sample"},
    )
    id_property: str | None = Field(
        None,
        title="ID property",
        description="What names each region. Without one: the property id, the "
        "feature's own ID, or the property name, whichever comes first. QuPath "
        "keeps the names you give in name.",
        json_schema_extra={"widget": "region-property"},
    )
    coordinate_system: str = Field(
        GLOBAL,
        description="What the coordinates count: global for the units of the "
        "sample's cells, or the pixels of an image.",
        json_schema_extra={"widget": "coordinate-system"},
    )
    prefix: str = Field(
        "",
        title="Put before each ID",
        description="Tells regions apart when several files use the same IDs.",
    )


class DrawnRegion(StepParams, frozen=True):
    """A region drawn in the spatial view."""

    id: str = Field(description="Its ID.")
    sample: str = Field(description="Sample it was drawn in.")
    polygon: list[list[tuple[float, float]]] = Field(
        description="Rings of x and y in the sample's coordinates: the outline, "
        "then any holes."
    )


class RegionTable(StepParams, frozen=True):
    """A table with a row per region, describing it."""

    file: str = Field(
        "", description="Table with one row per region.", json_schema_extra=TABLE
    )
    key: str = Field(
        "",
        title="Region identifiers",
        description="The table's column of region IDs.",
        json_schema_extra=TABLE_COLUMN,
    )
    ignore_case: bool = Field(False, description="Match IDs whatever their capitals.")
    name_columns: list[Annotated[str, Field(json_schema_extra=TABLE_COLUMN)]] = Field(
        [],
        title="Numbers that are names",
        description="Columns whose numbers are names, such as patients 1, 2 and 3. "
        "Columns of text always are.",
    )


class RegionsParams(StepParams, frozen=True):
    """Parameters of the regions step."""

    files: list[RegionFile] = Field(
        [], title="Region files", description="Outlines made in another program."
    )
    drawn: list[DrawnRegion] = Field(
        [],
        title="Drawn regions",
        description="Regions drawn in the spatial view.",
        json_schema_extra={"widget": "drawn-regions"},
    )
    table: RegionTable | None = Field(
        None,
        title="Region table",
        description="Adds columns such as patient, tissue or condition to every "
        "cell, through its region. For a tissue microarray, this is its map.",
    )


def _run(context: StepContext, params: RegionsParams) -> None:
    if not params.files and not params.drawn:
        raise ValueError("add a file of regions, or draw some")
    context.progress(0.05, "Reading regions")
    found, skipped = _shapes(context, params)
    ids = [shape.id for shapes in found.values() for shape in shapes]
    gj.check_unique(ids, "among all files and drawn regions")
    if AMBIGUOUS in ids:
        raise ValueError(f"a region cannot have the ID {AMBIGUOUS!r}")
    if len(ids) >= MAX_CATEGORIES:
        raise ValueError(f"{len(ids):,} regions; at most {MAX_CATEGORIES - 1:,} fit")
    codes = np.full(context.dataset.n_obs, gj.NONE)
    regions: list[dict[str, Any]] = []
    samples, overlaps = [], []
    for i, (sample, shapes) in enumerate(found.items()):
        context.progress(0.1 + 0.7 * i / len(found), f"Assigning cells of {sample}")
        spatial = context.dataset.spatial(sample)
        inside, shared = gj.assign(spatial.coords, shapes)
        codes[spatial.indices] = np.where(inside >= 0, inside + len(regions), inside)
        regions += _describe(sample, shapes, inside)
        overlaps += _overlaps(sample, shapes, shared)
        samples.append(
            {
                "sample": sample,
                "cells": len(inside),
                "unassigned": int((inside == gj.NONE).sum()),
                "ambiguous": int((inside == gj.AMBIGUOUS).sum()),
            }
        )
    names = [*ids, AMBIGUOUS] if (codes == gj.AMBIGUOUS).any() else ids
    shown = np.where(codes == gj.AMBIGUOUS, len(ids), codes).astype(np.int32)
    context.out.obs(COLUMN, pd.Categorical.from_codes(shown, pd.Index(names)))
    joins: list[dict[str, Any]] = []
    if params.table is not None:
        context.progress(0.85, "Joining region metadata")
        _join(context, params.table, ids, codes, joins)
    overlaps.sort(key=lambda pair: -pair["cells"])
    context.out.data("regions", regions)
    context.out.data("samples", samples)
    context.out.data("overlaps", overlaps[:OVERLAPS])
    context.out.data("overlap_count", len(overlaps))
    context.out.data("skipped", skipped)
    context.out.data("joins", joins)
    context.out.data("transforms", _transforms(context))
    context.out.data(
        "outlines",
        {shape.id: gj.multipolygon(shape) for s in found.values() for shape in s},
    )


def _shapes(
    context: StepContext, params: RegionsParams
) -> tuple[dict[str, list[gj.Shape]], dict[str, int]]:
    """Return the regions of each sample, and the features left out by file."""
    found: dict[str, list[gj.Shape]] = {}
    skipped = {}
    for spec in params.files:
        if not spec.file:
            raise ValueError("region files: choose a file")
        sample = _sample(context, spec.sample, spec.file)
        shapes, left_out = gj.read_shapes(
            gj.read_features(context.run.region_file(spec.file)),
            spec.file,
            id_property=spec.id_property,
            to_sample=_to_sample(context, sample, spec.coordinate_system),
        )
        found.setdefault(sample, []).extend(
            gj.Shape(spec.prefix + s.id, s.polygons, s.repaired) for s in shapes
        )
        if left_out > 0:
            skipped[spec.file] = left_out
    for drawn in params.drawn:
        if not drawn.id.strip():
            raise ValueError("drawn regions: give each region an ID")
        sample = _sample(context, drawn.sample, "drawn regions")
        outline = {"type": "Polygon", "coordinates": drawn.polygon}
        shape = gj.make_shape(drawn.id.strip(), outline, "drawn regions", None)
        found.setdefault(sample, []).append(shape)
    return found, skipped


def _sample(context: StepContext, name: str | None, where: str) -> str:
    samples = context.dataset.samples()
    if not samples:
        raise ValueError("this dataset has no spatial coordinates")
    if name is None and len(samples) == 1:
        return samples[0]
    if name is None:
        raise ValueError(f"{where}: choose the sample; there are {gj.listed(samples)}")
    if name not in samples:
        raise ValueError(f"{where}: no sample {name!r}; there are {gj.listed(samples)}")
    return name


def _to_sample(context: StepContext, sample: str, system: str) -> np.ndarray | None:
    """Return the affine from a coordinate system to the sample's."""
    if system == GLOBAL:
        return None
    own = context.dataset.images(sample)
    added = {t.name: t for t in context.run.transforms() if t.sample == sample}
    name = system.removeprefix(IMAGE)
    if name in own and name in added:
        raise ValueError(
            f"{name!r} is both a tissue image of {sample!r} and an image that was "
            "added; add that one under another name"
        )
    if system.startswith(IMAGE) and name in own:
        image = context.dataset.image(sample, name)
        assert image is not None  # it has a name
        return image.to_sample
    if system.startswith(IMAGE) and name in added:
        context.inputs.add(f"{TRANSFORM}{name}")
        return np.array(added[name].matrix)
    known = [GLOBAL, *(f"{IMAGE}{found}" for found in [*own, *added])]
    raise ValueError(
        f"no transform from {system!r} to sample {sample!r}; it has {gj.listed(known)}"
    )


def _transforms(context: StepContext) -> list[dict[str, Any]]:
    """Describe the saved transforms that were used, so that a record is whole."""
    found = []
    for name in sorted(context.inputs):
        saved = context.run.transform(name.removeprefix(TRANSFORM))
        entry: dict[str, Any] = {
            "name": saved.name,
            "sample": saved.sample,
            "matrix": saved.matrix,
            "kind": saved.origin.kind,
            "mirrored": tf.is_mirrored(np.array(saved.matrix)),
        }
        if isinstance(saved.origin, tf.FromLandmarks):
            fitted = tf.fit(saved.origin)
            entry |= {
                "landmarks": len(fitted.residuals),
                "rms": fitted.rms,
                "exact": fitted.exact,
            }
        found.append(entry)
    return found


def _describe(
    sample: str, shapes: list[gj.Shape], inside: np.ndarray
) -> list[dict[str, Any]]:
    cells = np.bincount(inside[inside >= 0], minlength=len(shapes)).tolist()
    return [
        {"id": s.id, "sample": sample, "cells": n, "repaired": s.repaired}
        for s, n in zip(shapes, cells, strict=True)
    ]


def _overlaps(
    sample: str, shapes: list[gj.Shape], shared: np.ndarray
) -> list[dict[str, Any]]:
    return [
        {
            "sample": sample,
            "regions": [shapes[a].id, shapes[b].id],
            "cells": int(shared[a, b]),
        }
        for a, b in np.argwhere(np.triu(shared, k=1)).tolist()
    ]


def _join(
    context: StepContext,
    spec: RegionTable,
    ids: list[str],
    codes: np.ndarray,
    joins: list[dict[str, Any]],
) -> None:
    """Match the table with the regions, then give cells their region's row."""
    described = SampleTable(**spec.model_dump())
    table = read_columns(context.run, spec.file, "region", spec.key, *spec.name_columns)
    keys = CellKeys(np.arange(len(ids)), ids)
    row_of_region = match_rows(keys, table, described, "regions", joins)
    rows = np.where(codes >= 0, row_of_region[codes], -1)
    write_columns(context, table.drop(columns=spec.key), spec.name_columns, rows)


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    names = (
        "regions",
        "samples",
        "overlaps",
        "overlap_count",
        "skipped",
        "joins",
        "transforms",
    )
    data = {name: run.data(NAME, name) for name in names}
    return DiagnosticSet(data, _flags(data))


def _flags(data: dict[str, Any]) -> list[Flag]:
    found = []
    regions, samples = data["regions"], data["samples"]
    empty = [r["id"] for r in regions if r["cells"] == 0]
    if len(empty) == len(regions):
        found.append(
            (
                "no_cells",
                "No cell is in one region alone. The coordinates may be in another "
                "coordinate system, or belong to another sample.",
            )
        )
    elif empty:
        found.append(("empty_regions", f"Regions without cells: {gj.listed(empty)}."))
    ambiguous = sum(sample["ambiguous"] for sample in samples)
    if ambiguous > 0:
        pairs = [" and ".join(pair["regions"]) for pair in data["overlaps"]]
        found.append(
            (
                "ambiguous",
                f"{ambiguous:,} cells are in more than one region, so they are "
                f"{AMBIGUOUS} and belong to none. Overlaps: {gj.listed(pairs, 5)}.",
            )
        )
    repaired = [r["id"] for r in regions if r["repaired"]]
    if repaired:
        found.append(
            (
                "repaired",
                "Outlines that crossed themselves were repaired; check them in the "
                f"spatial view: {gj.listed(repaired)}.",
            )
        )
    if data["skipped"]:
        files = [f"{n:,} in {file}" for file, n in data["skipped"].items()]
        found.append(
            (
                "not_polygons",
                f"Features that are not polygons were left out: {gj.listed(files)}.",
            )
        )
    unmeasured = [t["name"] for t in data["transforms"] if t.get("exact")]
    if unmeasured:
        found.append(
            (
                "alignment_unmeasured",
                "Aligned with the fewest landmarks possible, so the error is not "
                f"known; add more: {gj.listed(unmeasured)}.",
            )
        )
    for join in data["joins"]:
        if join["unmatched_cells"] > 0:
            lost = gj.listed(join["unmatched_cell_keys"])
            found.append(
                (
                    "regions_unmatched",
                    f"Regions without a row in {join['file']}, so their cells have "
                    f"missing values: {lost}.",
                )
            )
        if join["unmatched_rows"] > 0:
            rows = gj.listed(join["unmatched_row_keys"])
            found.append(
                ("rows_unmatched", f"Rows of {join['file']} without a region: {rows}.")
            )
    return [Flag(code=code, level="warning", message=text) for code, text in found]


REGIONS = Step(NAME, "Regions", RegionsParams, (), _run, _diagnostics, random=False)

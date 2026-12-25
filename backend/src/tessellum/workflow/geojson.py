"""GeoJSON regions: reading them exactly, and finding the cells in each."""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Any

import numpy as np
import shapely

from tessellum.workflow.transforms import apply

FEATURE_ID = "(feature id)"
"""Stands for a feature's own ``id``, which is not one of its properties."""

NONE, AMBIGUOUS = -1, -2
"""Codes of cells in no region, and in more than one."""

CHUNK = 200_000


@dataclass(frozen=True)
class Shape:
    """A region's outline.

    Attributes:
        id: Its ID; unique among the regions of a step.
        polygons: Valid polygons, with their holes.
        repaired: Whether the outline crossed itself and was put right.
    """

    id: str
    polygons: shapely.Geometry
    repaired: bool


def read_features(path: Path) -> list[dict[str, Any]]:
    """Read the features of a GeoJSON file.

    Args:
        path: The file.

    Returns:
        Its features.

    Raises:
        ValueError: If it is not a FeatureCollection with features.
    """
    return parse_features(path.read_text("utf-8-sig"), path.name)


def parse_features(text: str, name: str) -> list[dict[str, Any]]:
    """Read the features of a GeoJSON text.

    Args:
        text: The file's contents.
        name: Its name, for messages.

    Returns:
        Its features.

    Raises:
        ValueError: If it is not a FeatureCollection with features.
    """
    try:
        found = json.loads(text.removeprefix("\ufeff"))
    except json.JSONDecodeError as error:
        raise ValueError(f"{name}: not JSON: {error}") from error
    if not isinstance(found, dict) or found.get("type") != "FeatureCollection":
        raise ValueError(
            f"{name}: not a GeoJSON FeatureCollection; in QuPath, tick "
            "'Export as FeatureCollection'"
        )
    features = found.get("features")
    if not isinstance(features, list) or not features:
        raise ValueError(f"{name}: has no features")
    if not all(isinstance(feature, dict) for feature in features):
        raise ValueError(f"{name}: has a feature that is not an object")
    return features


def id_properties(features: Sequence[dict[str, Any]]) -> list[str]:
    """Return what could name the regions.

    Args:
        features: The file's features.

    Returns:
        ``FEATURE_ID`` if any feature has its own ID, and each property that
        holds text or a whole number in some feature.
    """
    found = [FEATURE_ID] if any(_id_of(f, FEATURE_ID) for f in features) else []
    names = dict.fromkeys(name for f in features for name in _properties(f))
    return found + [name for name in names if any(_id_of(f, name) for f in features)]


def read_shapes(
    features: Sequence[dict[str, Any]],
    name: str,
    *,
    id_property: str | None = None,
    to_sample: np.ndarray | None = None,
) -> tuple[list[Shape], int]:
    """Turn features into regions.

    Args:
        features: The file's features.
        name: The file's name, for messages.
        id_property: Property that holds the ID, or ``FEATURE_ID``. When None,
            the first that any feature has of: the property ``id``, the
            feature's own ID, the property ``name``.
        to_sample: 3 x 3 affine to the sample's coordinates; None if they are
            in them already.

    Returns:
        The regions, and how many features were left out because they are not
        polygons.

    Raises:
        ValueError: If an ID is missing or repeated, or an outline is not
            valid. All such regions are named.
    """
    kept = [(i, f) for i, f in enumerate(features, 1) if _is_polygon(f)]
    if not kept:
        raise ValueError(f"{name}: has no Polygon or MultiPolygon")
    if id_property is None:
        options = ("id", FEATURE_ID, "name")
        id_property = next(
            (p for p in options if any(_id_of(f, p) for _, f in kept)), "id"
        )
    ids = [_id_of(feature, id_property) for _, feature in kept]
    missing = [str(i) for (i, _), found in zip(kept, ids, strict=True) if not found]
    if missing:
        raise ValueError(
            f"{name}: no ID in {id_property!r} for {len(missing):,} regions: "
            f"features number {listed(missing)}. The file has "
            f"{listed(id_properties(features))}"
        )
    check_unique(ids, f"{name}: in {id_property!r}")
    shapes = [
        make_shape(found, feature["geometry"], name, to_sample)
        for found, (_, feature) in zip(ids, kept, strict=True)
    ]
    return shapes, len(features) - len(kept)


def check_unique(ids: Sequence[str], where: str) -> None:
    """Refuse IDs that are repeated.

    Args:
        ids: Region IDs.
        where: Start of the message.

    Raises:
        ValueError: If any is there twice; it names them.
    """
    repeated = [name for name, times in Counter(ids).items() if times > 1]
    if repeated:
        raise ValueError(
            f"{where}, {len(repeated):,} IDs are used more than once: "
            f"{listed(repeated)}"
        )


def make_shape(
    name: str, geometry: dict[str, Any], source: str, to_sample: np.ndarray | None
) -> Shape:
    """Build one region from a GeoJSON geometry.

    Args:
        name: Its ID.
        geometry: A Polygon or MultiPolygon.
        source: Where it comes from, for messages.
        to_sample: 3 x 3 affine to the sample's coordinates, or None.

    Returns:
        The region. An outline that crosses itself is repaired: what it
        encloses is inside, and its holes are not.

    Raises:
        ValueError: If it has no area, or a coordinate is not a number.
    """
    parts = geometry.get("coordinates")
    parts = [parts] if geometry["type"] == "Polygon" else parts
    try:
        polygons = [_polygon(rings) for rings in parts or []]
    except (TypeError, ValueError, IndexError, shapely.errors.ShapelyError) as error:
        raise ValueError(f"{source}: region {name!r}: {error}") from error
    shape: shapely.Geometry
    shape = polygons[0] if len(polygons) == 1 else shapely.MultiPolygon(polygons)
    valid = bool(shapely.is_valid(shape))
    if not valid:
        shape = shapely.make_valid(shape, method="structure", keep_collapsed=False)
    if to_sample is not None:
        shape = shapely.transform(shape, partial(apply, to_sample))
    if shapely.area(shape) == 0:
        raise ValueError(f"{source}: region {name!r} has no area")
    return Shape(name, shape, not valid)


def multipolygon(shape: Shape) -> list[Any]:
    """Return a region as the coordinates of a GeoJSON MultiPolygon.

    Args:
        shape: The region.

    Returns:
        Polygons of rings of ``[x, y]``; the first ring is the outline, the
        others are holes.
    """
    return [
        [
            shapely.get_coordinates(ring).tolist()
            for ring in (part.exterior, *part.interiors)
        ]
        for part in shapely.get_parts(shape.polygons)
    ]


def assign(
    coords: np.ndarray, shapes: Sequence[Shape]
) -> tuple[np.ndarray, np.ndarray]:
    """Find the region each cell is in. A cell on an outline is inside.

    Args:
        coords: Positions of the cells, shape ``(n, 2)``. A position that is
            missing is in no region.
        shapes: The regions, in the same coordinates.

    Returns:
        The index of each cell's region, ``NONE`` or ``AMBIGUOUS``; and a
        matrix with the cells of each region on the diagonal and those that
        two regions share beside it.
    """
    import scipy.sparse as sp

    outlines = [shape.polygons for shape in shapes]
    tree = shapely.STRtree(outlines)
    shapely.prepare(outlines)
    cells, regions = [], []
    for start in range(0, len(coords), CHUNK):
        chunk = coords[start : start + CHUNK].astype(np.float64)
        finite = np.flatnonzero(np.isfinite(chunk).all(axis=1))
        # Candidates are the cells in a region's bounding box.
        near, region = tree.query(shapely.points(chunk[finite]))
        for i in np.unique(region):
            candidates = finite[near[region == i]]
            x, y = chunk[candidates].T
            inside = candidates[shapely.intersects_xy(outlines[i], x, y)]
            cells.append(inside + start)
            regions.append(np.full(len(inside), i))
    shape = (len(coords), len(shapes))
    if not cells:
        return np.full(shape[0], NONE), np.zeros((shape[1], shape[1]), np.int64)
    cell, region = np.concatenate(cells), np.concatenate(regions)
    codes = np.full(shape[0], NONE)
    codes[cell] = region
    codes[np.bincount(cell, minlength=shape[0]) > 1] = AMBIGUOUS
    ones = np.ones(len(cell), np.int64)
    member = sp.csr_array((ones, (cell, region)), shape=shape)
    return codes, np.asarray((member.T @ member).toarray())


def listed(names: Sequence[str], limit: int = 10) -> str:
    """Write a few names, and how many more there are.

    Args:
        names: The names.
        limit: How many to write.

    Returns:
        The text.
    """
    more = f" and {len(names) - limit:,} more" if len(names) > limit else ""
    return ", ".join(names[:limit]) + more


def _properties(feature: dict[str, Any]) -> dict[str, Any]:
    found = feature.get("properties")
    return found if isinstance(found, dict) else {}


def _id_of(feature: dict[str, Any], name: str) -> str:
    """Return a feature's ID as text; empty if it has none."""
    value = feature.get("id") if name == FEATURE_ID else _properties(feature).get(name)
    if isinstance(value, bool) or not isinstance(value, str | int):
        return ""
    return str(value).strip()


def _is_polygon(feature: dict[str, Any]) -> bool:
    geometry = feature.get("geometry")
    return isinstance(geometry, dict) and geometry.get("type") in (
        "Polygon",
        "MultiPolygon",
    )


def _polygon(rings: Any) -> shapely.Polygon:
    # A third number, for height, is allowed; it says nothing here.
    flat = [np.array([point[:2] for point in ring], np.float64) for ring in rings]
    if not flat or not all(np.isfinite(ring).all() for ring in flat):
        raise ValueError("an outline is empty, or a coordinate is not a number")
    return shapely.Polygon(flat[0], flat[1:])

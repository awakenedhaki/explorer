"""Cells inside a drawn polygon.

Lasso and box selections are polygons in a view's data coordinates. This
module decides which points fall inside, so the rule lives in one place:

- A point on the boundary counts as inside (``shapely.intersects_xy``).
- A polygon that crosses itself follows the even-odd rule: a region is
  inside when the outline encloses it an odd number of times. Points on
  the drawn outline still count as inside.
- Fewer than 3 distinct vertices select nothing.
"""

from __future__ import annotations

import numpy as np
import shapely

MAX_VERTICES = 5_000


def select_points(coords: np.ndarray, polygon: list[list[float]]) -> np.ndarray:
    """Return the positions of the points inside a polygon.

    A bounding-box test first leaves only nearby points, then shapely tests
    those against the prepared polygon.

    Args:
        coords: Points, shape ``(n, 2)``.
        polygon: Vertices ``[[x, y], ...]``, in order; the ring closes itself.

    Returns:
        Sorted ``int64`` positions into ``coords``.

    Raises:
        ValueError: If the polygon has more than ``MAX_VERTICES`` vertices or
            a vertex that is not two finite numbers.
    """
    ring = np.asarray(polygon, dtype=np.float64).reshape(-1, 2)
    if len(ring) > MAX_VERTICES:
        raise ValueError(f"a polygon may have at most {MAX_VERTICES} vertices")
    if not np.isfinite(ring).all():
        raise ValueError("polygon vertices must be finite numbers")
    if len(np.unique(ring, axis=0)) < 3:
        return np.zeros(0, np.int64)
    simple = shapely.Polygon(ring)
    if simple.is_valid:
        return _inside(coords, simple)
    # Splitting the outline at its crossings rounds the new vertices, so
    # points on the outline are tested against the outline as drawn.
    outline = shapely.LineString(np.vstack([ring, ring[:1]]))
    found = np.union1d(
        _inside(coords, _even_odd(outline, ring)), _inside(coords, outline)
    )
    return found.astype(np.int64)


def _inside(coords: np.ndarray, shape: shapely.Geometry) -> np.ndarray:
    """Positions of the points that intersect ``shape``, bounding box first."""
    if shapely.is_empty(shape):
        return np.zeros(0, np.int64)
    x_min, y_min, x_max, y_max = shapely.bounds(shape).tolist()
    x, y = coords[:, 0], coords[:, 1]
    near = np.flatnonzero((x >= x_min) & (x <= x_max) & (y >= y_min) & (y <= y_max))
    shapely.prepare(shape)
    inside = shapely.intersects_xy(
        shape, x[near].astype(np.float64), y[near].astype(np.float64)
    )
    return near[inside]


def _even_odd(outline: shapely.LineString, ring: np.ndarray) -> shapely.Geometry:
    """The even-odd region enclosed by a self-crossing outline.

    The outline is split where it crosses itself into faces; a face is
    inside when a ray from a point inside it crosses the outline an odd
    number of times.
    """
    pieces = shapely.get_parts(shapely.node(outline))
    faces = shapely.get_parts(shapely.polygonize(pieces))
    odd = [f for f in faces if _crossings(shapely.point_on_surface(f), ring) % 2]
    return shapely.union_all(odd)


def _crossings(point: shapely.Point, ring: np.ndarray) -> int:
    """How many outline edges a ray from ``point`` towards +x crosses."""
    px, py = point.x, point.y
    a, b = ring, np.roll(ring, -1, axis=0)
    spans = (a[:, 1] > py) != (b[:, 1] > py)
    with np.errstate(divide="ignore", invalid="ignore"):
        x = a[:, 0] + (py - a[:, 1]) * (b[:, 0] - a[:, 0]) / (b[:, 1] - a[:, 1])
    return int(np.count_nonzero(spans & (px < x)))

"""Polygon selection, against a brute-force reference."""

import math
import time
from pathlib import Path

import numpy as np
import pytest
import shapely
from fastapi.testclient import TestClient
from hypothesis import assume, given, settings
from hypothesis import strategies as st

from tessellum.data.dataset import open_dataset
from tessellum.selection import MAX_VERTICES, select_points
from tessellum.server import binary
from tessellum.server.app import create_app

TOKEN = "test-token"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
FIXTURES = Path(__file__).resolve().parents[2] / "benchmarks" / "fixtures"


def on_segment(p: tuple[float, float], a: list[float], b: list[float]) -> bool:
    """Exact test, for integer coordinates."""
    cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
    return (
        cross == 0
        and min(a[0], b[0]) <= p[0] <= max(a[0], b[0])
        and min(a[1], b[1]) <= p[1] <= max(a[1], b[1])
    )


def brute_force(points: np.ndarray, ring: list[list[float]]) -> np.ndarray:
    """Inside by the even-odd rule, by casting a ray; the boundary counts."""
    edges = list(zip(ring, ring[1:] + ring[:1], strict=True))
    found = []
    for i, (px, py) in enumerate(points.tolist()):
        if any(on_segment((px, py), a, b) for a, b in edges):
            found.append(i)
            continue
        inside = False
        for a, b in edges:
            if (a[1] > py) != (b[1] > py):
                x = a[0] + (py - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
                if px < x:
                    inside = not inside
        if inside:
            found.append(i)
    return np.asarray(found, dtype=np.int64)


GRID = np.array([(x, y) for x in range(-1, 22) for y in range(-1, 22)], np.float32)
coordinate = st.integers(0, 20)


@st.composite
def simple_polygons(draw: st.DrawFn) -> list[list[float]]:
    """Vertices sorted by angle about their mean: simple, often concave."""
    points = draw(
        st.lists(
            st.tuples(coordinate, coordinate), min_size=3, max_size=12, unique=True
        )
    )
    cx = sum(p[0] for p in points) / len(points)
    cy = sum(p[1] for p in points) / len(points)
    ordered = sorted(points, key=lambda p: math.atan2(p[1] - cy, p[0] - cx))
    ring = [[float(x), float(y)] for x, y in ordered]
    polygon = shapely.Polygon(ring)
    assume(polygon.is_valid and polygon.area > 0)
    return ring


@st.composite
def touching_squares(draw: st.DrawFn) -> list[list[float]]:
    """Two squares meeting at one corner, drawn as one self-touching ring."""
    x = draw(st.integers(2, 10))
    y = draw(st.integers(2, 10))
    a = draw(st.integers(1, x))
    b = draw(st.integers(1, 10))
    ring = [
        (x - a, y - a), (x, y - a), (x, y), (x + b, y), (x + b, y + b),
        (x, y + b), (x, y), (x - a, y),
    ]  # fmt: skip
    return [[float(px), float(py)] for px, py in ring]


@settings(max_examples=300, deadline=None)
@given(simple_polygons())
def test_simple_and_concave_polygons(ring: list[list[float]]) -> None:
    np.testing.assert_array_equal(select_points(GRID, ring), brute_force(GRID, ring))


@settings(max_examples=100, deadline=None)
@given(touching_squares())
def test_self_touching_polygons(ring: list[list[float]]) -> None:
    np.testing.assert_array_equal(select_points(GRID, ring), brute_force(GRID, ring))


@settings(max_examples=100, deadline=None)
@given(st.lists(st.tuples(coordinate, coordinate), min_size=4, max_size=8, unique=True))
def test_self_crossing_polygons_follow_even_odd(points: list[tuple[int, int]]) -> None:
    ring = [[float(x), float(y)] for x, y in points]
    assume(not shapely.Polygon(ring).is_valid)
    np.testing.assert_array_equal(select_points(GRID, ring), brute_force(GRID, ring))


def test_a_loop_drawn_twice_round_is_outside_where_it_overlaps() -> None:
    # A pentagram: its centre is enclosed twice, so even-odd leaves it out.
    star = [[10.0, 0.0], [16.0, 18.0], [1.0, 7.0], [19.0, 7.0], [4.0, 18.0]]
    got = GRID[select_points(GRID, star)].tolist()
    assert [10.0, 9.0] not in got
    assert [10.0, 3.0] in got
    np.testing.assert_array_equal(select_points(GRID, star), brute_force(GRID, star))


def test_box_includes_its_edges() -> None:
    box = [[2.0, 2.0], [5.0, 2.0], [5.0, 4.0], [2.0, 4.0]]
    got = GRID[select_points(GRID, box)]
    assert len(got) == 4 * 3
    assert got[:, 0].min() == 2 and got[:, 0].max() == 5


def test_degenerate_and_invalid_polygons() -> None:
    assert len(select_points(GRID, [])) == 0
    assert len(select_points(GRID, [[1, 1], [2, 2]])) == 0
    assert len(select_points(GRID, [[1, 1], [2, 2], [1, 1]])) == 0
    with pytest.raises(ValueError, match="finite"):
        select_points(GRID, [[0, 0], [1, math.nan], [1, 1]])
    with pytest.raises(ValueError, match="at most"):
        select_points(GRID, [[float(i), 0.0] for i in range(MAX_VERTICES + 1)])


def test_route_selects_cells_in_both_spaces() -> None:
    with open_dataset(FIXTURES / "small.h5ad") as ds:
        client = TestClient(create_app(ds, TOKEN))
        umap = ds.embedding("X_umap")
        box = [[-100.0, 0.0], [100.0, 0.0], [100.0, 100.0], [-100.0, 100.0]]
        response = client.post(
            "/api/select",
            json={"space": "embedding", "name": "X_umap", "polygon": box},
            headers=AUTH,
        )
        assert response.headers["x-dtype"] == "uint32"
        got = binary.decode(
            response.content, response.headers["x-dtype"], response.headers["x-shape"]
        )
        expected = np.flatnonzero((umap[:, 1] >= 0) & (np.abs(umap[:, 0]) <= 100))
        np.testing.assert_array_equal(got, expected)

        sample = ds.spatial("s2")
        x0, y0 = sample.coords.min(axis=0).tolist()
        x1, y1 = sample.coords.max(axis=0).tolist()
        whole = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
        response = client.post(
            "/api/select",
            json={"space": "spatial", "name": "s2", "polygon": whole},
            headers=AUTH,
        )
        got = binary.decode(
            response.content, response.headers["x-dtype"], response.headers["x-shape"]
        )
        np.testing.assert_array_equal(got, np.sort(sample.indices))

        bad = {"space": "embedding", "name": "nope", "polygon": box}
        assert client.post("/api/select", json=bad, headers=AUTH).status_code == 404
        wrong = {"space": "embedding", "name": "X_umap", "polygon": [[1, 2, 3]]}
        assert client.post("/api/select", json=wrong, headers=AUTH).status_code == 422


def test_a_million_points_within_a_second() -> None:
    rng = np.random.default_rng(0)
    points = rng.normal(size=(1_000_000, 2)).astype(np.float32)
    angles = np.linspace(0, 2 * np.pi, 500, endpoint=False)
    radii = 1.5 + 0.5 * np.sin(7 * angles)  # a concave, flower-shaped lasso
    lasso = np.column_stack([radii * np.cos(angles), radii * np.sin(angles)]).tolist()
    select_points(points, lasso)  # warm up
    start = time.perf_counter()
    found = select_points(points, lasso)
    elapsed = time.perf_counter() - start
    assert 0 < len(found) < len(points)
    assert elapsed < 1.0, f"{elapsed:.2f} s"

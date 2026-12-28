"""Tests of the regions step: reading outlines, assigning cells, joining tables."""

import json
from pathlib import Path
from typing import Any

import anndata as ad
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from tessellum.data.dataset import Column, open_dataset
from tessellum.server.app import create_app
from tessellum.workflow import api
from tessellum.workflow import geojson as gj
from tessellum.workflow.run import AnalysisRun

SQUARE = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
HOLE = [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]


def feature(rings: Any, kind: str = "Polygon", **rest: Any) -> dict[str, Any]:
    geometry = {"type": kind, "coordinates": rings}
    return {"type": "Feature", "geometry": geometry, "properties": {}} | rest


def collection(*features: dict[str, Any]) -> str:
    return json.dumps({"type": "FeatureCollection", "features": features})


def shape(rings: Any, kind: str = "Polygon", name: str = "a") -> gj.Shape:
    return gj.make_shape(name, {"type": kind, "coordinates": rings}, "test", None)


def moved(ring: list[list[int]], by: float) -> list[list[float]]:
    return [[x + by, y] for x, y in ring]


def inside_ring(xy: np.ndarray, ring: np.ndarray) -> np.ndarray:
    """Count the edges that a ray to the right crosses, one cell at a time."""
    found = np.zeros(len(xy), bool)
    for k, (x, y) in enumerate(xy.tolist()):
        for (ax, ay), (bx, by) in zip(ring, np.roll(ring, -1, axis=0), strict=True):
            if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
                found[k] = not found[k]
    return found


def star(rng: np.random.Generator, centre: np.ndarray, radius: float) -> np.ndarray:
    """A polygon with many dents, that never crosses itself."""
    angles = np.sort(rng.uniform(0, 2 * np.pi, 15))
    radii = radius * rng.uniform(0.4, 1, 15)
    return centre + radii[:, None] * np.stack([np.cos(angles), np.sin(angles)], axis=1)


# Finding cells ----------------------------------------------------------------


def test_assignment_equals_a_brute_force_check() -> None:
    rng = np.random.default_rng(0)
    xy = rng.uniform(0, 100, (3000, 2))
    xy[5] = np.nan
    shapes, member = [], []
    for i in range(12):
        centre = rng.uniform(10, 90, 2)
        outer, hole = star(rng, centre, 25), centre + (np.array(HOLE[:4]) - 5) * 0.8
        shapes.append(shape([outer.tolist(), hole.tolist()], name=str(i)))
        member.append(inside_ring(xy, outer) & ~inside_ring(xy, hole))
    inside = np.array(member)
    codes, shared = gj.assign(xy, shapes)
    times = inside.sum(axis=0)
    expected = np.where(times == 1, inside.argmax(axis=0), gj.NONE)
    expected[times > 1] = gj.AMBIGUOUS
    assert (codes == expected).all()
    assert {gj.NONE, gj.AMBIGUOUS} < set(codes.tolist())
    assert (shared == inside.astype(int) @ inside.T.astype(int)).all()


def test_chunks_do_not_change_the_result(monkeypatch: pytest.MonkeyPatch) -> None:
    xy = np.random.default_rng(0).uniform(0, 20, (500, 2)).astype(np.float32)
    shapes = [shape([SQUARE]), shape([moved(SQUARE, 8)])]
    whole = gj.assign(xy, shapes)
    monkeypatch.setattr(gj, "CHUNK", 7)
    parts = gj.assign(xy, shapes)
    assert (whole[0] == parts[0]).all() and (whole[1] == parts[1]).all()


def test_holes_parts_and_outlines() -> None:
    parts = shape([[SQUARE, HOLE], [moved(SQUARE, 20)]], "MultiPolygon")
    xy = np.array([[2, 2], [5, 5], [25, 5], [15, 5], [0, 5]], np.float32)
    codes, _ = gj.assign(xy, [parts])
    assert codes.tolist() == [0, gj.NONE, 0, gj.NONE, 0]
    assert gj.multipolygon(parts) == [[SQUARE, HOLE], [moved(SQUARE, 20)]]


def test_no_cell_near_a_region() -> None:
    codes, shared = gj.assign(np.full((3, 2), 99.0), [shape([SQUARE])])
    assert codes.tolist() == [gj.NONE] * 3 and shared.tolist() == [[0]]


def test_an_outline_that_crosses_itself_is_repaired() -> None:
    bow = shape([[[0, 0], [10, 10], [10, 0], [0, 10], [0, 0]]])
    assert bow.repaired and not shape([SQUARE]).repaired
    codes, _ = gj.assign(np.array([[1.0, 5], [9, 5], [5, 1], [5, 9]]), [bow])
    assert codes.tolist() == [0, 0, gj.NONE, gj.NONE]
    # Parts that overlap are one area; the overlap is not a hole.
    twice = shape([[SQUARE], [moved(SQUARE, 5)]], "MultiPolygon")
    assert twice.repaired
    assert gj.assign(np.array([[7.0, 5]]), [twice])[0].tolist() == [0]


# Reading files ----------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("{", "not JSON"),
        (json.dumps([feature([SQUARE])]), "tick 'Export as FeatureCollection'"),
        (collection(), "no features"),
        (json.dumps({"type": "FeatureCollection", "features": [1]}), "not an object"),
    ],
)
def test_other_files_are_refused(text: str, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        gj.parse_features(text, "a.geojson")


def ids(*features: dict[str, Any], id_property: str | None = None) -> list[str]:
    shapes, _ = gj.read_shapes(features, "a.geojson", id_property=id_property)
    return [found.id for found in shapes]


def test_where_ids_come_from() -> None:
    full = feature([SQUARE], id="own", properties={"id": 7, "name": " A1 "})
    assert ids(full) == ["7"]
    assert ids(full | {"properties": {"name": "A1"}}) == ["own"]
    assert ids(feature([SQUARE], properties={"name": "A1"})) == ["A1"]
    assert ids(full, id_property="name") == ["A1"]
    assert ids(full, id_property=gj.FEATURE_ID) == ["own"]
    other = feature([SQUARE], properties={"area": 1.5, "locked": True, "core": "x"})
    assert gj.id_properties([full, other]) == [gj.FEATURE_ID, "id", "name", "core"]


def test_missing_and_repeated_ids_are_listed() -> None:
    named = [feature([SQUARE], properties={"name": n}) for n in ("a", "b", "a", "")]
    with pytest.raises(ValueError, match="for 1 regions: features number 4"):
        ids(*named)
    with pytest.raises(ValueError, match=r"1 IDs are used more than once: a$"):
        ids(*named[:3])
    # One way of naming holds for the whole file: names do not fill the gaps.
    with pytest.raises(ValueError, match="features number 2"):
        ids(named[0] | {"id": "x"}, named[1])


@pytest.mark.parametrize(
    "ring",
    [
        [[0, 0], [1, 1]],
        [[0, 0], [1, 0], [2, 0], [0, 0]],
        [[0, 0], [1, 0], [1, float("nan")], [0, 0]],
        [[0, 0], [1, "x"], [1, 1], [0, 0]],
        [],
    ],
)
def test_outlines_without_an_area_are_refused(ring: Any) -> None:
    with pytest.raises(ValueError, match="region 'core'"):
        ids(feature([ring], id="core"))


# The step ---------------------------------------------------------------------


@pytest.fixture
def tma(fixture_dir: Path, tmp_path: Path) -> AnalysisRun:
    return api.create_run(fixture_dir / "tma.h5ad", "first", workspace=tmp_path)


@pytest.fixture
def cores(tma: AnalysisRun, fixture_dir: Path) -> api.RegionFile:
    return api.RegionFile(file=api.add_regions(tma, fixture_dir / "tma_cores.geojson"))


@pytest.fixture
def core_map(tma: AnalysisRun, fixture_dir: Path) -> api.RegionTable:
    name = api.add_table(tma, fixture_dir / "tma_core_map.csv")
    return api.RegionTable(file=name, key="core_id")


def values(column: Column) -> np.ndarray:
    assert column.codes is not None
    return np.array([*column.categories, None], object)[column.codes]


def codes_of(run: AnalysisRun) -> list[str]:
    return [flag.code for flag in run.record("regions").flags]


def save(run: AnalysisRun, folder: Path, name: str, *features: dict[str, Any]) -> str:
    (folder / name).write_text(collection(*features))
    return api.add_regions(run, folder / name)


def test_every_cell_is_in_its_core_with_its_metadata(
    tma: AnalysisRun,
    cores: api.RegionFile,
    core_map: api.RegionTable,
    fixture_dir: Path,
) -> None:
    api.regions(tma, api.RegionsParams(files=[cores], table=core_map))
    source = ad.read_h5ad(fixture_dir / "tma.h5ad")
    truth = pd.Series(source.uns["fixture"]["core_id"])
    assert (values(tma.column("regions", "region_id")) == truth).all()
    table = pd.read_csv(fixture_dir / "tma_core_map.csv", index_col="core_id")
    for name in ("patient", "tissue_type", "condition"):
        assert (values(tma.column("regions", name)) == truth.map(table[name])).all()
    regions = tma.data("regions", "regions")
    assert {r["id"]: r["cells"] for r in regions} == truth.value_counts().to_dict()
    assert codes_of(tma) == []


def test_a_region_can_be_the_sample_of_a_comparison(
    tma: AnalysisRun, cores: api.RegionFile, core_map: api.RegionTable
) -> None:
    # A drawn region over a part of A1 makes its cells ambiguous.
    box = [[(300.0, 300.0), (900.0, 300.0), (900.0, 600.0), (300.0, 600.0)]]
    drawn = api.DrawnRegion(id="extra", sample="s1", polygon=box)
    api.regions(tma, api.RegionsParams(files=[cores], drawn=[drawn], table=core_map))
    assert "ambiguous" in codes_of(tma)
    api.qc(tma)
    api.de(
        tma,
        api.DeParams(
            group_column="cluster",
            sample_column="region_id",
            condition_column="condition (regions)",
            reference="control",
            test="treated",
            min_cells=1,
        ),
    )
    names = {name for g in tma.data("de", "groups") for name in g["samples"]}
    assert names <= {f"{row}{column}" for row in "ABC" for column in range(1, 5)}
    assert tma.record("de").inputs.keys() >= {"regions"}


def test_flags(
    tma: AnalysisRun, cores: api.RegionFile, tmp_path: Path, fixture_dir: Path
) -> None:
    far = [[x + 9000, y] for x, y in SQUARE]
    bow = [[700, 600], [900, 800], [900, 600], [700, 800], [700, 600]]
    extra = save(
        tma,
        tmp_path,
        "extra.geojson",
        feature([far], id="far"),
        feature([bow], id="bow"),
        feature([0, 0], "Point", id="point"),
    )
    rows = (fixture_dir / "tma_core_map.csv").read_text().splitlines()
    (tmp_path / "map.csv").write_text("\n".join([*rows[:-1], "Z9,P9,normal,control"]))
    table = api.RegionTable(
        file=api.add_table(tma, tmp_path / "map.csv"), key="core_id"
    )
    files = [cores, api.RegionFile(file=extra, prefix="x-")]
    record = api.regions(tma, api.RegionsParams(files=files, table=table))
    messages = {flag.code: flag.message for flag in record.flags}
    assert list(messages) == [
        "empty_regions",
        "ambiguous",
        "repaired",
        "not_polygons",
        "regions_unmatched",
        "rows_unmatched",
    ]
    assert "x-far" in messages["empty_regions"]
    assert "A1 and x-bow" in messages["ambiguous"]
    assert "x-bow" in messages["repaired"]
    assert "1 in extra.geojson" in messages["not_polygons"]
    assert "C4, x-far, x-bow" in messages["regions_unmatched"]
    assert "Z9" in messages["rows_unmatched"]
    [sample] = tma.data("regions", "samples")
    found = values(tma.column("regions", "region_id"))
    assert sample["ambiguous"] == (found == "ambiguous").sum() > 0
    [pair] = tma.data("regions", "overlaps")
    assert pair["regions"] == ["A1", "x-bow"] and pair["cells"] == sample["ambiguous"]


def test_regions_far_from_every_cell_point_to_the_coordinates(
    tma: AnalysisRun, tmp_path: Path
) -> None:
    far = [[x + 9000, y] for x, y in SQUARE]
    file = api.RegionFile(file=save(tma, tmp_path, "far.json", feature([far], id="f")))
    api.regions(tma, api.RegionsParams(files=[file]))
    assert codes_of(tma) == ["no_cells"]


def test_what_cannot_be_used_is_refused(
    tma: AnalysisRun, cores: api.RegionFile, tmp_path: Path
) -> None:
    drawn = {"sample": "s1", "polygon": [SQUARE[:4]]}

    def refuse(message: str, **params: Any) -> None:
        with pytest.raises(ValueError, match=message):
            api.regions(tma, api.RegionsParams.model_validate(params))

    refuse("add a file")
    refuse("used more than once: A1", files=[cores], drawn=[drawn | {"id": "A1"}])
    refuse("cannot have the ID 'ambiguous'", drawn=[drawn | {"id": "ambiguous"}])
    refuse("give each region an ID", drawn=[drawn | {"id": " "}])
    refuse("no sample 's9'", files=[cores.model_copy(update={"sample": "s9"})])
    system = {"coordinate_system": "image:he"}
    refuse("no transform from 'image:he'", files=[cores.model_copy(update=system)])
    with pytest.raises(FileExistsError, match="rename the new one"):
        save(tma, tmp_path, "tma_cores.geojson", feature([SQUARE], id="a"))


def test_samples_and_image_pixels(fixture_dir: Path, tmp_path: Path) -> None:
    path = fixture_dir / "spots.h5ad"
    run = api.create_run(path, "first", workspace=tmp_path / "runs")
    with open_dataset(path) as ds:
        image, spatial = ds.image("s2"), ds.spatial("s2")
    assert image is not None
    # A box in the image's pixels, and the spots whose centre is in it.
    low, high = (
        np.array([image.levels[0].width, image.levels[0].height]) * f
        for f in (0.4, 0.6)
    )
    ring = [[low[0], low[1]], [high[0], low[1]], [high[0], high[1]], [low[0], high[1]]]
    name = save(run, tmp_path, "box.geojson", feature([ring], id="box"))
    file = api.RegionFile(file=name, sample="s2", coordinate_system="image:hires")
    api.regions(run, api.RegionsParams(files=[file]))
    homogeneous = np.c_[spatial.coords, np.ones(len(spatial.coords))]
    pixels = (homogeneous @ np.linalg.inv(image.to_sample).T)[:, :2]
    expected = spatial.indices[((pixels >= low) & (pixels <= high)).all(axis=1)]
    codes = run.column("regions", "region_id").codes
    assert codes is not None and len(expected) > 10
    assert np.flatnonzero(codes == 0).tolist() == expected.tolist()

    unknown = file.model_copy(update={"coordinate_system": "image:lowres"})
    with pytest.raises(ValueError, match="it has global, image:hires"):
        api.regions(run, api.RegionsParams(files=[unknown]))
    with pytest.raises(ValueError, match="choose the sample; there are s1, s2"):
        api.regions(run, api.RegionsParams(files=[api.RegionFile(file=name)]))


def test_files_and_outlines_over_the_api(fixture_dir: Path, tmp_path: Path) -> None:
    path = fixture_dir / "tma.h5ad"
    run = api.create_run(path, "first", workspace=tmp_path)
    app = create_app(open_dataset(path), token="t", workspace=tmp_path)
    text = (fixture_dir / "tma_cores.geojson").read_text()
    with TestClient(app, headers={"Authorization": "Bearer t"}) as client:
        url = "/api/runs/first/region-files"
        saved = client.post(url, json={"name": "cores.geojson", "text": text})
        assert saved.json() == {
            "name": "cores.geojson",
            "features": 12,
            "properties": [gj.FEATURE_ID, "objectType", "name"],
        }
        assert client.get(url).json() == [saved.json()]
        bad = client.post(url, json={"name": "a.geojson", "text": "[]"})
        assert bad.status_code == 422
        outlines = "/api/runs/first/regions?sample="
        assert client.get(f"{outlines}s1").status_code == 404
        api.regions(
            run, api.RegionsParams(files=[api.RegionFile(file="cores.geojson")])
        )
        found = client.get(f"{outlines}s1").json()
        assert client.get(f"{outlines}other").json() == []
    given = json.loads(text)["features"]
    assert found == [
        {"id": f["id"], "code": i, "polygons": [f["geometry"]["coordinates"]]}
        for i, f in enumerate(given)
    ]

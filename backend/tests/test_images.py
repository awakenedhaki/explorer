"""Tissue image pyramids, placement and tiles."""

import io
import json
from pathlib import Path
from typing import Any

import anndata as ad
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from tessellum.data.dataset import open_dataset
from tessellum.data.images import (
    ALL,
    COARSEST,
    TILE,
    Channel,
    Kind,
    SampleImage,
    describe_channels,
    halve,
    is_colour,
    name_channels,
    pyramid,
    region_reader,
    rgb8_tile,
    scaling_for,
    tile,
    to_source,
    to_stored,
)
from tessellum.data.stains import background_of
from tessellum.data.store import default_output, write_store
from tessellum.server.app import create_app
from tessellum.server.binary import decode

AUTH = {"Authorization": "Bearer t"}


@pytest.fixture(scope="module")
def spots(fixture_dir: Path) -> ad.AnnData:
    return ad.read_h5ad(fixture_dir / "spots.h5ad")


@pytest.fixture(scope="module")
def store(fixture_dir: Path, tmp_path_factory: pytest.TempPathFactory) -> Path:
    folder = tmp_path_factory.mktemp("spots")
    source = folder / "spots.h5ad"
    source.write_bytes((fixture_dir / "spots.h5ad").read_bytes())
    with open_dataset(source) as reader:
        return write_store(reader, default_output(source))


@pytest.fixture(scope="module", params=["source", "store"])
def path(request: pytest.FixtureRequest, fixture_dir: Path, store: Path) -> Path:
    return fixture_dir / "spots.h5ad" if request.param == "source" else store


def expected_sizes(height: int, width: int) -> list[tuple[int, int]]:
    sizes = [(height, width)]
    while max(sizes[-1]) > COARSEST:
        h, w = sizes[-1]
        sizes.append((-(-h // 2), -(-w // 2)))
    return sizes


def test_level_sizes_halve_to_512(path: Path, spots: ad.AnnData) -> None:
    with open_dataset(path) as ds:
        for sample in ("s1", "s2"):
            image = ds.image(sample)
            assert image is not None
            source = spots.uns["spatial"][sample]["images"]["hires"]
            got = [(lv.height, lv.width) for lv in image.levels]
            assert got == expected_sizes(*source.shape[:2])
            assert [lv.scale for lv in image.levels] == [
                (2.0**k, 2.0**k) for k in range(len(got))
            ]


def test_level0_tiles_are_slices_of_the_source(path: Path, spots: ad.AnnData) -> None:
    with open_dataset(path) as ds:
        image = ds.image("s2")
        assert image is not None
        source = spots.uns["spatial"]["s2"]["images"]["hires"]
        lv = image.levels[0]
        for col in range(-(-lv.width // TILE)):
            for row in range(-(-lv.height // TILE)):
                expected = source[
                    row * TILE : (row + 1) * TILE, col * TILE : (col + 1) * TILE
                ]
                np.testing.assert_array_equal(tile(image, 0, col, row), expected)
        np.testing.assert_array_equal(
            image.levels[1].read(slice(0, 40), slice(0, 40)), halve(source)[:40, :40]
        )


def test_every_spot_maps_to_its_dot(path: Path, spots: ad.AnnData) -> None:
    with open_dataset(path) as ds:
        for sample in ("s1", "s2"):
            image = ds.image(sample)
            assert image is not None
            mask = (spots.obs["sample"] == sample).to_numpy()
            xy = spots.obsm["spatial"][mask].astype(np.float64)
            index_affine = np.asarray(spots.uns["spatial"][sample]["image_affine"])
            centres = xy @ index_affine[:, :2].T + index_affine[:, 2]  # pixel indices
            # The dot is bright at those pixels...
            pixels = image.levels[0].read(slice(None), slice(None))
            cols, rows = centres[:, 0].astype(int), centres[:, 1].astype(int)
            assert (pixels[rows, cols] == 255).all()
            # ...and the centre of that pixel maps back to the spot.
            edges = np.c_[centres + 0.5, np.ones(len(xy))]
            np.testing.assert_allclose(
                (edges @ image.to_sample.T)[:, :2], xy, atol=1e-9
            )


def test_scale_factor_places_an_image_without_an_explicit_affine(
    spots: ad.AnnData, tmp_path: Path
) -> None:
    copy = spots.copy()
    del copy.uns["spatial"]["s1"]["image_affine"]
    del copy.uns["spatial"]["s2"]["image_affine"]
    copy.write_h5ad(tmp_path / "scaled.h5ad")
    with open_dataset(tmp_path / "scaled.h5ad") as ds:
        image = ds.image("s1")
        assert image is not None
        scale = spots.uns["spatial"]["s1"]["scalefactors"]["tissue_hires_scalef"]
        np.testing.assert_allclose(
            image.to_sample,
            [[1 / scale, 0, -0.5 / scale], [0, 1 / scale, -0.5 / scale], [0, 0, 1]],
        )
        assert ds.image("s2") is None  # no scale factor and no affine: not placed


def image_of(pixels: np.ndarray, kind: Kind) -> SampleImage:
    """An image with one level."""
    scaling = scaling_for(pixels.dtype, [(ALL, pixels)], pixels.shape[2], kind)
    stored = to_stored(pixels, scaling)
    names = name_channels([""] * pixels.shape[2], kind)
    channels = describe_channels(stored, names, scaling)
    levels = pyramid(*pixels.shape[:2], region_reader(stored))
    return SampleImage(levels, np.eye(3), "x", channels, kind, scaling)


def test_more_than_8_bits_are_drawn_between_percentiles() -> None:
    rng = np.random.default_rng(0)
    deep = rng.integers(0, 4000, (40, 30, 2)).astype(np.uint16)
    drawn = rgb8_tile(image_of(deep, "channels"), 0, 0, 0)
    assert drawn.shape == (40, 30, 3) and drawn.dtype == np.uint8
    first = deep[..., 0]
    low, high = np.percentile(first[first > first.min()], [0.5, 99.5])
    expected = np.clip(np.rint((first - low) / (high - low) * 255), 0, 255)
    np.testing.assert_array_equal(drawn[:, :, 1], expected)
    fractions = (rng.random((5, 5, 3)) * 0.5).astype(np.float32)
    np.testing.assert_array_equal(
        rgb8_tile(image_of(fractions, "colour"), 0, 0, 0),
        np.rint(fractions * 255).astype(np.uint8),
    )


@pytest.mark.parametrize("dtype", ["uint8", ">u2", "int16", "uint32", "float32"])
def test_stored_values_lead_back_to_the_source(dtype: str) -> None:
    rng = np.random.default_rng(0)
    pixels = (rng.random((50, 40, 4)) * 30000).astype(dtype)
    if dtype == "int16":
        pixels -= 9000
    scaling = scaling_for(
        pixels.dtype, [(ALL, pixels[:20]), (ALL, pixels[20:])], 4, "channels"
    )
    stored = to_stored(pixels, scaling)
    assert stored.dtype in (np.uint8, np.uint16) and stored.dtype.isnative
    off = np.abs(to_source(stored, scaling) - pixels.astype(np.float64)).max()
    if dtype == "float32":
        assert scaling is not None and off <= max(scale for scale, _ in scaling) * 0.501
    else:
        assert off == 0


def test_missing_and_constant_values_can_be_stored() -> None:
    pixels = np.array([[[np.nan], [2.0], [np.inf], [5.0]]], np.float32)
    scaling = scaling_for(pixels.dtype, [(ALL, pixels)], 1, "channels")
    back = to_source(to_stored(pixels, scaling), scaling)
    np.testing.assert_allclose(back.ravel(), [2, 2, 5, 5])
    for flat in (np.full((3, 3, 1), 7.5), np.full((3, 3, 1), np.nan)):
        scaling = scaling_for(flat.dtype, [(ALL, flat)], 1, "channels")
        [channel] = describe_channels(to_stored(flat, scaling), ["a"], scaling)
        assert channel.limits in ((7.5, 7.5), (0, 0))


@pytest.mark.parametrize("background", [0, 100])
def test_the_empty_part_of_an_image_does_not_set_its_range(background: int) -> None:
    signal = np.random.default_rng(0).integers(500, 4000, (20, 20)).astype(np.uint16)
    pixels = np.full((200, 200, 1), background, np.uint16)
    pixels[:20, :20, 0] = signal  # 1 pixel in 100, as in Xenium's example
    image = image_of(pixels, "channels")
    [channel] = image.channels
    low, high = np.percentile(signal, [0.5, 99.5])
    assert channel.auto == pytest.approx((low, high))
    assert channel.limits == (background, signal.max())
    drawn = rgb8_tile(image, 0, 0, 0)[..., 0]
    expected = np.clip(np.rint((signal - low) / (high - low) * 255), 0, 255)
    np.testing.assert_array_equal(drawn[:20, :20], expected)
    assert not drawn[20:].any()


@pytest.mark.parametrize("background", [0, 7])
def test_a_channel_of_two_values_is_drawn_between_them(background: int) -> None:
    pixels = np.full((100, 100, 1), background, np.uint16)
    pixels[0, :4, 0] = 4000
    image = image_of(pixels, "channels")
    [channel] = image.channels
    assert channel.auto == channel.limits == (background, 4000)
    drawn = rgb8_tile(image, 0, 0, 0)[0, :5, 0]
    np.testing.assert_array_equal(drawn, [255, 255, 255, 255, 0])
    # Images stored before had an empty range.
    stored = channel.model_dump() | {"auto": (background, background)}
    assert Channel.model_validate(stored) == channel


@pytest.mark.parametrize(
    "values",
    [
        np.array([2**60, 2**60 + 256], np.uint64),
        np.array([1.0, np.nextafter(1.0, 2.0)]),
        np.array([-1e300, np.nextafter(-1e300, 0.0)]),
        np.array([7.5, 7.5]),
    ],
)
def test_almost_constant_channels_can_be_described(values: np.ndarray) -> None:
    pixels = np.repeat(values, 50).reshape(10, 10, 1)
    image = image_of(pixels, "channels")
    [channel] = image.channels
    assert sum(channel.histogram) == 100
    assert channel.limits == pytest.approx((values[0], values[1]), rel=1e-15)
    drawn = rgb8_tile(image, 0, 0, 0)[..., 0]
    assert drawn[0, 0] == 0
    assert drawn[-1, -1] == (255 if values[0] < values[1] else 0)


def test_every_channel_has_a_name_of_its_own() -> None:
    names = ["DAPI", "", "1", " DAPI ", "18S"]
    assert name_channels(names, "channels") == [
        "DAPI",
        "Channel 2",
        "1",
        "DAPI (2)",
        "18S",
    ]
    for kept in (["405", "488", "561", "640"], ["Channel 0", "Channel 1"]):
        assert name_channels(kept, "channels") == kept


@pytest.mark.parametrize(
    ("names", "colour"),
    [
        (["", "", ""], True),
        (["0", "1", "2"], True),
        (["Channel 1", "Channel 2", "Channel 3"], True),
        (["Channel:0:0", "Channel:0:1", "Channel:0:2"], True),
        (["488", "561", "640"], False),
        (["Channel 488", "Channel 561", "Channel 640"], False),
        (["2", "1", "0"], False),
        (["", "1", "DAPI"], False),
    ],
)
def test_only_numbers_that_count_the_planes_say_nothing(
    names: list[str], colour: bool
) -> None:
    assert is_colour(names, np.dtype(np.uint8)) == colour


@pytest.mark.parametrize("dtype", [np.float32, np.int64])
def test_a_bright_channel_takes_no_detail_from_a_faint_one(dtype: Any) -> None:
    faint = np.arange(4000).reshape(50, 80)
    pixels = np.stack([faint, faint * 10**6], axis=2).astype(dtype)
    parts = [(slice(c, c + 1), pixels[:, :, c : c + 1]) for c in (0, 1)]
    scaling = scaling_for(pixels.dtype, parts, 2, "channels")
    assert scaling is not None
    stored = to_stored(pixels, scaling)
    assert len(np.unique(stored[..., 0])) == 4000
    off = np.abs(to_source(stored, scaling) - pixels).max(axis=(0, 1))
    assert (off <= [scale * 0.501 for scale, _ in scaling]).all()
    # One channel alone is converted by its own scaling.
    np.testing.assert_array_equal(
        to_stored(pixels[..., 1:], scaling[1:]), stored[..., 1:]
    )


def test_colours_share_one_scaling() -> None:
    pixels = np.dstack([np.full((4, 4), v) for v in (1.0, 20.0, 300.0)])
    scaling = scaling_for(pixels.dtype, [(ALL, pixels)], 3, "colour")
    assert scaling is not None and len(scaling) == 3 and len(set(scaling)) == 1


def test_routes(path: Path, spots: ad.AnnData) -> None:
    with open_dataset(path) as ds:
        client = TestClient(create_app(ds, "t"))
        info = client.get("/api/images/s1/info", headers=AUTH).json()
        assert info["tile_size"] == TILE and info["source"] == "hires"
        assert info["levels"][0] == {
            "width": 1225,
            "height": 1024,
            "scale_x": 1,
            "scale_y": 1,
        }
        response = client.get("/api/images/s1/tiles/0/1/2", headers=AUTH)
        assert response.headers["content-type"] == "image/jpeg"
        assert "max-age" in response.headers["cache-control"]
        decoded = np.asarray(Image.open(io.BytesIO(response.content)))
        source = spots.uns["spatial"]["s1"]["images"]["hires"][512:768, 256:512]
        assert decoded.shape == source.shape
        assert np.abs(decoded.astype(int) - source).mean() < 4  # JPEG at quality 90
        edge = client.get("/api/images/s1/tiles/0/4/3", headers=AUTH)
        assert np.asarray(Image.open(io.BytesIO(edge.content))).shape == (
            256,
            1225 - 1024,
            3,
        )
        assert client.get("/api/images/s1/tiles/0/9/0", headers=AUTH).status_code == 404
        assert client.get("/api/images/s1/tiles/7/0/0", headers=AUTH).status_code == 404
        assert client.get("/api/images/nope/info", headers=AUTH).status_code == 404


def test_a_stain_is_read_from_a_box(path: Path, spots: ad.AnnData) -> None:
    pixels = next(iter(spots.uns["spatial"].values()))["images"]["hires"][10:30, 20:50]
    pixels = pixels.reshape(-1, 3)
    if pixels.dtype.kind == "f":
        pixels = np.rint(pixels * 255)
    corners = [[20, 10], [50, 10], [50, 30], [20, 30]]
    with open_dataset(path) as ds:
        client = TestClient(create_app(ds, "t"), headers=AUTH)
        url = f"/api/images/{ds.samples()[0]}/stain"
        got = client.post(url, json={"read": "background", "corners": corners})
        assert got.status_code == 200, got.text
        assert got.json()["colour"] == list(background_of(pixels))
        far = [[x + 1e6, y] for x, y in corners]
        refused = client.post(url, json={"read": "stain", "corners": far})
        assert refused.status_code == 422
        assert "no pixel" in refused.json()["detail"]


def test_samples_without_images(small_dataset_path: Path) -> None:
    with open_dataset(small_dataset_path) as ds:
        assert ds.image("s1") is None
        client = TestClient(create_app(ds, "t"))
        response = client.get("/api/images/s1/info", headers=AUTH)
        assert response.status_code == 404
        assert "no tissue image" in response.json()["detail"]


def test_older_stores_are_refused(store: Path, tmp_path: Path) -> None:
    import shutil

    old = tmp_path / "old.tessellum.zarr"
    shutil.copytree(store, old)
    manifest = json.loads((old / "manifest.json").read_text())
    manifest["schema_version"] = 1
    (old / "manifest.json").write_text(json.dumps(manifest))
    with pytest.raises(ValueError, match="Run `tessellum prepare`"):
        open_dataset(old)


def write_spatialdata(path: Path, images: dict[str, Any]) -> None:
    """Write a store of 20 spots, in the region ``spots``, with these images."""
    import geopandas as gpd
    import pandas as pd
    import spatialdata as sd
    from spatialdata.models import ShapesModel, TableModel
    from spatialdata.transformations import Identity

    xy = np.random.default_rng(1).random((20, 2)) * 500
    shapes = ShapesModel.parse(
        gpd.GeoDataFrame(
            {"radius": np.full(20, 2.0)}, geometry=gpd.points_from_xy(*xy.T)
        ),
        transformations={"global": Identity()},
    )
    table = ad.AnnData(np.zeros((20, 3), np.float32))
    table.obs["region"] = pd.Categorical(["spots"] * 20)
    table.obs["spot_id"] = np.arange(20)
    table = TableModel.parse(
        table, region="spots", region_key="region", instance_key="spot_id"
    )
    sd.SpatialData(
        images=images, shapes={"spots": shapes}, tables={"table": table}
    ).write(path)


def test_spatialdata_multiscale_levels_are_reused(tmp_path: Path) -> None:
    from spatialdata.models import Image2DModel
    from spatialdata.transformations import Scale

    rng = np.random.default_rng(1)
    pixels = rng.integers(0, 255, (3, 1300, 1100)).astype(np.uint8)
    image = Image2DModel.parse(
        pixels,
        dims=("c", "y", "x"),
        scale_factors=[2, 2],
        transformations={"global": Scale([0.5, 0.5], axes=("x", "y"))},
    )
    path = tmp_path / "sd.zarr"
    write_spatialdata(path, {"spots_hires_image": image, "other": image})
    with open_dataset(path) as ds:
        got = ds.image("spots")
        assert got is not None and got.name == "spots_hires_image"
        assert [(lv.height, lv.width) for lv in got.levels] == [
            (1300, 1100),
            (650, 550),
            (325, 275),
        ]
        assert [lv.scale for lv in got.levels] == [(1.0, 1.0), (2.0, 2.0), (4.0, 4.0)]
        np.testing.assert_allclose(got.to_sample, np.diag([0.5, 0.5, 1.0]))
        np.testing.assert_array_equal(
            tile(got, 0, 1, 2), np.moveaxis(pixels, 0, -1)[512:768, 256:512]
        )


def box(value: int, **options: Any) -> Any:
    """A small colour image of one value, as SpatialData holds it."""
    from spatialdata.models import Image2DModel

    pixels = np.full((3, 40, 50), value, np.uint8)
    return Image2DModel.parse(pixels, dims=("c", "y", "x"), **options)


def test_every_image_of_a_spatialdata_sample_is_kept(tmp_path: Path) -> None:
    from spatialdata.models import Image3DModel
    from spatialdata.transformations import Identity, Scale

    moved = {"global": Scale([3.0, 2.0], axes=("x", "y"))}
    images = {
        "he": box(10, transformations=moved),
        "stains": box(20),
        "elsewhere": box(30, transformations={"other": Identity()}),
        "deep": Image3DModel.parse(
            np.zeros((1, 2, 9, 9), np.uint8), dims=("c", "z", "y", "x")
        ),
    }
    write_spatialdata(tmp_path / "sd.zarr", images)
    with open_dataset(tmp_path / "sd.zarr") as reader:
        # Those in the spots' coordinate system; without a match, the first.
        assert sorted(reader.images("spots")) == ["he", "stains"]
        out = write_store(reader, tmp_path / "out.tessellum.zarr")
        names = reader.images("spots")
    for path in (tmp_path / "sd.zarr", out):
        with open_dataset(path) as ds:
            assert ds.images("spots") == names
            default = ds.image("spots")
            assert default is not None and default.name == names[0]
            for name, value in (("he", 10), ("stains", 20)):
                image = ds.image("spots", name)
                assert image is not None and image.name == name
                assert (tile(image, 0, 0, 0) == value).all()
            he = ds.image("spots", "he")
            assert he is not None
            np.testing.assert_allclose(he.to_sample, np.diag([3.0, 2.0, 1.0]))
            with pytest.raises(KeyError, match="no tissue image 'elsewhere'"):
                ds.image("spots", "elsewhere")
            client = TestClient(create_app(ds, "t"), headers=AUTH)
            info = client.get("/api/spatial/spots/info").json()
            assert info["images"] == names
            for name in names:
                query = {"name": name}
                got = client.get("/api/images/spots/info", params=query).json()
                assert got["source"] == name
            tiles = [
                client.get("/api/images/spots/tiles/0/0/0", params={"name": n}).content
                for n in ("he", "stains")
            ]
            assert tiles[0] != tiles[1]
            missing = client.get("/api/images/spots/info", params={"name": "deep"})
            assert missing.status_code == 404


def test_the_image_named_after_the_region_comes_first(tmp_path: Path) -> None:
    images = {n: box(9) for n in ("a", "spots_lowres_image", "spots_hires_image")}
    write_spatialdata(tmp_path / "sd.zarr", images)
    with open_dataset(tmp_path / "sd.zarr") as ds:
        names = ["spots_hires_image", "spots_lowres_image", "a"]
        assert ds.images("spots") == names


def test_regions_share_images_but_not_those_named_after_one(tmp_path: Path) -> None:
    import geopandas as gpd
    import pandas as pd
    import spatialdata as sd
    from spatialdata.models import ShapesModel, TableModel

    regions = ["s1", "s1_b"]
    circles = gpd.GeoDataFrame(
        {"radius": [1.0, 1.0]}, geometry=gpd.points_from_xy([1, 2], [3, 4])
    )
    table = ad.AnnData(np.zeros((4, 2), np.float32))
    table.obs["region"] = pd.Categorical(np.repeat(regions, 2))
    table.obs["spot_id"] = [0, 1, 0, 1]
    table = TableModel.parse(
        table, region=regions, region_key="region", instance_key="spot_id"
    )
    images = {"both": box(1), "s1_hires_image": box(2), "s1_b_hires_image": box(3)}
    shapes = {name: ShapesModel.parse(circles) for name in regions}
    path = tmp_path / "sd.zarr"
    sd.SpatialData(images=images, shapes=shapes, tables={"table": table}).write(path)
    with open_dataset(path) as reader:
        out = write_store(reader, tmp_path / "out.tessellum.zarr")
    for file in (path, out):
        with open_dataset(file) as ds:
            assert ds.images("s1") == ["s1_hires_image", "both"]
            assert ds.images("s1_b") == ["s1_b_hires_image", "both"]
    first, second = json.loads((out / "manifest.json").read_text())["samples"]
    assert first["images"][1] == second["images"][1]  # stored once


def test_scanpy_images_of_both_resolutions(spots: ad.AnnData, tmp_path: Path) -> None:
    copy = spots.copy()
    entry = copy.uns["spatial"]["s2"]
    source = entry["images"]["hires"]
    entry["images"] |= {"lowres": source[::4, ::4], "unplaced": source[::8, ::8]}
    entry["scalefactors"]["tissue_lowres_scalef"] = 0.125
    copy.write_h5ad(tmp_path / "two.h5ad")
    with open_dataset(tmp_path / "two.h5ad") as reader:
        out = write_store(reader, tmp_path / "out.tessellum.zarr")
    for path in (tmp_path / "two.h5ad", out):
        with open_dataset(path) as ds:
            assert ds.images("s1") == ["hires"]
            assert ds.images("s2") == ["hires", "lowres"]
            image = ds.image("s2", "lowres")
            assert image is not None
            np.testing.assert_array_equal(
                tile(image, 0, 0, 0), source[::4, ::4][:TILE, :TILE]
            )
            # Placed by its own scale, not by the affine of the first image.
            np.testing.assert_allclose(image.to_sample[0], [8, 0, -4])


STAINS = ["DAPI", "Boundary", "Interior RNA", "Interior protein"]


@pytest.mark.parametrize(
    ("names", "n", "dtype", "colour"),
    [
        (STAINS, 4, np.uint16, False),
        (STAINS[:3], 3, np.uint8, False),
        (None, 4, np.uint16, False),
        (None, 4, np.uint8, False),
        (None, 3, np.uint16, False),
        (None, 3, np.uint8, True),
        (["r", "g", "b"], 3, np.uint8, True),
        (["r", "g", "b", "a"], 4, np.uint8, True),
        (["red", "green", "blue", "alpha"], 4, np.uint8, True),
        (["DAPI", "green", "blue", "alpha"], 4, np.uint8, False),
    ],
)
def test_spatialdata_channels_are_not_drawn_as_colours(
    tmp_path: Path, names: list[str] | None, n: int, dtype: Any, colour: bool
) -> None:
    from spatialdata.models import Image2DModel

    # Each channel is brighter than the one before, which must not matter.
    ramp = np.arange(60 * 50).reshape(60, 50) % 200
    pixels = np.stack([ramp[:: (-1) ** k] + 10 * k for k in range(n)]).astype(dtype)
    image = Image2DModel.parse(pixels, dims=("c", "y", "x"), c_coords=names)
    write_spatialdata(tmp_path / "sd.zarr", {"spots_hires_image": image})
    with open_dataset(tmp_path / "sd.zarr") as ds:
        got = ds.image("spots")
        assert got is not None
        assert got.kind == ("colour" if colour else "channels")
        kept = tile(got, 0, 0, 0)
        drawn = rgb8_tile(got, 0, 0, 0)
        channels = got.channels
    if colour:
        np.testing.assert_array_equal(drawn, np.moveaxis(pixels[:3], 0, -1))
    else:
        np.testing.assert_array_equal(kept, np.moveaxis(pixels, 0, -1))
        assert (drawn[..., 0] == drawn[..., 1]).all()
        assert (drawn[..., 0] == drawn[..., 2]).all()
        expected = names or [str(k) for k in range(n)]  # as SpatialData does
        assert [channel.name for channel in channels] == expected


def test_scanpy_images_lose_only_their_transparency(
    spots: ad.AnnData, tmp_path: Path
) -> None:
    copy = spots.copy()
    images = copy.uns["spatial"]["s1"]["images"]
    source = images["hires"]
    images["hires"] = np.dstack([source, np.full(source.shape[:2], 128, np.uint8)])
    copy.write_h5ad(tmp_path / "clear.h5ad")
    with open_dataset(tmp_path / "clear.h5ad") as ds:
        image = ds.image("s1")
        assert image is not None
        np.testing.assert_array_equal(tile(image, 0, 0, 0), source[:TILE, :TILE])


def test_a_grey_scanpy_image_is_one_channel(spots: ad.AnnData, tmp_path: Path) -> None:
    copy = spots.copy()
    images = copy.uns["spatial"]["s1"]["images"]
    grey = images["hires"] = images["hires"][..., 0]
    copy.write_h5ad(tmp_path / "grey.h5ad")
    with open_dataset(tmp_path / "grey.h5ad") as ds:
        image = ds.image("s1")
        assert image is not None and image.kind == "channels"
        assert [channel.name for channel in image.channels] == ["Channel 1"]
        source = grey[:TILE, :TILE, None]
        np.testing.assert_array_equal(tile(image, 0, 0, 0), source)
        drawn = rgb8_tile(image, 0, 0, 0)
        np.testing.assert_array_equal(drawn, np.repeat(source, 3, axis=2))


@pytest.mark.parametrize("dtype", [np.uint8, np.uint16, np.float32])
@pytest.mark.parametrize("n", [1, 3, 4, 6])
def test_a_store_keeps_every_channel(tmp_path: Path, n: int, dtype: Any) -> None:
    from spatialdata.models import Image2DModel

    rng = np.random.default_rng(2)
    pixels = rng.random((n, 1100, 700)) * 200
    pixels[0] /= 50  # faint beside the others
    pixels = pixels.astype(dtype)
    names = [f"stain {k}" for k in range(n)]
    image = Image2DModel.parse(pixels, dims=("c", "y", "x"), c_coords=names)
    write_spatialdata(tmp_path / "sd.zarr", {"spots_hires_image": image})
    with open_dataset(tmp_path / "sd.zarr") as reader:
        out = write_store(reader, tmp_path / "out.tessellum.zarr")
        before = reader.image("spots")
    with open_dataset(out) as ds:
        got = ds.image("spots")
        assert got is not None and before is not None
        assert got.channels == before.channels and got.scaling == before.scaling
        assert [c.name for c in got.channels] == names
        everything = (slice(None), slice(None))
        source = np.moveaxis(pixels, 0, -1)
        values = to_source(got.levels[0].read(*everything), got.scaling)
        steps = [scale for scale, _ in got.scaling or [(0.0, 0.0)] * n]
        off = np.abs(values - source.astype(float)).max(axis=(0, 1))
        assert (off <= np.multiply(steps, 0.501)).all()
        one = tile(got, 0, 1, 2, slice(n - 1, n))
        np.testing.assert_array_equal(one, tile(got, 0, 1, 2)[..., -1:])
        finest = got.levels[0].read(*everything)
        np.testing.assert_array_equal(got.levels[1].read(*everything), halve(finest))
        coarsest = to_source(got.levels[-1].read(*everything), got.scaling)
        for k, channel in enumerate(got.channels):
            found = coarsest[..., k]
            assert channel.limits == (found.min(), found.max())
            signal = found[found > found.min()]
            assert channel.auto == pytest.approx(np.percentile(signal, [0.5, 99.5]))
            assert channel.histogram == np.histogram(found, 256)[0].tolist()
        info = TestClient(create_app(ds, "t")).get(
            "/api/images/spots/info", headers=AUTH
        )
        assert info.json()["kind"] == "channels"
        assert [c["name"] for c in info.json()["channels"]] == names


@pytest.mark.parametrize("cutoffs", [None, [10.0, 900.0]])
def test_a_store_of_version_2_still_opens(
    store: Path, tmp_path: Path, spots: ad.AnnData, cutoffs: list[float] | None
) -> None:
    """Such a store has 8-bit RGB, one image per sample, and no channels."""
    import shutil

    import zarr

    old = tmp_path / "old.tessellum.zarr"
    shutil.copytree(store, old)
    root: Any = zarr.open_group(old, mode="a")
    manifest = json.loads((old / "manifest.json").read_text())
    manifest["schema_version"] = 2
    kept = {
        image["key"]: [
            root[f"{image['key']}/{k}"][:] for k in range(len(image["levels"]))
        ]
        for entry in manifest["samples"]
        for image in entry["images"]
    }
    del root["images"]
    for entry in manifest["samples"]:
        [image] = entry.pop("images")
        for k, pixels in enumerate(kept[image["key"]]):
            root.create_array(
                f"images/{entry['key']}/{k}", data=pixels, chunks=(TILE, TILE, 3)
            )
        entry["image"] = {
            key: image[key] for key in ("source", "levels", "scales", "to_sample")
        } | {"cutoffs": cutoffs}
    (old / "manifest.json").write_text(json.dumps(manifest))
    with open_dataset(old) as ds:
        image = ds.image("s2")
        assert image is not None and image.kind == "colour"
        assert image.cutoffs == cutoffs
        assert ds.images("s2") == ["hires"]
        assert [channel.name for channel in image.channels] == ["Red", "Green", "Blue"]
        source = spots.uns["spatial"]["s2"]["images"]["hires"]
        np.testing.assert_array_equal(
            rgb8_tile(image, 0, 1, 0), source[:TILE, TILE : 2 * TILE]
        )


@pytest.mark.parametrize("dtype", [np.uint8, np.uint16, np.float32])
def test_raw_tiles_are_the_stored_values(tmp_path: Path, dtype: Any) -> None:
    from spatialdata.models import Image2DModel

    rng = np.random.default_rng(3)
    highest = 200 if dtype == np.float32 else np.iinfo(dtype).max + 1
    pixels = (rng.random((3, 300, 500)) * highest).astype(dtype)
    pixels[2] = 7  # one that gzip makes smaller
    image = Image2DModel.parse(pixels, dims=("c", "y", "x"), c_coords=STAINS[:3])
    write_spatialdata(tmp_path / "sd.zarr", {"stains": image})
    with open_dataset(tmp_path / "sd.zarr") as reader:
        out = write_store(reader, tmp_path / "out.tessellum.zarr")
    for path in (tmp_path / "sd.zarr", out):
        with open_dataset(path) as ds:
            client = TestClient(create_app(ds, "t"), headers=AUTH)
            info = client.get("/api/images/spots/info").json()
            for channel in range(3):
                query = {"channel": channel, "name": "stains"}
                got = client.get("/api/images/spots/raw/0/1/1", params=query)
                headers = got.headers
                assert headers["x-shape"] == "44,244"  # rows, columns
                assert ("content-encoding" in headers) == (channel == 2)
                assert "max-age" in headers["cache-control"]
                assert "Accept-Encoding" in headers["vary"]
                stored = decode(got.content, headers["x-dtype"], headers["x-shape"])
                assert stored.dtype == (np.uint8 if dtype == np.uint8 else np.uint16)
                scale, offset = (info["scaling"] or [(1, 0)] * 3)[channel]
                source = pixels[channel, 256:, 256:]
                off = np.abs(stored * scale + offset - source.astype(float)).max()
                assert off <= (scale * 0.501 if info["scaling"] else 0)
            for wrong in ({"channel": 3}, {"channel": -1}):
                got = client.get("/api/images/spots/raw/0/0/0", params=wrong)
                assert got.status_code == 404
            got = client.get("/api/images/spots/raw/0/9/9", params={"channel": 0})
            assert got.status_code == 404


def test_samples_share_the_range_of_an_image(spots: ad.AnnData, tmp_path: Path) -> None:
    copy = spots.copy()
    for sample, share in (("s1", 1.0), ("s2", 0.5)):
        images = copy.uns["spatial"][sample]["images"]
        images["hires"] = (images["hires"][..., 0] * share).astype(np.uint8)
    copy.write_h5ad(tmp_path / "grey.h5ad")
    with open_dataset(tmp_path / "grey.h5ad") as reader:
        out = write_store(reader, tmp_path / "out.tessellum.zarr")
    for path in (tmp_path / "grey.h5ad", out):
        with open_dataset(path) as ds:
            images = [ds.image(sample, "hires") for sample in ("s1", "s2")]
            autos = [image.channels[0].auto for image in images if image is not None]
            assert autos[0] != autos[1]
            client = TestClient(create_app(ds, "t"), headers=AUTH)
            lows, highs = zip(*autos, strict=True)
            assert client.get("/api/image-ranges/hires").json() == {
                "samples": 2,
                "ranges": {"Channel 1": [min(lows), max(highs)]},
            }
            assert client.get("/api/image-ranges/none").status_code == 404

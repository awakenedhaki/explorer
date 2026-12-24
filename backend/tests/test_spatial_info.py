"""Sample kinds, radii and units, against direct anndata and scipy calls."""

from pathlib import Path

import anndata as ad
import numpy as np
import pytest
from fastapi.testclient import TestClient
from scipy.spatial import cKDTree

from tessellum.data.dataset import open_dataset
from tessellum.data.spatial_info import neighbour_distance, spatial_info
from tessellum.server.app import create_app

TOKEN = "test-token"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def direct(path: Path, sample: str) -> tuple[np.ndarray, dict[str, float]]:
    """A sample's coordinates and scale factors, read with anndata."""
    adata = ad.read_h5ad(path, backed="r")
    mask = (adata.obs["sample"] == sample).to_numpy()
    coords = np.asarray(adata.obsm["spatial"])[mask].astype(np.float32)
    spatial = adata.uns.get("spatial", {})
    factors = spatial.get(sample, {}).get("scalefactors", {})
    adata.file.close()
    return coords, {k: float(v) for k, v in factors.items()}


def half_median_neighbour(coords: np.ndarray) -> float:
    distances, _ = cKDTree(coords).query(coords, k=2)
    return float(np.median(distances[:, 1])) / 2


def test_scalefactors_match_anndata(fixture_dir: Path) -> None:
    for name in ("spots", "bins", "cells"):
        path = fixture_dir / f"{name}.h5ad"
        with open_dataset(path) as ds:
            for sample in ds.samples():
                assert ds.scalefactors(sample) == direct(path, sample)[1]


def test_spots_take_radius_and_units_from_the_spot_diameter(fixture_dir: Path) -> None:
    coords, factors = direct(fixture_dir / "spots.h5ad", "s1")
    info = spatial_info(coords, factors)
    assert info.kind == "spots"
    assert info.radius == factors["spot_diameter_fullres"] / 2
    assert info.microns_per_unit == 55.0 / factors["spot_diameter_fullres"]
    assert info.bounds == (
        float(coords[:, 0].min()),
        float(coords[:, 1].min()),
        float(coords[:, 0].max()),
        float(coords[:, 1].max()),
    )


def test_bins_fill_their_pitch(fixture_dir: Path) -> None:
    coords, factors = direct(fixture_dir / "bins.h5ad", "s1")
    info = spatial_info(coords, factors)
    assert info.kind == "bins"
    assert info.radius == pytest.approx(half_median_neighbour(coords))
    assert info.microns_per_unit == pytest.approx(
        factors["bin_size_um"] / (2 * half_median_neighbour(coords))
    )


def test_microns_per_pixel_wins(fixture_dir: Path) -> None:
    coords, factors = direct(fixture_dir / "bins.h5ad", "s1")
    info = spatial_info(coords, factors | {"microns_per_pixel": 0.27})
    assert info.microns_per_unit == 0.27


def test_cells_have_unknown_units(fixture_dir: Path) -> None:
    coords, factors = direct(fixture_dir / "cells.h5ad", "s2")
    info = spatial_info(coords, factors)
    assert info.kind == "cells"
    assert info.microns_per_unit is None
    assert info.radius == pytest.approx(half_median_neighbour(coords))


def test_neighbour_distance_samples_large_inputs() -> None:
    rng = np.random.default_rng(3)
    coords = rng.random((50_000, 2)).astype(np.float32)
    sampled = neighbour_distance(coords)
    assert sampled == neighbour_distance(coords)  # seeded
    assert sampled == pytest.approx(2 * half_median_neighbour(coords), rel=0.03)


def test_degenerate_inputs() -> None:
    assert neighbour_distance(np.zeros((1, 2), np.float32)) == 1.0
    assert neighbour_distance(np.zeros((5, 2), np.float32)) == 1.0
    info = spatial_info(np.zeros((0, 2), np.float32), {})
    assert info.bounds == (0.0, 0.0, 1.0, 1.0)


def test_info_route(fixture_dir: Path) -> None:
    path = fixture_dir / "spots.h5ad"
    with open_dataset(path) as ds:
        client = TestClient(create_app(ds, TOKEN))
        body = client.get("/api/spatial/s2/info", headers=AUTH).json()
        coords, factors = direct(path, "s2")
        assert body["sample"] == "s2"
        assert body["kind"] == "spots"
        assert body["n"] == len(coords)
        assert body["units"] == "µm"
        assert body["radius"] == factors["spot_diameter_fullres"] / 2
        assert body["has_image"] is True
        assert client.get("/api/spatial/nope/info", headers=AUTH).status_code == 404


def test_info_route_without_scalefactors(small_dataset_path: Path) -> None:
    with open_dataset(small_dataset_path) as ds:
        client = TestClient(create_app(ds, TOKEN))
        body = client.get("/api/spatial/s1/info", headers=AUTH).json()
        assert body["kind"] == "cells"
        assert body["units"] == "units"
        assert body["microns_per_unit"] is None
        assert body["has_image"] is False

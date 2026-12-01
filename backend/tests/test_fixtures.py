"""Tests for the synthetic fixtures in benchmarks/fixtures."""

import csv
import json
from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from benchmarks import make_fixtures as mf


@pytest.fixture(scope="module")
def small(small_dataset_path: Path) -> ad.AnnData:
    return ad.read_h5ad(small_dataset_path)


@pytest.fixture(scope="module")
def spots(fixture_dir: Path) -> ad.AnnData:
    return ad.read_h5ad(fixture_dir / "spots.h5ad")


# Reproducibility ------------------------------------------------------------


def test_committed_fixtures_match_recorded_checksums(fixture_dir: Path) -> None:
    assert mf.check_committed(fixture_dir) == []


def test_fixtures_regenerate_to_recorded_checksums(
    fixture_dir: Path, tmp_path: Path
) -> None:
    recorded = json.loads((fixture_dir / "CHECKSUMS.json").read_text())
    assert recorded["generator_version"] == mf.GENERATOR_VERSION
    assert mf.write_committed(tmp_path) == recorded["files"]


def test_same_seed_same_content_and_other_seed_differs(tmp_path: Path) -> None:
    def write(seed: int, name: str, workers: int = 1) -> str:
        path = tmp_path / name
        mf.write_h5ad(mf.single_cell_fixture(2_500, 300, seed), path, workers=workers)
        return mf.content_checksum(path)

    first = write(7, "a.h5ad")
    assert write(7, "b.h5ad", workers=2) == first
    assert write(8, "c.h5ad") != first


def test_in_memory_build_equals_written_file(tmp_path: Path) -> None:
    fixture = mf.single_cell_fixture(1_500, 250, seed=3)
    path = tmp_path / "f.h5ad"
    mf.write_h5ad(fixture, path)
    written = ad.read_h5ad(path)
    built = mf.make_single_cell(1_500, 250, seed=3)
    assert (written.X != built.X).nnz == 0
    assert (written.layers["normalised"] != built.layers["normalised"]).nnz == 0
    assert written.obs.equals(built.obs)
    for key in built.obsm:
        np.testing.assert_array_equal(written.obsm[key], built.obsm[key])


# The small fixture ----------------------------------------------------------


def test_small_opens_with_anndata(small: ad.AnnData) -> None:
    assert small.shape == mf.SIZES["small"]
    assert sp.issparse(small.X) and small.X.format == "csr"
    assert small.X.dtype == np.float32
    assert {"sample", "condition", "cluster", "n_counts"} <= set(small.obs)
    for key in ("sample", "condition", "cluster"):
        assert isinstance(small.obs[key].dtype, pd.CategoricalDtype)
    assert small.obsm["X_umap"].shape == (small.n_obs, 2)
    assert small.obsm["X_pca"].shape == (small.n_obs, mf.N_PCS)
    assert small.obsm["spatial"].shape == (small.n_obs, 2)
    assert small.var["gene_ids"].is_unique


def test_counts_are_integers_and_realistically_sparse(small: ad.AnnData) -> None:
    data = small.X.data
    np.testing.assert_array_equal(data, np.round(data))
    assert data.min() >= 1
    density = small.X.nnz / np.prod(small.shape)
    assert 0.05 < density < 0.2
    np.testing.assert_array_equal(small.obs["n_counts"], small.X.sum(axis=1).A1)


def test_normalised_layer_is_non_integer(small: ad.AnnData) -> None:
    layer = small.layers["normalised"]
    assert layer.nnz == small.X.nnz
    assert np.mean(layer.data != np.round(layer.data)) > 0.9


def test_umap_clusters_are_separated_discs(small: ad.AnnData) -> None:
    umap = small.obsm["X_umap"].astype(np.float64)
    codes = small.obs["cluster"].cat.codes.to_numpy()
    distance_to_own_centre = np.linalg.norm(umap - mf.UMAP_CENTRES[codes], axis=1)
    assert distance_to_own_centre.max() <= mf.UMAP_RADIUS + 1e-5
    centres = mf.UMAP_CENTRES
    gaps = np.linalg.norm(centres[:, None] - centres[None], axis=2)
    assert gaps[~np.eye(len(centres), dtype=bool)].min() - 2 * mf.UMAP_RADIUS >= 4


def test_six_samples_in_two_conditions(small: ad.AnnData) -> None:
    table = small.obs.groupby(["sample", "condition"], observed=True).size()
    assert dict(table.index) == {
        "s1": "control",
        "s2": "control",
        "s3": "control",
        "s4": "treated",
        "s5": "treated",
        "s6": "treated",
    }
    per_sample = small.obs[small.obs["cluster"] == "c2"].groupby(
        "sample", observed=True
    )
    assert per_sample.size().min() >= 100


def test_planted_differences_show_in_pseudobulk(small: ad.AnnData) -> None:
    info = small.uns["fixture"]
    cells = (small.obs["cluster"] == info["de_cluster"]).to_numpy()
    treated = (small.obs["condition"] == "treated").to_numpy()

    def log2_fold(genes: np.ndarray) -> np.ndarray:
        columns = small.var_names.get_indexer(genes)
        sub = small.X[:, columns]
        per_million = np.asarray(
            sub.multiply(1e6 / small.obs[["n_counts"]].to_numpy()).todense()
        )
        a = per_million[cells & treated].mean(axis=0)
        b = per_million[cells & ~treated].mean(axis=0)
        return np.log2((a + 1) / (b + 1))

    assert np.median(log2_fold(info["de_genes_up"])) > 1.0
    assert np.median(log2_fold(info["de_genes_down"])) < -1.0
    planted = set(info["de_genes_up"]) | set(info["de_genes_down"])
    expressed = small.var_names[(small.X.sum(axis=0).A1 > 500)]
    others = np.array([g for g in expressed if g not in planted])
    assert abs(np.median(log2_fold(others))) < 0.2


def test_quality_control_signals(small: ad.AnnData) -> None:
    mito = small.var_names.str.startswith("MT-")
    assert mito.sum() == 13
    assert small.var_names.str.match(r"^RP[SL]\d").sum() == 20
    pct = small.X[:, mito].sum(axis=1).A1 / small.obs["n_counts"].to_numpy()
    low = np.zeros(small.n_obs, bool)
    low[small.uns["fixture"]["low_quality_cells"]] = True
    assert 0.01 < low.mean() < 0.05
    assert np.median(pct[low]) > 3 * np.median(pct[~low])
    counts = small.obs["n_counts"].to_numpy()
    assert np.median(counts[low]) < 0.5 * np.median(counts[~low])


# Spatial fixtures -----------------------------------------------------------


@pytest.mark.parametrize("kind", mf.SPATIAL_KINDS)
def test_spatial_kinds(fixture_dir: Path, kind: str) -> None:
    adata = ad.read_h5ad(fixture_dir / f"{kind}.h5ad")
    assert set(adata.obs["sample"].cat.categories) == {"s1", "s2"}
    assert set(adata.uns["spatial"]) == {"s1", "s2"}
    xy = adata.obsm["spatial"]
    for sample in ("s1", "s2"):
        part = xy[(adata.obs["sample"] == sample).to_numpy()]
        steps = np.unique(np.diff(np.unique(part[:, 1])))
        if kind == "spots":
            np.testing.assert_array_equal(steps, [88.0])
        elif kind == "bins":
            np.testing.assert_array_equal(steps, [16.0])
            np.testing.assert_array_equal(
                np.unique(np.diff(np.unique(part[:, 0]))), [16]
            )
    if kind != "cells":
        assert {"array_row", "array_col"} <= set(adata.obs)


def test_spot_images_have_a_dot_centred_on_every_spot(spots: ad.AnnData) -> None:
    for sample, rotated in (("s1", False), ("s2", True)):
        entry = spots.uns["spatial"][sample]
        image = entry["images"]["hires"]
        affine = entry["image_affine"]
        xy = spots.obsm["spatial"][(spots.obs["sample"] == sample).to_numpy()]
        col_row = xy @ affine[:, :2].T + affine[:, 2]
        np.testing.assert_array_equal(col_row, np.round(col_row))
        col, row = col_row.astype(int).T
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                assert (image[row + dr, col + dc] == 255).all()
        bright = (image == 255).all(axis=2)
        assert bright.sum() == 9 * len(xy)  # dots neither overlap nor stray
        assert (affine[0, 1] != 0) == rotated
    assert spots.uns["spatial"]["s1"]["scalefactors"]["tissue_hires_scalef"] == 0.5


def test_l_shape_is_asymmetric(fixture_dir: Path) -> None:
    adata = ad.read_h5ad(fixture_dir / "l_shape.h5ad")
    xy = adata.obsm["spatial"]
    names = adata.obs_names.to_numpy()
    info = adata.uns["fixture"]
    assert set(info["largest_y"]) == set(names[xy[:, 1] == xy[:, 1].max()])
    assert list(info["smallest_y"]) == list(names[xy[:, 1] == xy[:, 1].min()])
    bottom = xy[xy[:, 1] == xy[:, 1].max()]
    top = xy[xy[:, 1] == xy[:, 1].min()]
    assert len(top) == 1 and len(bottom) == 4
    assert bottom[:, 0].max() > top[0, 0]  # the foot points right


def test_tma_cells_sit_inside_their_cores(fixture_dir: Path) -> None:
    adata = ad.read_h5ad(fixture_dir / "tma.h5ad")
    cores = json.loads((fixture_dir / "tma_cores.geojson").read_text())["features"]
    xy = adata.obsm["spatial"].astype(np.float64)
    truth = adata.uns["fixture"]["core_id"]
    assigned = np.full(len(xy), "", dtype=object)
    for feature in cores:
        ring = np.array(feature["geometry"]["coordinates"][0])
        inside = _inside_polygon(xy, ring)
        assert not (assigned[inside] != "").any()  # no overlaps
        assigned[inside] = feature["id"]
    np.testing.assert_array_equal(assigned, truth)

    with open(fixture_dir / "tma_core_map.csv", newline="") as f:
        table = list(csv.DictReader(f))
    assert {row["core_id"] for row in table} == {f["id"] for f in cores}
    assert {row["condition"] for row in table} == {"control", "treated"}


def _inside_polygon(points: np.ndarray, ring: np.ndarray) -> np.ndarray:
    """Even-odd ray casting; independent of the generator's own geometry."""
    x, y = points[:, 0, None], points[:, 1, None]
    x1, y1 = ring[:-1, 0], ring[:-1, 1]
    x2, y2 = ring[1:, 0], ring[1:, 1]
    crosses = ((y1 > y) != (y2 > y)) & (x < (x2 - x1) * (y - y1) / (y2 - y1) + x1)
    return crosses.sum(axis=1) % 2 == 1

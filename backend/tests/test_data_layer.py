"""The data layer against direct anndata and spatialdata reads."""

import hashlib
import os
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

import anndata as ad
import geopandas as gpd
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp
import spatialdata as sd
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st
from shapely.geometry import box
from spatialdata.models import ShapesModel, TableModel
from spatialdata.transformations import Identity, Scale, Sequence, Translation

from tessellum.data import anndata_reader
from tessellum.data.checksum import fast_checksum
from tessellum.data.dataset import MAX_CATEGORIES, Dataset, open_dataset
from tessellum.data.spatial_reader import SpatialDataReader

ROOT = Path(__file__).resolve().parents[2]
SAMPLES = [f"s{i}" for i in range(1, 7)]


@pytest.fixture(scope="module")
def reference(small_dataset_path: Path) -> ad.AnnData:
    return ad.read_h5ad(small_dataset_path)


@pytest.fixture(scope="module")
def variants(
    small_dataset_path: Path,
    reference: ad.AnnData,
    tmp_path_factory: pytest.TempPathFactory,
) -> dict[str, Path]:
    """The small fixture as CSR .h5ad (committed), CSC .h5ad and .zarr."""
    folder = tmp_path_factory.mktemp("variants")
    csc = reference.copy()
    csc.X = sp.csc_matrix(csc.X)
    csc.layers["normalised"] = sp.csc_matrix(csc.layers["normalised"])
    csc.write_h5ad(folder / "csc.h5ad")
    reference.write_zarr(folder / "small.zarr")
    return {
        "h5ad-csr": small_dataset_path,
        "h5ad-csc": folder / "csc.h5ad",
        "zarr": folder / "small.zarr",
    }


@pytest.fixture(scope="module", params=["h5ad-csr", "h5ad-csc", "zarr"])
def dataset(
    request: pytest.FixtureRequest, variants: dict[str, Path]
) -> Iterator[Dataset]:
    ds = open_dataset(variants[request.param])
    yield ds
    ds.close()


# Every protocol method, against a direct read ---------------------------------


def test_counts_and_names(dataset: Dataset, reference: ad.AnnData) -> None:
    assert (dataset.n_obs, dataset.n_vars) == reference.shape
    np.testing.assert_array_equal(dataset.obs_names(), reference.obs_names)
    np.testing.assert_array_equal(dataset.var_names(), reference.var_names)


def test_columns(dataset: Dataset, reference: ad.AnnData) -> None:
    kinds = {c.name: c.kind for c in dataset.obs_columns()}
    assert kinds == {
        "sample": "categorical",
        "condition": "categorical",
        "cluster": "categorical",
        "n_counts": "continuous",
    }
    for name in ("sample", "condition", "cluster"):
        column = dataset.obs_column(name)
        assert column.codes is not None and column.codes.dtype == np.int32
        np.testing.assert_array_equal(column.codes, reference.obs[name].cat.codes)
        assert column.categories == list(reference.obs[name].cat.categories)
    counts = dataset.obs_column("n_counts")
    assert counts.values is not None and counts.values.dtype == np.float32
    np.testing.assert_array_equal(counts.values, reference.obs["n_counts"])


def test_embeddings(dataset: Dataset, reference: ad.AnnData) -> None:
    assert dataset.embeddings() == ["X_pca", "X_umap"]
    for name in dataset.embeddings():
        values = dataset.embedding(name)
        assert values.dtype == np.float32 and values.shape == (reference.n_obs, 2)
        np.testing.assert_array_equal(values, reference.obsm[name][:, :2])


def test_spatial(dataset: Dataset, reference: ad.AnnData) -> None:
    assert dataset.samples() == SAMPLES
    for sample in SAMPLES:
        coords = dataset.spatial(sample)
        expected = np.flatnonzero(reference.obs["sample"] == sample)
        assert coords.indices.dtype == np.int32
        np.testing.assert_array_equal(coords.indices, expected)
        np.testing.assert_array_equal(
            coords.coords, reference.obsm["spatial"][expected]
        )


def test_layers(dataset: Dataset) -> None:
    assert dataset.layers() == ["normalised"]


@settings(
    max_examples=25,
    deadline=None,
    suppress_health_check=[HealthCheck.function_scoped_fixture],
)
@given(gene=st.integers(0, 1_999), layer=st.sampled_from([None, "normalised"]))
def test_expression_equals_direct_read(
    dataset: Dataset, reference: ad.AnnData, gene: int, layer: str | None
) -> None:
    matrix = reference.X if layer is None else reference.layers[layer]
    expected = matrix[:, gene].toarray().ravel()
    values = dataset.expression(reference.var_names[gene], layer)
    assert values.dtype == np.float32
    np.testing.assert_array_equal(values, expected)


def test_csr_scan_across_many_chunks(
    small_dataset_path: Path, reference: ad.AnnData, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(anndata_reader, "SCAN_ENTRIES", 1_000)  # ~100 chunks
    with open_dataset(small_dataset_path) as ds:
        for gene in (0, 777, 1_999):
            expected = reference.X[:, gene].toarray().ravel()
            np.testing.assert_array_equal(
                ds.expression(reference.var_names[gene]), expected
            )


def test_dense_matrix(tmp_path: Path, reference: ad.AnnData) -> None:
    dense = reference[:500, :50].copy()
    dense.X = dense.X.toarray()
    dense.write_h5ad(tmp_path / "dense.h5ad")
    with open_dataset(tmp_path / "dense.h5ad") as ds:
        for gene in (0, 49):
            np.testing.assert_array_equal(
                ds.expression(dense.var_names[gene]), dense.X[:, gene]
            )


def test_unknown_names_are_errors(dataset: Dataset) -> None:
    with pytest.raises(KeyError, match="no gene"):
        dataset.expression("NOT-A-GENE")
    with pytest.raises(KeyError, match="no layer"):
        dataset.expression(dataset.var_names()[0], "missing")
    with pytest.raises(KeyError, match="no cell column"):
        dataset.obs_column("missing")
    with pytest.raises(KeyError, match="no embedding"):
        dataset.embedding("X_tsne")
    with pytest.raises(KeyError, match="no spatial sample"):
        dataset.spatial("s9")


# Read-only and checksum ---------------------------------------------------------


def _tree_hash(path: Path) -> str:
    h = hashlib.sha256()
    files = (
        [path] if path.is_file() else sorted(p for p in path.rglob("*") if p.is_file())
    )
    for file in files:
        stat = file.stat()
        h.update(f"{file}{stat.st_mtime_ns}".encode())
        h.update(file.read_bytes())
    return h.hexdigest()


@pytest.mark.parametrize("variant", ["h5ad-csr", "zarr"])
def test_reading_never_writes(variants: dict[str, Path], variant: str) -> None:
    path = variants[variant]
    before = _tree_hash(path)
    with open_dataset(path) as ds:
        ds.checksum()
        ds.obs_names()
        for info in ds.obs_columns():
            ds.obs_column(info.name)
        for name in ds.embeddings():
            ds.embedding(name)
        for sample in ds.samples():
            ds.spatial(sample)
        ds.expression(ds.var_names()[3])
        ds.expression(ds.var_names()[3], "normalised")
    assert _tree_hash(path) == before


def test_checksum_is_stable_and_sees_changes(
    tmp_path: Path, small_dataset_path: Path
) -> None:
    copy = tmp_path / "copy.h5ad"
    copy.write_bytes(small_dataset_path.read_bytes())
    first = fast_checksum(copy)
    assert fast_checksum(copy) == first
    with open_dataset(copy) as ds:
        assert ds.checksum() == first
    os.utime(copy, ns=(1, 1))  # touched, as an edit would
    assert fast_checksum(copy) != first


# Column types ----------------------------------------------------------------------


def test_column_types_and_missing_values(tmp_path: Path) -> None:
    n = MAX_CATEGORIES + 500
    obs = pd.DataFrame(
        {
            "cat": pd.Categorical(["a", None, "b"] * (n // 3)),
            "float": np.r_[np.nan, np.arange(n // 3 * 3 - 1.0)],
            "int": np.arange(n // 3 * 3),
            "flag": np.tile([True, False, True], n // 3),
            "nullable_int": pd.array([1, None, 3] * (n // 3), dtype="Int64"),
            "nullable_flag": pd.array([True, None, False] * (n // 3), dtype="boolean"),
            "few_strings": np.tile(["x", "y", "z"], n // 3),
            "ids": [f"id{i}" for i in range(n // 3 * 3)],
        },
        index=[f"c{i}" for i in range(n // 3 * 3)],
    )
    adata = ad.AnnData(sp.csr_matrix((len(obs), 2), dtype=np.float32), obs=obs)
    adata.write_h5ad(tmp_path / "types.h5ad")
    with open_dataset(tmp_path / "types.h5ad") as ds:
        kinds = {c.name: c.kind for c in ds.obs_columns()}
        assert kinds == {
            "cat": "categorical",
            "float": "continuous",
            "int": "continuous",
            "flag": "categorical",
            "nullable_int": "continuous",
            "nullable_flag": "categorical",
            "few_strings": "categorical",
            "ids": "unsupported",
        }
        cat = ds.obs_column("cat")
        assert cat.categories == ["a", "b"] and cat.codes[:3].tolist() == [0, -1, 1]
        assert np.isnan(ds.obs_column("float").values[0])
        assert np.isnan(ds.obs_column("nullable_int").values[1])
        flag = ds.obs_column("nullable_flag")
        assert flag.categories == ["False", "True"] and flag.codes[:3].tolist() == [
            1,
            -1,
            0,
        ]
        assert ds.obs_column("few_strings").categories == ["x", "y", "z"]
        with pytest.raises(ValueError, match="distinct values"):
            ds.obs_column("ids")


def test_single_unnamed_sample_takes_uns_spatial_name(tmp_path: Path) -> None:
    adata = ad.AnnData(sp.csr_matrix((3, 2), dtype=np.float32))
    adata.obsm["spatial"] = np.arange(6.0).reshape(3, 2)
    adata.uns["spatial"] = {"library_1": {"scalefactors": {}}}
    adata.write_h5ad(tmp_path / "one.h5ad")
    with open_dataset(tmp_path / "one.h5ad") as ds:
        assert ds.samples() == ["library_1"]
        np.testing.assert_array_equal(ds.spatial("library_1").indices, [0, 1, 2])


# SpatialData -----------------------------------------------------------------------


@pytest.fixture(scope="module")
def spatialdata_store(
    fixture_dir: Path, tmp_path_factory: pytest.TempPathFactory
) -> tuple[Path, ad.AnnData]:
    """Cells as circles (s1, scaled and shifted) and squares (s2, as stored)."""
    cells = ad.read_h5ad(fixture_dir / "cells.h5ad")
    xy = cells.obsm["spatial"].astype(np.float64)
    sample = cells.obs["sample"].to_numpy()
    instance = np.zeros(cells.n_obs, np.int64)
    shapes = {}
    for name in ("s1", "s2"):
        mask = sample == name
        ids = np.arange(mask.sum()) * 10 + 5  # not 0..n, so lookup is tested
        instance[mask] = ids
        if name == "s1":
            frame = gpd.GeoDataFrame(
                {"radius": 5.0}, geometry=gpd.points_from_xy(*xy[mask].T), index=ids
            )
            transform = Sequence(
                [
                    Scale([2.0, 0.5], axes=("x", "y")),
                    Translation([100.0, -50.0], axes=("x", "y")),
                ]
            )
        else:
            frame = gpd.GeoDataFrame(
                geometry=[box(x - 4, y - 2, x + 4, y + 2) for x, y in xy[mask]],
                index=ids,
            )
            transform = Identity()
        shapes[f"cells_{name}"] = ShapesModel.parse(
            frame, transformations={"global": transform}
        )
    table = cells.copy()
    table.obs["region"] = pd.Categorical("cells_" + table.obs["sample"].astype(str))
    table.obs["cell_id"] = instance
    table = TableModel.parse(
        table,
        region=["cells_s1", "cells_s2"],
        region_key="region",
        instance_key="cell_id",
    )
    path = tmp_path_factory.mktemp("sdata") / "cells.zarr"
    sd.SpatialData(shapes=shapes, tables={"table": table}).write(path)
    return path, cells


def test_spatialdata_table_values(spatialdata_store: tuple[Path, ad.AnnData]) -> None:
    path, cells = spatialdata_store
    with open_dataset(path) as ds:
        assert isinstance(ds, SpatialDataReader)
        assert (ds.n_obs, ds.n_vars) == cells.shape
        np.testing.assert_array_equal(ds.obs_names(), cells.obs_names)
        np.testing.assert_array_equal(
            ds.obs_column("cluster").codes, cells.obs["cluster"].cat.codes
        )
        gene = cells.var_names[17]
        np.testing.assert_array_equal(
            ds.expression(gene), cells.X[:, 17].toarray().ravel()
        )
        assert ds.embeddings() == ["X_pca", "X_umap"]


def test_spatialdata_coordinates_are_global(
    spatialdata_store: tuple[Path, ad.AnnData],
) -> None:
    path, cells = spatialdata_store
    xy = cells.obsm["spatial"].astype(np.float64)
    with open_dataset(path) as ds:
        assert ds.samples() == ["cells_s1", "cells_s2"]
        s1 = ds.spatial("cells_s1")
        expected_rows = np.flatnonzero(cells.obs["sample"] == "s1")
        np.testing.assert_array_equal(s1.indices, expected_rows)
        expected = xy[expected_rows] * [2.0, 0.5] + [100.0, -50.0]
        np.testing.assert_allclose(s1.coords, expected, rtol=1e-6)
        s2 = ds.spatial("cells_s2")
        rows = np.flatnonzero(cells.obs["sample"] == "s2")
        np.testing.assert_array_equal(s2.indices, rows)
        np.testing.assert_allclose(s2.coords, xy[rows], rtol=1e-6)  # box centroids


def test_spatialdata_with_several_tables_needs_a_choice(
    spatialdata_store: tuple[Path, ad.AnnData], tmp_path: Path
) -> None:
    path, _ = spatialdata_store
    sdata = sd.read_zarr(path)
    sdata.tables["bins"] = sdata.tables.pop("table")
    sdata.tables["other"] = sdata.tables["bins"].copy()
    sdata.write(tmp_path / "two.zarr")
    with pytest.raises(ValueError, match="several tables"):
        open_dataset(tmp_path / "two.zarr")
    with open_dataset(tmp_path / "two.zarr", table="other") as ds:
        assert ds.table == "other"


def test_spatialdata_reading_never_writes(
    spatialdata_store: tuple[Path, ad.AnnData],
) -> None:
    path, _ = spatialdata_store
    before = _tree_hash(path)
    with open_dataset(path) as ds:
        for sample in ds.samples():
            ds.spatial(sample)
        ds.expression(ds.var_names()[0])
    assert _tree_hash(path) == before


# open_dataset ----------------------------------------------------------------------


def test_open_dataset_errors_name_the_file(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match=r"nope\.h5ad"):
        open_dataset(tmp_path / "nope.h5ad")
    (tmp_path / "text.h5ad").write_text("not hdf5")
    with pytest.raises(ValueError, match=r"text\.h5ad: not an HDF5 file"):
        open_dataset(tmp_path / "text.h5ad")
    (tmp_path / "folder").mkdir()
    with pytest.raises(ValueError, match="folder: a folder, but neither"):
        open_dataset(tmp_path / "folder")


# Memory on the large fixture -------------------------------------------------

LARGE = ROOT / "benchmarks" / "fixtures" / "large.h5ad"
PROBE = """
import sys
from benchmarks.run import peak_rss_bytes
from tessellum.data.dataset import open_dataset
ds = open_dataset(sys.argv[1])
names = ds.var_names()
for i in range(20):
    ds.expression(names[i * 997 % len(names)])
print(peak_rss_bytes())
"""


@pytest.mark.slow
@pytest.mark.skipif(not LARGE.exists(), reason="make_fixtures.py --size large first")
def test_large_open_and_20_genes_stays_under_4_gb() -> None:
    result = subprocess.run(
        [sys.executable, "-c", PROBE, str(LARGE)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    peak = int(result.stdout.strip().splitlines()[-1])
    assert peak < 4 * 1024**3, f"peak {peak / 1024**3:.2f} GiB"

"""The prepared store, and the prepare and info commands."""

import hashlib
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import anndata as ad
import numpy as np
import pytest
import scipy.sparse as sp
from typer.testing import CliRunner

from tessellum import __version__
from tessellum.cli import app
from tessellum.data import anndata_reader, store
from tessellum.data.checksum import fast_checksum
from tessellum.data.dataset import Dataset, open_dataset
from tessellum.data.store import PreparedStore, default_output, write_store

ROOT = Path(__file__).resolve().parents[2]


def _sha256(path: Path) -> str:
    files = (
        [path] if path.is_file() else sorted(p for p in path.rglob("*") if p.is_file())
    )
    h = hashlib.sha256()
    for file in files:
        h.update(file.read_bytes())
    return h.hexdigest()


def assert_same_dataset(
    store_: Dataset, source: Dataset, layer: str | None = None
) -> None:
    """Every protocol method on the store equals the source reader.

    The whole matrix is compared against a direct anndata read converted to
    CSC in memory; a sample of genes also goes through ``expression``.
    """
    import anndata as ad

    assert (store_.n_obs, store_.n_vars) == (source.n_obs, source.n_vars)
    np.testing.assert_array_equal(store_.obs_names(), source.obs_names())
    np.testing.assert_array_equal(store_.var_names(), source.var_names())
    np.testing.assert_array_equal(store_.gene_ids(), source.gene_ids())
    assert store_.obs_columns() == source.obs_columns()
    for info in source.obs_columns():
        if info.kind == "unsupported":
            continue
        a, b = store_.obs_column(info.name), source.obs_column(info.name)
        assert a.categories == b.categories
        np.testing.assert_array_equal(a.codes, b.codes)
        np.testing.assert_array_equal(a.values, b.values)
    assert store_.embeddings() == source.embeddings()
    for name in source.embeddings():
        np.testing.assert_array_equal(store_.embedding(name), source.embedding(name))
    assert store_.samples() == source.samples()
    for sample in source.samples():
        assert store_.scalefactors(sample) == source.scalefactors(sample)
        a, b = store_.spatial(sample), source.spatial(sample)
        np.testing.assert_array_equal(a.coords, b.coords)
        np.testing.assert_array_equal(a.indices, b.indices)

    assert isinstance(store_, PreparedStore)
    direct = (
        ad.read_h5ad(source.path)
        if source.path.is_file()
        else ad.read_zarr(source.path)
    )
    matrix = direct.X if layer is None else direct.layers[layer]
    expected = sp.csc_matrix(matrix, dtype=np.float32)
    expected.sort_indices()
    np.testing.assert_array_equal(store_.root["X/indptr"][:], expected.indptr)
    np.testing.assert_array_equal(store_.root["X/indices"][:], expected.indices)
    np.testing.assert_array_equal(store_.root["X/data"][:], expected.data)
    for gene in source.var_names()[:: max(1, source.n_vars // 7)]:
        np.testing.assert_array_equal(
            store_.expression(str(gene)), source.expression(str(gene), layer)
        )


@pytest.fixture
def source_dir(tmp_path: Path, small_dataset_path: Path) -> Path:
    """A private copy of the small fixture, so tests may write beside it."""
    folder = tmp_path / "data"
    folder.mkdir()
    (folder / "small.h5ad").write_bytes(small_dataset_path.read_bytes())
    return folder


# Round trip -------------------------------------------------------------------


def test_round_trip_small(source_dir: Path) -> None:
    source = source_dir / "small.h5ad"
    with open_dataset(source) as reader:
        out = write_store(reader, default_output(source))
        prepared = open_dataset(out)
        assert isinstance(prepared, PreparedStore)
        assert_same_dataset(prepared, reader)


def test_round_trip_with_many_passes(
    source_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Small blocks: ~8 gene blocks, each re-reading the source in ~45 row blocks.
    monkeypatch.setattr(store, "BLOCK_ENTRIES", 300_000)
    monkeypatch.setattr(anndata_reader, "SCAN_ENTRIES", 50_000)
    source = source_dir / "small.h5ad"
    with open_dataset(source) as reader:
        out = write_store(reader, source_dir / "passes.tessellum.zarr", chunk_mb=1)
        assert_same_dataset(open_dataset(out), reader)


@pytest.mark.parametrize("encoding", ["csc", "dense"])
def test_round_trip_other_encodings(
    tmp_path: Path, small_dataset_path: Path, encoding: str
) -> None:
    import anndata as ad

    adata = ad.read_h5ad(small_dataset_path)[:800, :120].copy()
    adata.X = sp.csc_matrix(adata.X) if encoding == "csc" else adata.X.toarray()
    adata.write_h5ad(tmp_path / f"{encoding}.h5ad")
    with open_dataset(tmp_path / f"{encoding}.h5ad") as reader:
        out = write_store(reader, tmp_path / "out.tessellum.zarr")
        assert_same_dataset(open_dataset(out), reader)


def test_round_trip_spatial_fixture(tmp_path: Path, fixture_dir: Path) -> None:
    source = tmp_path / "spots.h5ad"
    source.write_bytes((fixture_dir / "spots.h5ad").read_bytes())
    with open_dataset(source) as reader:
        assert reader.samples() == ["s1", "s2"]
        assert_same_dataset(
            open_dataset(write_store(reader, default_output(source))), reader
        )


def test_layer_is_stored_instead_of_x(source_dir: Path) -> None:
    source = source_dir / "small.h5ad"
    with open_dataset(source) as reader:
        out = write_store(reader, default_output(source), layer="normalised")
        prepared = open_dataset(out)
        assert_same_dataset(prepared, reader, layer="normalised")
        gene = str(reader.var_names()[5])
        expected = reader.expression(gene, "normalised")
        np.testing.assert_array_equal(prepared.expression(gene), expected)
        np.testing.assert_array_equal(prepared.expression(gene, "normalised"), expected)
        with pytest.raises(KeyError, match="--layer counts"):
            prepared.expression(gene, "counts")


def test_manifest_and_lod_order(source_dir: Path) -> None:
    source = source_dir / "small.h5ad"
    with open_dataset(source) as reader:
        out = write_store(reader, default_output(source))
    manifest = json.loads((out / "manifest.json").read_text())
    assert manifest["schema_version"] == 2
    assert manifest["source_path"] == str(source.resolve())
    assert manifest["source_checksum"] == fast_checksum(source)
    assert manifest["package_version"] == __version__
    assert manifest["created"].endswith("+00:00")
    assert manifest["matrix"] == "X"
    prepared = PreparedStore(out)
    assert prepared.checksum() == fast_checksum(source)
    order = prepared.lod_order()
    assert order.dtype == np.uint32
    np.testing.assert_array_equal(order, np.random.default_rng(0).permutation(10_000))


def test_gene_reads_are_one_contiguous_range(source_dir: Path) -> None:
    source = source_dir / "small.h5ad"
    with open_dataset(source) as reader:
        out = write_store(reader, default_output(source))
    prepared = PreparedStore(out)
    indptr = prepared.root["X/indptr"][:]
    indices = prepared.root["X/indices"][:]
    assert prepared.root["X/indices"].dtype == np.uint32
    for gene in range(0, prepared.n_vars, 97):
        rows = indices[indptr[gene] : indptr[gene + 1]]
        assert (np.diff(rows.astype(np.int64)) > 0).all()  # cell order, no repeats


# The source is never written --------------------------------------------------


def test_source_unchanged_after_prepare(source_dir: Path) -> None:
    source = source_dir / "small.h5ad"
    before = (_sha256(source), source.stat().st_mtime_ns, sorted(source_dir.iterdir()))
    result = CliRunner().invoke(app, ["prepare", str(source)])
    assert result.exit_code == 0, result.output
    after = (_sha256(source), source.stat().st_mtime_ns)
    assert after == before[:2]
    assert sorted(source_dir.iterdir()) == sorted(
        [*before[2], source_dir / "small.tessellum.zarr"]
    )


def test_zarr_source_unchanged_after_prepare(
    tmp_path: Path, small_dataset_path: Path
) -> None:
    import anndata as ad

    source = tmp_path / "small.zarr"
    ad.read_h5ad(small_dataset_path).write_zarr(source)
    before = _sha256(source)
    result = CliRunner().invoke(app, ["prepare", str(source)])
    assert result.exit_code == 0, result.output
    assert _sha256(source) == before
    assert (tmp_path / "small.tessellum.zarr" / "manifest.json").exists()


# Refusals ---------------------------------------------------------------------


def test_refuses_to_overwrite_without_force(source_dir: Path) -> None:
    source = str(source_dir / "small.h5ad")
    runner = CliRunner()
    assert runner.invoke(app, ["prepare", source]).exit_code == 0
    store_path = source_dir / "small.tessellum.zarr"
    created = json.loads((store_path / "manifest.json").read_text())["created"]
    result = runner.invoke(app, ["prepare", source])
    assert result.exit_code == 1
    assert "exists; pass --force" in result.output
    result = runner.invoke(app, ["prepare", source, "--force"])
    assert result.exit_code == 0, result.output
    assert (store_path / "manifest.json").exists()
    assert json.loads((store_path / "manifest.json").read_text())["created"] >= created


def test_force_never_replaces_something_that_is_not_a_store(source_dir: Path) -> None:
    other = source_dir / "notes"
    other.mkdir()
    (other / "keep.txt").write_text("precious")
    result = CliRunner().invoke(
        app, ["prepare", str(source_dir / "small.h5ad"), "--out", str(other), "--force"]
    )
    assert result.exit_code == 1
    assert "is not a prepared store" in result.output
    assert (other / "keep.txt").read_text() == "precious"


def test_refuses_output_inside_or_around_the_input(
    tmp_path: Path, small_dataset_path: Path
) -> None:
    import anndata as ad

    source = tmp_path / "in.zarr"
    ad.read_h5ad(small_dataset_path)[:50].copy().write_zarr(source)
    runner = CliRunner()
    inside = runner.invoke(
        app, ["prepare", str(source), "--out", str(source / "x.tessellum.zarr")]
    )
    assert inside.exit_code == 1 and "must not be inside the input" in inside.output
    same = runner.invoke(app, ["prepare", str(source), "--out", str(source)])
    assert same.exit_code == 1 and "must not be inside the input" in same.output
    around = runner.invoke(app, ["prepare", str(source), "--out", str(tmp_path)])
    assert around.exit_code == 1 and "must not contain the input" in around.output
    assert not (source / "x.tessellum.zarr").exists()


def test_refuses_to_prepare_a_store(source_dir: Path) -> None:
    runner = CliRunner()
    runner.invoke(app, ["prepare", str(source_dir / "small.h5ad")])
    store_path = source_dir / "small.tessellum.zarr"
    result = runner.invoke(
        app,
        ["prepare", str(store_path), "--out", str(source_dir / "again.tessellum.zarr")],
    )
    assert result.exit_code == 1 and "already a prepared store" in result.output


def test_failed_prepare_leaves_nothing_behind(
    source_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(*args: object) -> int:
        raise RuntimeError("disk full")

    monkeypatch.setattr(store, "_write_matrix", fail)
    result = CliRunner().invoke(app, ["prepare", str(source_dir / "small.h5ad")])
    assert result.exit_code == 1 and "disk full" in result.output
    assert sorted(p.name for p in source_dir.iterdir()) == ["small.h5ad"]


def test_old_schema_is_refused(source_dir: Path) -> None:
    source = source_dir / "small.h5ad"
    with open_dataset(source) as reader:
        out = write_store(reader, default_output(source))
    manifest = json.loads((out / "manifest.json").read_text())
    manifest["schema_version"] = 0
    (out / "manifest.json").write_text(json.dumps(manifest))
    with pytest.raises(ValueError, match="Run `tessellum prepare` again"):
        open_dataset(out)


# info -------------------------------------------------------------------------


def test_info_describes_source_and_store(source_dir: Path) -> None:
    runner = CliRunner()
    source = source_dir / "small.h5ad"
    result = runner.invoke(app, ["info", str(source)])
    assert result.exit_code == 0, result.output
    for text in (
        "AnnData",
        "10,000",
        "2,000",
        "normalised",
        "X_pca, X_umap",
        "s1 (",
        "cluster",
        "stored by cell",
    ):
        assert text in result.output
    runner.invoke(app, ["prepare", str(source)])
    result = runner.invoke(app, ["info", str(source_dir / "small.tessellum.zarr")])
    assert result.exit_code == 0, result.output
    assert "prepared store (holds X)" in result.output
    assert "stored by cell" not in result.output


def test_info_without_a_main_matrix_says_so(source_dir: Path, tmp_path: Path) -> None:
    # anndataR writes files like this unless told what to put in X.
    adata = ad.read_h5ad(source_dir / "small.h5ad")[:50, :20].copy()
    adata.X = None
    adata.write_h5ad(tmp_path / "layers.h5ad")
    result = CliRunner().invoke(app, ["info", str(tmp_path / "layers.h5ad")])
    assert result.exit_code == 0, result.output
    assert "no main matrix X; choose a layer" in result.output


def test_info_on_a_missing_path_is_a_plain_error(tmp_path: Path) -> None:
    result = CliRunner().invoke(app, ["info", str(tmp_path / "none.h5ad")])
    assert result.exit_code == 1
    assert result.output.startswith("error: ") and "none.h5ad" in result.output


# Vendor folders ---------------------------------------------------------------


def test_vendor_folders_are_recognised(tmp_path: Path) -> None:
    from tessellum.data.vendor import detect_vendor

    xenium = tmp_path / "xenium"
    xenium.mkdir()
    (xenium / "experiment.xenium").write_text("{}")
    hd = tmp_path / "hd"
    (hd / "binned_outputs").mkdir(parents=True)
    visium = tmp_path / "visium"
    (visium / "spatial").mkdir(parents=True)
    (visium / "filtered_feature_bc_matrix.h5").write_bytes(b"")
    assert [detect_vendor(p) for p in (xenium, hd, visium, tmp_path)] == [
        "xenium",
        "visium_hd",
        "visium",
        None,
    ]


def test_vendor_folder_without_the_extra_explains_what_to_install(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setitem(sys.modules, "spatialdata_io", None)  # import fails
    folder = tmp_path / "run"
    folder.mkdir()
    (folder / "experiment.xenium").write_text("{}")
    result = CliRunner().invoke(app, ["prepare", str(folder)])
    assert result.exit_code == 1
    assert "'readers'" in result.output
    assert sorted(p.name for p in tmp_path.iterdir()) == ["run"]


VENDOR_FIXTURES = ROOT / "benchmarks" / "fixtures" / "vendor"


@pytest.mark.skipif(
    importlib.util.find_spec("spatialdata_io") is None or not VENDOR_FIXTURES.exists(),
    reason="needs the readers extra and recorded vendor fixtures (owner decision)",
)
@pytest.mark.parametrize("vendor", ["visium", "visium_hd", "xenium"])
def test_vendor_round_trip(tmp_path: Path, vendor: str) -> None:
    result = CliRunner().invoke(
        app,
        [
            "prepare",
            str(VENDOR_FIXTURES / vendor),
            "--out",
            str(tmp_path / "v.tessellum.zarr"),
        ],
    )
    assert result.exit_code == 0, result.output


# Memory on the large fixture --------------------------------------------------

LARGE = ROOT / "benchmarks" / "fixtures" / "large.h5ad"
PROBE = """
import sys
from pathlib import Path
from benchmarks.run import peak_rss_bytes
from tessellum.data.dataset import open_dataset
from tessellum.data.store import write_store
with open_dataset(sys.argv[1]) as reader:
    write_store(reader, Path(sys.argv[2]))
print(peak_rss_bytes())
"""


@pytest.mark.slow
@pytest.mark.skipif(not LARGE.exists(), reason="make_fixtures.py --size large first")
def test_prepare_large_stays_under_8_gb(tmp_path: Path) -> None:
    out = tmp_path / "large.tessellum.zarr"
    result = subprocess.run(
        [sys.executable, "-c", PROBE, str(LARGE), str(out)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    peak = int(result.stdout.strip().splitlines()[-1])
    assert peak < 8 * 1024**3, f"peak {peak / 1024**3:.2f} GiB"
    prepared = PreparedStore(out)
    with open_dataset(LARGE) as reader:
        gene = str(reader.var_names()[123])
        np.testing.assert_array_equal(
            prepared.expression(gene), reader.expression(gene)
        )

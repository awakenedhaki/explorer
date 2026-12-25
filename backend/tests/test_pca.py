"""Tests of the principal component step, against scanpy."""

from pathlib import Path
from typing import Any

import anndata as ad
import numpy as np
import pytest
import scanpy as sc
import scipy.sparse as sp
import scipy.stats

from tessellum.data.dataset import open_dataset
from tessellum.data.store import write_store
from tessellum.workflow import api
from tessellum.workflow.overlay import OverlayDataset
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.steps import pca


def make_run(path: Path, workspace: Path, method: str) -> AnalysisRun:
    run = api.create_run(path, method, workspace=workspace)
    api.qc(run, api.QcParams(sample_column="sample", mads=2))
    api.normalise(run, api.NormaliseParams.model_validate({"method": method}))
    api.features(run, api.FeaturesParams(n_top_genes=300))
    return run


@pytest.fixture(scope="module")
def logged(
    small_dataset_path: Path, tmp_path_factory: pytest.TempPathFactory
) -> AnalysisRun:
    folder = tmp_path_factory.mktemp("runs")
    return make_run(small_dataset_path, folder, "log_library_size")


@pytest.fixture(scope="module")
def residual(
    small_dataset_path: Path, tmp_path_factory: pytest.TempPathFactory
) -> AnalysisRun:
    folder = tmp_path_factory.mktemp("runs")
    return make_run(small_dataset_path, folder, "pearson_residuals")


def filtered(path: Path, run: AnalysisRun) -> ad.AnnData:
    data = ad.read_h5ad(path)
    data = data[run.mask("qc", "qc_pass"), run.mask("qc", "gene_pass", "var")].copy()
    chosen = run.mask("features", "highly_variable", "var")
    data.var["chosen"] = chosen[run.mask("qc", "gene_pass", "var")]
    return data


def assert_same_components(run: AnalysisRun, theirs: ad.AnnData) -> None:
    ours = run.embedding("pca", "X_pca")[run.mask("qc", "qc_pass")]
    assert ours.shape == theirs.obsm["X_pca"].shape
    for i in range(ours.shape[1]):
        r = np.corrcoef(ours[:, i], theirs.obsm["X_pca"][:, i])[0, 1]
        assert abs(r) > 0.9999, i
    np.testing.assert_allclose(
        run.array("pca", "variance"), theirs.uns["pca"]["variance"], rtol=1e-4
    )
    np.testing.assert_allclose(
        run.array("pca", "variance_ratio"),
        theirs.uns["pca"]["variance_ratio"],
        rtol=1e-4,
    )
    loadings = theirs.varm["PCs"][theirs.var["chosen"].to_numpy()]
    ours = run.array("pca", "loadings")
    np.testing.assert_allclose(np.abs(ours), np.abs(loadings), atol=1e-3)


@pytest.mark.parametrize("scale", [True, False])
def test_components_of_log_values_match_scanpy(
    scale: bool, logged: AnalysisRun, small_dataset_path: Path
) -> None:
    api.pca(logged, api.PcaParams(n_comps=20, scale=scale))
    theirs = filtered(small_dataset_path, logged)
    sc.pp.normalize_total(theirs)
    sc.pp.log1p(theirs)
    if scale:
        sc.pp.scale(theirs, zero_center=False)
    sc.pp.pca(theirs, n_comps=20, mask_var="chosen")
    assert_same_components(logged, theirs)


def test_components_of_residuals_match_scanpy(
    residual: AnalysisRun, small_dataset_path: Path
) -> None:
    api.pca(residual, api.PcaParams(n_comps=20))
    theirs = filtered(small_dataset_path, residual)
    theirs.X = theirs.X.toarray().astype(np.float64)
    sc.experimental.pp.normalize_pearson_residuals(theirs)
    sc.pp.pca(theirs, n_comps=20, mask_var="chosen")
    assert_same_components(residual, theirs)
    assert not residual.data("pca", "facts")["scaled"]


def test_a_prepared_store_gives_the_same_components(
    logged: AnalysisRun, small_dataset_path: Path, tmp_path: Path
) -> None:
    with open_dataset(small_dataset_path) as source:
        path = write_store(source, tmp_path / "small.tessellum.zarr")  # type: ignore[arg-type]
    run = make_run(path, tmp_path / "runs", "log_library_size")
    for each in (run, logged):
        api.pca(each, api.PcaParams(n_comps=10))
    ours, theirs = (r.embedding("pca", "X_pca") for r in (run, logged))
    np.testing.assert_allclose(ours, theirs, atol=1e-3)


@pytest.mark.parametrize("method", ["logged", "residual"])
def test_less_memory_does_not_change_the_result(
    method: str, request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> None:
    run: AnalysisRun = request.getfixturevalue(method)
    api.pca(run, api.PcaParams(n_comps=10))
    expected = run.embedding("pca", "X_pca")
    groups = []
    hold = pca._SelectedCounts._hold

    def counting(self: Any, group: slice, progress: Any) -> None:
        groups.append(group)
        hold(self, group, progress)

    monkeypatch.setattr(pca._SelectedCounts, "_hold", counting)
    # Room for some 70,000 values of 4 bytes.
    monkeypatch.setattr(pca, "HELD_SHARE", 70_000 * 4 / 2**32)
    api.pca(run, api.PcaParams(n_comps=10))
    assert len(set(map(str, groups))) > 2
    np.testing.assert_allclose(run.embedding("pca", "X_pca"), expected, atol=1e-3)


def test_cells_left_out_have_no_position(
    logged: AnalysisRun, small_dataset_path: Path
) -> None:
    api.pca(logged, api.PcaParams(n_comps=5))
    passes = logged.mask("qc", "qc_pass")
    scores = logged.embedding("pca", "X_pca")
    assert np.isnan(scores[~passes]).all()
    assert np.isfinite(scores[passes]).all()
    with open_dataset(small_dataset_path) as source:
        view = OverlayDataset(source, logged)
        assert "X_pca (pca)" in view.embeddings()  # the source has its own


def test_the_diagnostics_describe_the_components(logged: AnalysisRun) -> None:
    record = api.pca(logged, api.PcaParams(n_comps=25))
    loadings = logged.array("pca", "loadings")
    names = np.array(ad.read_h5ad(logged.info.dataset_path, backed="r").var_names)
    names = names[logged.array("pca", "genes")]
    [first, *_] = shown = logged.data("pca", "loadings")
    assert len(shown) == 10
    assert first["positive"]["gene"][0] == names[loadings[:, 0].argmax()]
    assert first["negative"]["loading"][0] == pytest.approx(loadings[:, 0].min())

    correlations = logged.data("pca", "correlations")
    assert len(correlations["values"][0]) == 20
    passes = logged.mask("qc", "qc_pass")
    scores = logged.embedding("pca", "X_pca")[passes]
    metric = logged.column("qc", "percent_mt").values
    assert metric is not None
    row = correlations["metrics"].index("Mitochondrial %")
    for i in (0, 7):
        expected = scipy.stats.spearmanr(scores[:, i], metric[passes]).statistic
        assert correlations["values"][row][i] == pytest.approx(expected, abs=1e-5)

    high = max(abs(v[i]) for v in correlations["values"] for i in range(5)) > 0.5
    assert high == ("component_tracks_quality" in {f.code for f in record.flags})


def test_a_component_that_follows_depth_is_flagged(tmp_path: Path) -> None:
    rng = np.random.default_rng(0)
    depth = rng.uniform(1, 20, 300)
    rate = np.ones((300, 60))
    rate[:, :30] = depth[:, None]  # these genes rise with depth, the rest do not
    data = ad.AnnData(sp.csr_matrix(rng.poisson(rate * 3).astype(np.float32)))
    data.write_h5ad(tmp_path / "deep.h5ad")
    run = api.create_run(tmp_path / "deep.h5ad", "r", workspace=tmp_path)
    api.qc(run, api.QcParams(method="fixed"))
    api.normalise(run)
    api.features(run)
    record = api.pca(run, api.PcaParams(n_comps=5))
    [flag] = record.flags
    assert flag.code == "component_tracks_quality"
    assert "component 1 with counts" in flag.message
    # There are no mitochondrial genes, so nothing to correlate with.
    correlations = run.data("pca", "correlations")
    row = correlations["metrics"].index("Mitochondrial %")
    assert correlations["values"][row] == [None] * 5


def test_what_cannot_be_done_is_explained(logged: AnalysisRun) -> None:
    with pytest.raises(ValueError, match="300 selected genes"):
        api.pca(logged, api.PcaParams(n_comps=300))
    with pytest.raises(ValueError, match="select fewer genes"):
        api.run_step(logged, "pca", {}, memory_budget_bytes=2**20)


def test_running_again_gives_the_same_components(logged: AnalysisRun) -> None:
    found = []
    for _ in range(2):
        api.pca(logged, api.PcaParams(n_comps=5))
        found.append(logged.embedding("pca", "X_pca"))
    np.testing.assert_array_equal(*found)


def test_very_high_counts_are_kept(tmp_path: Path) -> None:
    rng = np.random.default_rng(0)
    counts = rng.poisson(rng.uniform(1, 9, 40), (200, 40)).astype(np.float32)
    counts[:100, 0] = 70_000  # more than 2 bytes can hold
    data = ad.AnnData(sp.csr_matrix(counts))
    data.write_h5ad(tmp_path / "high.h5ad")
    run = api.create_run(tmp_path / "high.h5ad", "r", workspace=tmp_path)
    api.qc(run, api.QcParams(method="fixed"))
    api.normalise(run)
    api.features(run)
    api.pca(run, api.PcaParams(n_comps=5))
    sc.pp.normalize_total(data)
    sc.pp.log1p(data)
    sc.pp.scale(data, zero_center=False)
    data = data[:, run.array("pca", "genes")].copy()
    sc.pp.pca(data, n_comps=5, mask_var=None)
    np.testing.assert_allclose(
        run.array("pca", "variance"), data.uns["pca"]["variance"], rtol=1e-4
    )

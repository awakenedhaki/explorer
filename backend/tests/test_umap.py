"""Tests of the neighbour graph and UMAP steps, against scanpy."""

from pathlib import Path

import anndata as ad
import numpy as np
import pytest
import scanpy as sc
import scipy.sparse as sp

from tessellum.data.dataset import open_dataset
from tessellum.workflow import api
from tessellum.workflow.overlay import OverlayDataset
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.steps.neighbours import _one_thread, graph
from tessellum.workflow.steps.umap import _check_memory


@pytest.fixture(scope="module")
def run(
    small_dataset_path: Path, tmp_path_factory: pytest.TempPathFactory
) -> AnalysisRun:
    """Return a run with components; more than 8,192 cells, so the search is seeded."""
    folder = tmp_path_factory.mktemp("runs")
    found = api.create_run(small_dataset_path, "umap", workspace=folder)
    api.qc(found, api.QcParams(sample_column="sample", mads=3))
    api.normalise(found)
    api.features(found, api.FeaturesParams(n_top_genes=300))
    api.pca(found, api.PcaParams(n_comps=20))
    api.neighbours(found, api.NeighboursParams(n_pcs=10), seed=4)
    return found


@pytest.fixture(scope="module")
def theirs(run: AnalysisRun) -> ad.AnnData:
    scores = run.embedding("pca", "X_pca")[run.mask("qc", "qc_pass")]
    assert 8_192 < len(scores) < run.info.n_obs
    data = ad.AnnData(np.zeros((len(scores), 1), np.float32), obsm={"X_pca": scores})
    with _one_thread():
        sc.pp.neighbors(data, n_neighbors=15, n_pcs=10, use_rep="X_pca", random_state=4)
    return data


@pytest.mark.parametrize("name", ["connectivities", "distances"])
def test_the_graph_equals_scanpys(
    name: str, run: AnalysisRun, theirs: ad.AnnData
) -> None:
    ours = graph(run, name)  # type: ignore[arg-type]
    expected = sp.csr_matrix(theirs.obsp[name])
    assert ours.shape == expected.shape
    assert abs(ours - expected).max() < 1e-6
    assert ours.nnz == expected.nnz


@pytest.mark.parametrize("metric", ["cosine", "correlation", "manhattan"])
def test_every_distance_equals_scanpys(metric: str, run: AnalysisRun) -> None:
    scores = run.embedding("pca", "X_pca")[run.mask("qc", "qc_pass")]
    data = ad.AnnData(np.zeros((len(scores), 1), np.float32), obsm={"X_pca": scores})
    with _one_thread():
        sc.pp.neighbors(data, n_pcs=10, use_rep="X_pca", metric=metric, random_state=4)
    sc.tl.umap(data, random_state=4)
    params = {"n_pcs": 10, "metric": metric}
    try:
        api.run_step(run, "neighbours", params, seed=4)
        api.umap(run, seed=4)
        expected = sp.csr_matrix(data.obsp["connectivities"])
        assert abs(graph(run, "connectivities") - expected).max() < 1e-6
        ours = run.embedding("umap_a", "X_umap_a")[run.mask("qc", "qc_pass")]
        np.testing.assert_allclose(ours, data.obsm["X_umap"], atol=1e-4)
        assert run.record("neighbours").parameters["metric"] == metric
        assert run.data("umap_a", "facts")["metric"] == metric
    finally:
        api.neighbours(run, api.NeighboursParams(n_pcs=10), seed=4)


def test_the_graph_does_not_depend_on_scanpys_threads(
    run: AnalysisRun, theirs: ad.AnnData
) -> None:
    before = sc.settings.n_jobs
    sc.settings.n_jobs = 2
    try:
        api.neighbours(run, api.NeighboursParams(n_pcs=10), seed=4)
        assert sc.settings.n_jobs == 2
    finally:
        sc.settings.n_jobs = before
    expected = sp.csr_matrix(theirs.obsp["distances"])
    assert abs(graph(run, "distances") - expected).max() < 1e-6


def test_the_embedding_equals_scanpys_and_repeats(
    run: AnalysisRun, theirs: ad.AnnData
) -> None:
    found = []
    for _ in range(2):
        record = api.umap(run, api.UmapParams(min_dist=0.3), seed=4)
        found.append(run.embedding("umap_a", "X_umap_a"))
    assert record.seed == 4
    assert record.versions["umap-learn"]
    np.testing.assert_array_equal(*found)
    sc.tl.umap(theirs, min_dist=0.3, random_state=4)
    passes = run.mask("qc", "qc_pass")
    np.testing.assert_allclose(found[0][passes], theirs.obsm["X_umap"], atol=1e-4)
    assert np.isnan(found[0][~passes]).all()


def test_two_settings_are_kept_side_by_side(
    run: AnalysisRun, small_dataset_path: Path
) -> None:
    first = api.umap(run, seed=1)
    second = api.umap(run, api.UmapParams(min_dist=0.1), label="b", seed=1)
    a = run.embedding("umap_a", "X_umap_a")
    b = run.embedding("umap_b", "X_umap_b")
    assert not np.allclose(a, b, equal_nan=True)
    assert run.record("umap_a").parameters["min_dist"] == 0.5
    # The warning about distances is given once in a run.
    assert [flag.code for flag in first.flags] == ["umap_distances"]
    assert second.flags == []
    assert [f.code for f in api.umap(run, seed=1).flags] == ["umap_distances"]
    with open_dataset(small_dataset_path) as source:
        shown = OverlayDataset(source, run)
        assert {"X_umap_a", "X_umap_b"} <= set(shown.embeddings())
        assert shown.embedding_steps()["X_umap_b"] == "umap_b"


def test_a_start_from_the_components_equals_scanpys(
    run: AnalysisRun, theirs: ad.AnnData
) -> None:
    api.umap(run, api.UmapParams(start="pca"), seed=4)
    ours = run.embedding("umap_a", "X_umap_a")[run.mask("qc", "qc_pass")]
    sc.tl.umap(theirs, init_pos=theirs.obsm["X_pca"][:, :2], random_state=4)
    np.testing.assert_allclose(ours, theirs.obsm["X_umap"], atol=1e-4)


def test_a_start_that_does_not_fit_is_refused() -> None:
    _check_memory(200_000, 4 << 30)
    with pytest.raises(ValueError, match=r"1,000,000 cells needs about 9 GB.*pca"):
        _check_memory(1_000_000, 4 << 30)
    _check_memory(1_000_000, 12 << 30)


def test_a_new_graph_makes_the_embeddings_stale(run: AnalysisRun) -> None:
    api.umap(run)
    api.neighbours(run, api.NeighboursParams(n_pcs=10), seed=4)
    assert run.status("umap_a") == "stale"


def test_the_facts_describe_the_graph(run: AnalysisRun) -> None:
    facts = run.data("neighbours", "facts")
    weights = graph(run, "connectivities")
    assert facts["cells"] == weights.shape[0]
    assert facts["links"] == sp.triu(weights, 1).nnz
    assert facts["pieces"] >= 1
    assert facts["largest_piece"] <= facts["cells"]


def test_what_cannot_be_done_is_explained(run: AnalysisRun) -> None:
    with pytest.raises(ValueError, match="step computed 20"):
        api.neighbours(run)
    with pytest.raises(ValueError, match="larger than the spread"):
        api.umap(run, api.UmapParams(min_dist=2, spread=1))

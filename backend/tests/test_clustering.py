"""Tests of the clustering step, against scanpy, igraph and bluster."""

import random
from pathlib import Path

import igraph as ig
import numpy as np
import pytest
import scanpy as sc
import scipy.sparse as sp
from scipy.spatial.distance import cdist

from backend.tests import reference as ref
from tessellum.workflow import api, separation
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.separation import (
    cluster_weights,
    modularity,
    neighbourhood_purity,
)
from tessellum.workflow.steps.clustering import (
    _generator,
    _purity,
    _separation,
    sample_checks,
)
from tessellum.workflow.steps.neighbours import graph, with_graph

RESOLUTIONS = (0.25, 1.0, 2.0)


@pytest.fixture(scope="module")
def run(
    small_dataset_path: Path, tmp_path_factory: pytest.TempPathFactory
) -> AnalysisRun:
    folder = tmp_path_factory.mktemp("runs")
    found = api.create_run(small_dataset_path, "clusters", workspace=folder)
    api.qc(found, api.QcParams(sample_column="sample", mads=3))
    api.normalise(found)
    api.features(found, api.FeaturesParams(n_top_genes=300))
    api.pca(found, api.PcaParams(n_comps=20))
    api.neighbours(found, api.NeighboursParams(n_pcs=15))
    api.clustering(
        found,
        api.ClusteringParams(resolutions=RESOLUTIONS, sample_column="sample"),
        seed=3,
    )
    return found


def codes(run: AnalysisRun, name: str) -> np.ndarray:
    found = run.column("clustering", name).codes
    assert found is not None
    return found


@pytest.mark.parametrize("resolution", RESOLUTIONS)
def test_leiden_labels_equal_scanpys(resolution: float, run: AnalysisRun) -> None:
    data = with_graph(run)
    sc.tl.leiden(
        data,
        resolution=resolution,
        random_state=3,
        flavor="igraph",
        n_iterations=2,
        directed=False,
    )
    passes = run.mask("qc", "qc_pass")
    ours = codes(run, f"leiden_r{resolution:g}")
    np.testing.assert_array_equal(ours[passes], data.obs["leiden"].astype(int))
    assert (ours[~passes] == -1).all()


def test_louvain_labels_equal_igraphs(run: AnalysisRun) -> None:
    before = run.record("clustering").parameters
    params = {**before, "method": "louvain", "resolutions": [0.5, 1.0]}
    record = api.run_step(run, "clustering", params, seed=3)
    assert record.method == "louvain"
    links = sp.triu(graph(run, "connectivities")).tocoo()
    network = ig.Graph(n=links.shape[0], edges=np.column_stack([links.row, links.col]))
    ig.set_random_number_generator(_generator(3))
    try:
        theirs = network.community_multilevel(
            weights=links.data.tolist(), resolution=0.5
        )
    finally:
        ig.set_random_number_generator(random)
    passes = run.mask("qc", "qc_pass")
    found = codes(run, "louvain_r0.5")[passes]
    np.testing.assert_array_equal(found, theirs.membership)
    api.run_step(run, "clustering", before, seed=3)


def test_the_same_seed_gives_the_same_clusters(run: AnalysisRun) -> None:
    first = codes(run, "leiden_r2")
    api.run_step(run, "clustering", run.record("clustering").parameters, seed=3)
    np.testing.assert_array_equal(codes(run, "leiden_r2"), first)


def test_modularity_equals_igraph_and_the_reference(run: AnalysisRun) -> None:
    ref.assert_modularity_close(
        modularity(ref.graph(), ref.clusters() - 1), ref.modularity()
    )
    links = sp.triu(graph(run, "connectivities")).tocoo()
    network = ig.Graph(n=links.shape[0], edges=np.column_stack([links.row, links.col]))
    passes = run.mask("qc", "qc_pass")
    for result in run.data("clustering", "results"):
        labels = codes(run, result["name"])[passes]
        expected = network.modularity(labels.tolist(), weights=links.data.tolist())
        assert result["modularity"] == pytest.approx(expected, rel=1e-6)


def test_links_between_clusters_equal_bluster() -> None:
    labels = ref.clusters() - 1
    weights = cluster_weights(ref.graph(), labels)
    expected = ref.pairwise_modularity()
    at = tuple(expected.index.get_level_values(i).to_numpy() - 1 for i in (0, 1))
    ref.assert_modularity_close(weights.observed[at], expected["observed"])
    ref.assert_modularity_close(weights.expected[at], expected["expected"])
    ratio = weights.observed / weights.expected
    ref.assert_modularity_close(ratio[at], expected["ratio"])

    shown = _separation(ref.graph(), labels)
    apart = expected[at[0] != at[1]].sort_values("ratio", ascending=False)
    assert len(shown["closest"]) == 5
    for pair, (clusters, row) in zip(
        shown["closest"], apart.head(5).iterrows(), strict=True
    ):
        assert tuple(i + 1 for i in pair["pair"]) == clusters
        assert 2 ** pair["ratio"] == pytest.approx(row["ratio"], rel=1e-6)


def test_purity_equals_bluster() -> None:
    labels = ref.clusters() - 1
    cells, [purity] = neighbourhood_purity(ref.pca(), [labels], 50)
    np.testing.assert_array_equal(cells, np.arange(len(labels)))
    ref.assert_effects_close(purity, ref.purity()["purity"])


@pytest.mark.parametrize("metric", ["cosine", "correlation", "manhattan"])
def test_purity_follows_the_distance(metric: str) -> None:
    points = np.random.default_rng(0).normal(size=(301, 8))
    points[:, 0] += 2 * (np.arange(301) % 2)
    labels = np.arange(301) % 2
    _, [purity] = neighbourhood_purity(points, [labels], 20, metric=metric)
    apart = cdist(points, points, "cityblock" if metric == "manhattan" else metric)
    np.fill_diagonal(apart, 0)
    near = apart <= np.median(np.sort(apart, axis=1)[:, 20]) * (1 + 1e-9)
    weight = 1 / np.bincount(labels)[labels]
    own = labels == labels[:, None]
    np.testing.assert_allclose(
        purity, (near * own * weight).sum(axis=1) / (near * weight).sum(axis=1)
    )


def test_purity_of_many_cells_is_sampled(monkeypatch: pytest.MonkeyPatch) -> None:
    labels = ref.clusters() - 1
    monkeypatch.setattr(separation, "EXACT_CELLS", 9_999)
    monkeypatch.setattr(separation, "SAMPLED_CELLS", 2_000)
    cells, [purity] = neighbourhood_purity(ref.pca(), [labels], 50, seed=1)
    again, _ = neighbourhood_purity(ref.pca(), [labels], 50, seed=1)
    np.testing.assert_array_equal(cells, again)
    assert len(np.unique(cells)) == 2_000
    # The distance comes from the sample, so values differ a little.
    expected = ref.purity()["purity"].to_numpy()[cells]
    assert np.abs(purity - expected).mean() < 0.01


def test_the_results_describe_each_clustering(run: AnalysisRun) -> None:
    facts = run.data("clustering", "facts")
    passes = run.mask("qc", "qc_pass")
    assert facts["cells"] == facts["purity_cells"] == passes.sum()
    assert len(facts["samples"]) == 6
    for result in run.data("clustering", "results"):
        labels = codes(run, result["name"])[passes]
        assert result["sizes"] == np.bincount(labels).tolist()
        assert [p["cells"] for p in result["purity"]] == result["sizes"]
        assert [sum(p["histogram"]) for p in result["purity"]] == result["sizes"]
        assert np.sum(result["samples"], axis=1).tolist() == result["sizes"]
        assert len(result["ratio"]) == len(result["sizes"])


def test_a_cluster_without_sampled_cells_has_no_purity() -> None:
    found = _purity(np.array([0, 0]), np.array([1.0, 0.5]), 2)
    assert found[0]["quartiles"] == [0.625, 0.75, 0.875]
    assert found[1]["quartiles"] is None


def test_clusters_from_one_sample_are_flagged() -> None:
    results = [
        {"name": "leiden_r1", "samples": [[81, 10, 9], [80, 10, 10]]},
        {"name": "leiden_r2", "samples": [[5, 5, 5]]},
    ]
    [flag] = sample_checks(results, ["a", "b", "c"])
    assert flag.level == "info"
    assert "leiden_r1: 0 (81% a)." in flag.message
    assert "artefact, or real biology" in flag.message
    two = [{"name": "leiden_r1", "samples": [[81, 10]]}]
    assert sample_checks(two, ["a", "b"]) == []
    assert sample_checks([{"name": "x", "samples": None}], None) == []


@pytest.mark.parametrize("resolutions", [(), (1, 1.0), (0,), (-1,)])
def test_bad_resolutions_are_refused(resolutions: tuple[float, ...]) -> None:
    with pytest.raises(ValueError, match="resolution"):
        api.ClusteringParams(resolutions=resolutions)

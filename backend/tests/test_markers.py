"""Tests of the marker step, against scran and scipy."""

from pathlib import Path

import anndata as ad
import numpy as np
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient
from scipy.stats import mannwhitneyu

from backend.tests import reference as ref
from tessellum.data.dataset import open_dataset
from tessellum.server.app import create_app
from tessellum.workflow import api
from tessellum.workflow import effects as fx
from tessellum.workflow.run import AnalysisRun, StepRecord
from tessellum.workflow.steps.markers import EFFECTS, MarkersParams, ranked

SCRAN = {"cohen": "logFC.cohen", "auc": "AUC", "detected": "logFC.detected"}


def measured(
    values: sp.spmatrix, groups: np.ndarray
) -> tuple[fx.GroupStats, np.ndarray]:
    """Compute the statistics plainly, and the AUC counts with the kernel."""
    dense, n = values.toarray(), groups.max() + 1
    members = [dense[groups == g] for g in range(n)]
    cells = np.array([len(m) for m in members])
    stats = fx.GroupStats(
        cells,
        np.stack([m.sum(0) for m in members]),
        np.stack([(m**2).sum(0) for m in members]),
        np.stack([(m > 0).sum(0) for m in members]),
    )
    columns = sp.csc_matrix(values)
    wins = fx.count_above(columns.indptr, groups[columns.indices], columns.data, cells)
    return stats, wins.T


# The definitions --------------------------------------------------------------


@pytest.fixture(scope="module")
def scran_inputs() -> tuple[fx.GroupStats, np.ndarray]:
    return measured(ref.logcounts().X, ref.clusters() - 1)


def effects_of(
    inputs: tuple[fx.GroupStats, np.ndarray], group: int
) -> dict[str, np.ndarray]:
    stats, wins = inputs
    return {
        "cohen": fx.cohens_d(stats.mean, stats.variance, group),
        "auc": fx.auc(wins, stats.cells, group),
        "detected": fx.detected_change(stats.detected, stats.cells, group),
    }


def test_every_pair_equals_scran(
    scran_inputs: tuple[fx.GroupStats, np.ndarray],
) -> None:
    names, pairs = list(ref.logcounts().var_names), ref.marker_pairs()
    n = len(scran_inputs[0].cells)
    genes = pairs.loc[(1, 2)].index
    at = [names.index(gene) for gene in genes]
    for group in range(n):
        others = [g for g in range(n) if g != group]
        for effect, found in effects_of(scran_inputs, group).items():
            for row, other in zip(found, others, strict=True):
                expected = pairs.loc[(group + 1, other + 1)].loc[genes, SCRAN[effect]]
                ref.assert_effects_close(row[at], expected)


def assert_ranks_equal(
    ours: np.ndarray, theirs: np.ndarray, found: np.ndarray, effect: str
) -> None:
    """Compare minimum ranks, whatever order scran gives to tied genes.

    Genes that a single cell expresses have the same Cohen's d, but for rounding,
    and scran ranks them by that. For the AUC, the logarithm's last digit, which
    differs between systems, makes or breaks ties between cells: up to 8 pairs were
    seen to change, of at least 460 x 488.
    """
    near = 4e-5 if effect == "auc" else 1e-10
    best = np.full(len(ours), len(ours))
    worst = best.copy()
    for row in found:
        order = np.sort(row)
        best = np.minimum(
            best, 1 + len(row) - np.searchsorted(order, row + near, "right")
        )
        worst = np.minimum(worst, len(row) - np.searchsorted(order, row - near, "left"))
    assert ((best <= theirs) & (theirs <= worst)).all()
    top = ours <= 20
    np.testing.assert_array_equal(ours[top], theirs[top])


def test_every_summary_equals_scran(
    scran_inputs: tuple[fx.GroupStats, np.ndarray],
) -> None:
    names, table = ref.logcounts().var_names, ref.markers()
    for group in range(len(scran_inputs[0].cells)):
        expected = table.loc[group + 1].loc[names]
        for effect, found in effects_of(scran_inputs, group).items():
            for summary, row in zip(fx.SUMMARIES, fx.summarise(found), strict=True):
                theirs = expected[f"{summary}.{SCRAN[effect]}"]
                if summary == "rank":
                    assert_ranks_equal(row, theirs.to_numpy(), found, effect)
                else:
                    ref.assert_effects_close(row, theirs)


def test_the_auc_equals_mann_whitney_with_ties_and_zeros() -> None:
    rng = np.random.default_rng(0)
    groups = np.repeat(np.arange(4), [30, 7, 55, 2])
    values = rng.poisson(rng.uniform(0, 3, 40), (len(groups), 40)).astype(float)
    values[:, 0] = 0  # detected nowhere
    values[:, 1] = 1  # tied everywhere
    stats, wins = measured(sp.csr_matrix(values), groups)
    for group in range(4):
        others = [g for g in range(4) if g != group]
        for row, other in zip(fx.auc(wins, stats.cells, group), others, strict=True):
            u = mannwhitneyu(values[groups == group], values[groups == other])
            expected = u.statistic / (stats.cells[group] * stats.cells[other])
            np.testing.assert_allclose(row, expected, rtol=1e-12)


def test_cohens_d_without_variation() -> None:
    mean, variance = np.array([[1.0, 2.0], [1.0, 1.0]]), np.zeros((2, 2))
    np.testing.assert_array_equal(fx.cohens_d(mean, variance, 0), [[0, np.inf]])


# The step ---------------------------------------------------------------------


@pytest.fixture(scope="module")
def run(
    small_dataset_path: Path, tmp_path_factory: pytest.TempPathFactory
) -> AnalysisRun:
    folder = tmp_path_factory.mktemp("runs")
    found = api.create_run(small_dataset_path, "markers", workspace=folder)
    api.qc(found, api.QcParams(sample_column="sample", mads=3))
    api.normalise(found, api.NormaliseParams(target_sum=10_000))
    api.markers(found, api.MarkersParams(group_column="cluster"), seed=1)
    return found


def expected_table(run: AnalysisRun) -> tuple[ad.AnnData, np.ndarray]:
    """Return the passing cells and genes, normalised plainly."""
    data = ad.read_h5ad(run.info.dataset_path)
    data = data[run.mask("qc", "qc_pass"), run.mask("qc", "gene_pass", "var")]
    counts = sp.csr_matrix(data.X).astype(float)
    logged = sp.diags(10_000 / np.asarray(counts.sum(1)).ravel()) @ counts
    logged.data = np.log1p(logged.data)
    return ad.AnnData(logged, obs=data.obs, var=data.var), counts


def test_the_step_equals_a_plain_calculation(run: AnalysisRun) -> None:
    data, _ = expected_table(run)
    groups = data.obs["cluster"].cat.codes.to_numpy()
    names = list(data.obs["cluster"].cat.categories)
    stats, wins = measured(data.X, groups)
    for group in (0, len(names) - 1):
        table = api.marker_table(run, names[group])
        assert list(table["gene"]) == list(data.var_names)
        found = effects_of((stats, wins), group)
        found["mean"] = stats.mean[group] - np.delete(stats.mean, group, axis=0)
        for effect in EFFECTS:
            ours = table[[f"{effect}_{s}" for s in fx.SUMMARIES]].to_numpy().T
            theirs = fx.summarise(found[effect])
            np.testing.assert_allclose(ours[:4], theirs[:4], rtol=1e-4, atol=1e-5)
        others = np.delete(stats.fraction, group, axis=0).mean(0)
        np.testing.assert_allclose(table["fraction_other"], others, rtol=1e-5)
        np.testing.assert_allclose(table["average_self"], stats.mean[group], rtol=1e-5)


@pytest.mark.parametrize("layout", ["csr", "csc"])
def test_small_blocks_and_either_layout_give_the_same(
    run: AnalysisRun, layout: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    data = ad.read_h5ad(run.info.dataset_path)
    data.X = sp.csr_matrix(data.X) if layout == "csr" else sp.csc_matrix(data.X)
    path = tmp_path / "other.h5ad"
    data.write_h5ad(path)
    monkeypatch.setattr("tessellum.workflow.matrix.BLOCK_VALUES", 1 << 18)
    monkeypatch.setattr("tessellum.workflow.matrix.PIECE_VALUES", 1777)
    other = api.create_run(path, layout, workspace=tmp_path)
    for step in ("qc", "normalise", "markers"):
        api.run_step(other, step, run.record(step).parameters, seed=1)
    for name in (*EFFECTS, "average", "fraction"):
        np.testing.assert_allclose(
            other.array("markers", name),
            run.array("markers", name),
            rtol=1e-4,
            atol=1e-6,
        )


def test_sampling_is_repeatable_and_recorded(run: AnalysisRun) -> None:
    params = {**run.record("markers").parameters, "auc_max_cells": 200}
    whole = {name: run.array("markers", name) for name in EFFECTS}
    record = api.run_step(run, "markers", params, seed=5)
    first = run.array("markers", "auc")
    assert record.parameters["auc_max_cells"] == 200 and record.seed == 5
    assert [flag.code for flag in record.flags] == ["auc_sampled"]
    api.run_step(run, "markers", params, seed=5)
    np.testing.assert_array_equal(run.array("markers", "auc"), first)
    api.run_step(run, "markers", params, seed=6)
    assert (run.array("markers", "auc") != first).any()
    # Within 5 standard errors for 200 cells, and the others do not change.
    error = np.sqrt(1 / (12 * 200))
    assert np.abs(first[:, 0] - whole["auc"][:, 0]).max() < 5 * error
    np.testing.assert_array_equal(run.array("markers", "cohen"), whole["cohen"])
    api.run_step(run, "markers", {**params, "auc_max_cells": 5000}, seed=1)


def test_small_groups_and_cells_without_one_are_left_out(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    data = ad.read_h5ad(small_dataset_path)
    group = np.array(["a", "b"])[np.arange(data.n_obs) % 2].astype(object)
    group[:3], group[3:500] = "tiny", None
    data.obs["group"] = group
    data.obs["group"] = data.obs["group"].astype("category")
    path = tmp_path / "groups.h5ad"
    data.write_h5ad(path)
    run = api.create_run(path, "groups", workspace=tmp_path)
    api.qc(run)
    api.normalise(run)
    params = MarkersParams(group_column="group", min_cells=10)
    record = api.markers(run, params)
    facts = run.data("markers", "facts")
    assert facts["groups"] == ["a", "b"] and facts["left_out"] == ["tiny"]
    assert sum(facts["cells"]) == run.mask("qc", "qc_pass")[500:].sum()
    assert "small_groups" in [flag.code for flag in record.flags]
    with pytest.raises(ValueError, match="need 2 or more"):
        api.markers(run, MarkersParams(group_column="group", min_cells=10**6))
    with pytest.raises(ValueError, match="choose the cell column"):
        api.markers(run, MarkersParams())


def test_rerunning_the_step_a_group_came_from_makes_markers_stale(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    run = api.create_run(small_dataset_path, "stale", workspace=tmp_path)
    api.qc(run)
    api.normalise(run)
    api.features(run, api.FeaturesParams(n_top_genes=200))
    api.pca(run, api.PcaParams(n_comps=10))
    api.neighbours(run, api.NeighboursParams(n_pcs=10))
    api.clustering(run, api.ClusteringParams(resolutions=(0.5,)))
    api.markers(run, MarkersParams(group_column="leiden_r0.5"))
    assert "clustering" in run.record("markers").inputs
    api.clustering(run, api.ClusteringParams(resolutions=(0.5,)))
    assert run.status("markers") == "stale"


def test_ranking_puts_the_best_first(run: AnalysisRun) -> None:
    table = api.marker_table(run, run.data("markers", "facts")["groups"][0])
    assert ranked(table, "cohen", "min")["cohen_min"].is_monotonic_decreasing
    assert ranked(table, "auc", "rank")["auc_rank"].is_monotonic_increasing


def test_there_are_no_p_values(run: AnalysisRun, tmp_path: Path) -> None:
    names = run.data("markers", "facts")["groups"]
    columns = [*api.marker_table(run, names[0]).columns, *StepRecord.model_fields]
    with open_dataset(Path(run.info.dataset_path)) as dataset:
        app = create_app(dataset, "secret", workspace=run.path.parents[1])
        schemas = app.openapi()["components"]["schemas"]
    columns += schemas["MarkerRow"]["properties"]
    shown = run.data("markers", "facts") | run.data("markers", "top")
    for name in [*columns, *shown]:
        parts = name.lower().replace(".", "_").split("_")
        assert not {"p", "pval", "pvalue", "padj", "fdr", "q", "qvalue"} & set(parts)


def test_the_routes_give_the_sorted_table(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    run = api.create_run(small_dataset_path, "first", workspace=tmp_path)
    api.qc(run)
    api.normalise(run)
    api.markers(run, MarkersParams(group_column="cluster"))
    group = run.data("markers", "facts")["groups"][1]
    table = ranked(api.marker_table(run, group), "cohen", "median")
    dataset = open_dataset(small_dataset_path)
    app = create_app(dataset, "secret", workspace=tmp_path)
    with TestClient(app, headers={"Authorization": "Bearer secret"}) as client:
        query = {"group": group, "effect": "cohen", "summary": "median"}
        rows = client.get("/api/runs/first/markers", params={**query, "limit": 7})
        assert [row["gene"] for row in rows.json()] == list(table["gene"][:7])
        assert rows.json()[0]["cohen"] == pytest.approx(table["cohen_median"].iloc[0])
        text = client.get("/api/runs/first/markers.csv", params=query)
        assert text.headers["content-type"].startswith("text/csv")
        lines = text.text.splitlines()
        assert lines[0].startswith(f"# Group {group} of cluster, run first,")
        assert len(lines) == len(table) + 2 and lines[1].startswith("gene,average_self")
        missing = client.get("/api/runs/first/markers", params={"group": "none"})
        assert missing.status_code == 404
    dataset.close()

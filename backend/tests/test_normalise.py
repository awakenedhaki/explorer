"""Tests of normalisation and feature selection, against scanpy."""

import subprocess
import sys
from collections.abc import Callable
from itertools import count
from pathlib import Path
from typing import Any

import anndata as ad
import numpy as np
import pytest
import scanpy as sc
import scipy.sparse as sp

from tessellum.data.dataset import open_dataset
from tessellum.workflow import api
from tessellum.workflow.run import AnalysisRun, StepRecord
from tessellum.workflow.step import MEMORY_BUDGET
from tessellum.workflow.steps import features as features_step
from tessellum.workflow.steps.normalise import log_normalised_blocks

ROOT = Path(__file__).resolve().parents[2]
LARGE = ROOT / "benchmarks" / "fixtures" / "large.tessellum.zarr"

type MakeRun = Callable[..., AnalysisRun]


@pytest.fixture(scope="module")
def checked(
    small_dataset_path: Path, tmp_path_factory: pytest.TempPathFactory
) -> AnalysisRun:
    """A run of the small fixture, with some cells and genes left out."""
    folder = tmp_path_factory.mktemp("runs")
    run = api.create_run(small_dataset_path, "r", workspace=folder)
    api.qc(run, api.QcParams(sample_column="sample", mads=2, min_cells=20))
    return run


@pytest.fixture(scope="module")
def counts(small_dataset_path: Path, checked: AnalysisRun) -> ad.AnnData:
    """What scanpy is given: the passing cells and genes, in double precision."""
    data = ad.read_h5ad(small_dataset_path)
    cells = checked.mask("qc", "qc_pass")
    genes = checked.mask("qc", "gene_pass", "var")
    assert not cells.all()
    assert not genes.all()
    data = data[cells, genes].copy()
    data.X = data.X.astype(np.float64)
    return data


@pytest.fixture(scope="module")
def logged(counts: ad.AnnData) -> ad.AnnData:
    data = counts.copy()
    sc.pp.normalize_total(data)
    sc.pp.log1p(data)
    return data


@pytest.fixture
def make_run(tmp_path: Path) -> MakeRun:
    number = count()

    def make(x: np.ndarray, names: list[str] | None = None, **obs: Any) -> AnalysisRun:
        data = ad.AnnData(sp.csr_matrix(x.astype(np.float32)), obs=obs)
        data.obs_names = [f"c{i}" for i in range(len(x))]
        data.var_names = names or [f"g{i}" for i in range(x.shape[1])]
        data.write_h5ad(tmp_path / "made.h5ad")
        workspace = tmp_path / f"runs-{next(number)}"
        run = api.create_run(tmp_path / "made.h5ad", "r", workspace=workspace)
        api.qc(run, api.QcParams(method="fixed", min_cells=0))
        return run

    return make


def values(run: AnalysisRun, step: str, name: str, kind: Any = "var") -> np.ndarray:
    found = run.column(step, name, kind).values
    assert found is not None
    return found


def flags(record: StepRecord) -> set[str]:
    return {flag.code for flag in record.flags}


@pytest.mark.parametrize("target", [None, 10_000.0])
def test_log_normalised_values_match_scanpy(
    target: float | None, checked: AnalysisRun, counts: ad.AnnData, tmp_path: Path
) -> None:
    api.normalise(checked, api.NormaliseParams(target_sum=target))
    theirs = counts.copy()
    sc.pp.normalize_total(theirs, target_sum=target, key_added="factor")
    sc.pp.log1p(theirs)
    cells = checked.mask("qc", "qc_pass")
    genes = checked.mask("qc", "gene_pass", "var")
    factors = values(checked, "normalise", "size_factor", "obs")
    total = np.asarray(counts.X.sum(axis=1)).ravel()
    np.testing.assert_allclose(
        factors[cells], total / (target or np.median(total)), rtol=1e-6
    )
    assert np.isnan(factors[~cells]).all()

    with open_dataset(checked.info.dataset_path) as dataset:
        ours = np.zeros((dataset.n_obs, dataset.n_vars))
        for _, block in log_normalised_blocks(dataset, checked, 100_000):
            ours[block.cells, block.genes] = block.values
    assert not ours[~cells].any()
    assert not ours[:, ~genes].any()
    np.testing.assert_allclose(ours[np.ix_(cells, genes)], theirs.X.toarray(), 1e-6)


@pytest.mark.parametrize(("theta", "clip"), [(100.0, None), (10.0, 5.0)])
def test_residuals_match_scanpy(
    theta: float, clip: float | None, checked: AnalysisRun, counts: ad.AnnData
) -> None:
    record = api.normalise(
        checked,
        api.NormaliseParams(method="pearson_residuals", theta=theta, clip=clip),
    )
    theirs = counts.copy()
    theirs.X = theirs.X.toarray()
    sc.experimental.pp.normalize_pearson_residuals(theirs, theta=theta, clip=clip)
    genes = checked.mask("qc", "gene_pass", "var")
    ours = values(checked, "normalise", "residual_variance")
    np.testing.assert_allclose(ours[genes], theirs.X.var(axis=0), rtol=1e-5)
    assert np.isnan(ours[~genes]).all()
    # Size factors are there whichever method is chosen.
    assert np.isfinite(values(checked, "normalise", "size_factor", "obs")).any()
    facts = checked.data("normalise", "facts")
    assert facts["clip"] == pytest.approx(clip or np.sqrt(counts.n_obs))
    assert record.parameters["method"] == "pearson_residuals"


@pytest.mark.parametrize("batch", [None, "sample"])
@pytest.mark.parametrize("n_top", [50, 500])
@pytest.mark.parametrize("flavour", ["seurat", "pearson_residuals"])
def test_selected_genes_match_scanpy(
    flavour: str,
    n_top: int,
    batch: str | None,
    checked: AnalysisRun,
    counts: ad.AnnData,
    logged: ad.AnnData,
) -> None:
    api.normalise(checked)
    given = {"flavour": flavour, "n_top_genes": n_top, "batch_key": batch}
    api.run_step(checked, "features", given)
    if flavour == "seurat":
        theirs = logged.copy()
        sc.pp.highly_variable_genes(theirs, n_top_genes=n_top, batch_key=batch)
        score = theirs.var["dispersions_norm"]
        mean = theirs.var["means"]
    else:
        theirs = counts.copy()
        sc.experimental.pp.highly_variable_genes(
            theirs, flavor="pearson_residuals", n_top_genes=n_top, batch_key=batch
        )
        score = theirs.var["residual_variances"]
        mean = theirs.var["means"]
    genes = checked.mask("qc", "gene_pass", "var")
    chosen = checked.mask("features", "highly_variable", "var")
    np.testing.assert_array_equal(chosen[genes], theirs.var["highly_variable"])
    assert not chosen[~genes].any()
    ours = values(checked, "features", "score")[genes]
    np.testing.assert_allclose(ours, score, rtol=1e-4, atol=1e-6)
    ours = values(checked, "features", "mean")[genes]
    np.testing.assert_allclose(ours, mean, rtol=1e-5)
    if batch:
        ours = values(checked, "features", "n_batches")[genes]
        np.testing.assert_array_equal(ours, theirs.var["highly_variable_nbatches"])


@pytest.mark.parametrize("flavour", ["seurat", "pearson_residuals"])
def test_uneven_batches_match_scanpy(flavour: str, make_run: MakeRun) -> None:
    rng = np.random.default_rng(1)
    rate = rng.gamma(1, 2, 120)
    x = rng.poisson(rate * rng.gamma(2, 0.5, (400, 120)))
    batch = np.array(["b"] * 330 + ["a"] * 70)
    x[batch == "a", :10] = 0  # genes that one batch lacks
    x[:, 119] = 0
    run = make_run(x, batch=batch)
    api.normalise(run)
    given = {"flavour": flavour, "n_top_genes": 30, "batch_key": "batch"}
    api.run_step(run, "features", given)
    data = ad.AnnData(sp.csr_matrix(x.astype(np.float64)), obs={"batch": batch})
    if flavour == "seurat":
        sc.pp.normalize_total(data)
        sc.pp.log1p(data)
        sc.pp.highly_variable_genes(data, n_top_genes=30, batch_key="batch")
    else:
        sc.experimental.pp.highly_variable_genes(
            data, flavor="pearson_residuals", n_top_genes=30, batch_key="batch"
        )
    chosen = run.mask("features", "highly_variable", "var")
    np.testing.assert_array_equal(chosen, data.var["highly_variable"])


def test_the_diagnostics_describe_the_passing_cells(
    checked: AnalysisRun, counts: ad.AnnData
) -> None:
    api.normalise(checked, api.NormaliseParams(method="pearson_residuals"))
    sizes = checked.data("normalise", "size_factors")
    per_sample = counts.obs["sample"].value_counts()
    names = checked.data("normalise", "samples")
    assert [sum(c) for c in sizes["counts"]] == [per_sample[name] for name in names]
    assert sum(checked.data("normalise", "density")["cells"]) == counts.n_obs
    api.features(checked, api.FeaturesParams(n_top_genes=100))
    genes = checked.data("features", "genes")
    assert sum(genes["selected"]) == checked.data("features", "facts")["selected"]
    top = checked.data("features", "top")
    assert len(top["gene"]) == 20
    assert top["score"] == sorted(top["score"], reverse=True)
    assert top["score"][0] == max(genes["score"])


def test_technical_genes_are_flagged(make_run: MakeRun) -> None:
    rng = np.random.default_rng(0)
    x = rng.poisson(5, (200, 40))
    x[:100, :4] *= 20
    names = [f"MT-{i}" for i in range(4)] + [f"g{i}" for i in range(36)]
    run = make_run(x, names)
    api.normalise(run)
    params = api.FeaturesParams(flavour="pearson_residuals", n_top_genes=10)
    assert "technical_genes" in flags(api.features(run, params))
    run = make_run(x, [f"g{i}" for i in range(40)])
    api.normalise(run)
    assert flags(api.features(run, params)) == set()


def test_asking_for_too_many_genes_takes_all(make_run: MakeRun) -> None:
    run = make_run(np.random.default_rng(0).poisson(5, (50, 30)))
    api.normalise(run)
    assert flags(api.features(run)) == {"fewer_genes"}
    assert run.mask("features", "highly_variable", "var").all()


def test_a_passing_cell_without_counts_is_flagged(make_run: MakeRun) -> None:
    x = np.random.default_rng(0).poisson(5, (50, 30))
    x[0] = 0
    run = make_run(x)
    record = api.normalise(run, api.NormaliseParams(method="pearson_residuals"))
    assert flags(record) == {"empty_cells"}
    assert values(run, "normalise", "size_factor", "obs")[0] == 0
    api.features(run)


def test_impossible_choices_are_explained(make_run: MakeRun) -> None:
    x = np.random.default_rng(0).poisson(5, (50, 30))
    run = make_run(x, batch=["a"] * 49 + ["b"])
    with pytest.raises(ValueError, match="normalise"):
        api.features(run)
    api.normalise(run)
    with pytest.raises(ValueError, match="b: only one cell"):
        api.features(run, api.FeaturesParams(batch_key="batch"))
    api.qc(run, api.QcParams(method="fixed", bounds=api.Bounds(counts_min=10**6)))
    with pytest.raises(ValueError, match="no cells or no genes passed"):
        api.normalise(run)


def test_genes_that_do_not_vary_are_refused(make_run: MakeRun) -> None:
    run = make_run(np.full((20, 5), 3))
    api.normalise(run)
    with pytest.raises(ValueError, match="no gene varies"):
        api.features(run)


def test_both_steps_give_the_same_with_little_memory(checked: AnalysisRun) -> None:
    found = []
    for budget in (2**32, 2**20):
        for name, params in (
            ("normalise", {"method": "pearson_residuals"}),
            ("features", {"flavour": "pearson_residuals"}),
        ):
            api.run_step(checked, name, params, memory_budget_bytes=budget)
        found.append(values(checked, "features", "score"))
    np.testing.assert_allclose(*found, rtol=1e-6)


def test_the_steps_are_in_order_and_not_random() -> None:
    assert not features_step.FEATURES.random
    assert features_step.FEATURES.depends_on == ("qc", "normalise")


PROBE = """
import sys
from benchmarks.run import peak_rss_bytes
from tessellum.workflow import api
if __name__ == "__main__":
    run = api.create_run(sys.argv[1], "r", workspace=sys.argv[2])
    api.qc(run, api.QcParams(sample_column="sample"))
    api.normalise(run, api.NormaliseParams(method="pearson_residuals"))
    api.features(run)
    api.features(run, api.FeaturesParams(flavour="pearson_residuals"))
    api.pca(run)
    api.normalise(run)
    api.features(run)
    api.pca(run)
    print(peak_rss_bytes())
"""


@pytest.mark.slow
@pytest.mark.skipif(not LARGE.exists(), reason="prepare the large fixture first")
def test_a_million_cells_stay_within_the_memory_budget(tmp_path: Path) -> None:
    result = subprocess.run(
        [sys.executable, "-c", PROBE, str(LARGE), str(tmp_path)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    peak = int(result.stdout.strip().splitlines()[-1])
    assert peak < MEMORY_BUDGET, f"peak {peak / 2**30:.2f} GiB"

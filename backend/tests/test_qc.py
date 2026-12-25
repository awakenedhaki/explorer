"""Tests of the quality control step."""

from collections.abc import Callable
from pathlib import Path
from typing import Any

import anndata as ad
import numpy as np
import pytest
import scanpy as sc
import scipy.sparse as sp

from tessellum.data.dataset import open_dataset
from tessellum.data.store import write_store
from tessellum.workflow import api
from tessellum.workflow.overlay import OverlayDataset
from tessellum.workflow.run import AnalysisRun, StepRecord
from tessellum.workflow.steps.qc import QC

GENES = ["MT-A", "RPS1", *(f"g{i}" for i in range(28))]
METRICS = {
    "total_counts": "total_counts",
    "n_genes": "n_genes_by_counts",
    "percent_mt": "pct_counts_mt",
    "percent_ribo": "pct_counts_ribo",
}

type MakeRun = Callable[..., AnalysisRun]


@pytest.fixture(scope="module")
def small(small_dataset_path: Path) -> ad.AnnData:
    data = ad.read_h5ad(small_dataset_path)
    data.X = data.X.astype(np.float64)
    data.var["mt"] = data.var_names.str.startswith("MT-")
    data.var["ribo"] = data.var_names.str.match("^(RPS|RPL)")
    sc.pp.calculate_qc_metrics(
        data, qc_vars=["mt", "ribo"], percent_top=None, inplace=True
    )
    return data


@pytest.fixture
def make_run(tmp_path: Path) -> MakeRun:
    def make(x: np.ndarray, **options: Any) -> AnalysisRun:
        data = ad.AnnData(sp.csr_matrix(x.astype(np.float32)), **options)
        data.var_names = GENES[: x.shape[1]]
        data.obs_names = [f"c{i}" for i in range(len(x))]
        data.write_h5ad(tmp_path / "made.h5ad")
        return api.create_run(tmp_path / "made.h5ad", "r", workspace=tmp_path / "runs")

    return make


def two_samples(poor: int = 0) -> tuple[np.ndarray, dict[str, Any]]:
    """Two samples of 200 cells, ``b`` ten times deeper; some of ``b`` nearly empty."""
    rng = np.random.default_rng(0)
    x = rng.poisson(5, (400, len(GENES)))
    x[200:] = rng.poisson(50, (200, len(GENES)))
    x[200 : 200 + poor] = 0
    x[200 : 200 + poor, 2] = 1
    return x, {"obs": {"sample": ["a"] * 200 + ["b"] * 200}}


def obs(run: AnalysisRun, name: str) -> np.ndarray:
    column = run.column("qc", name)
    if column.codes is not None:
        return np.array([column.categories[c] == "True" for c in column.codes])
    assert column.values is not None
    return column.values


def codes(record: StepRecord) -> set[str]:
    return {flag.code for flag in record.flags}


def expected_failures(data: ad.AnnData, mads: float) -> dict[str, np.ndarray]:
    """Return who fails, calculated with pandas from scanpy's metrics."""
    found = {}
    for reason, values, sign in (
        ("low_counts", np.log10(data.obs["total_counts"].astype(float)), -1),
        ("low_genes", np.log10(data.obs["n_genes_by_counts"].astype(float)), -1),
        ("high_mt", data.obs["pct_counts_mt"].astype(float), 1),
    ):
        groups = values.groupby(data.obs["sample"], observed=True)
        distance = values - groups.transform("median")
        spread = distance.abs().groupby(data.obs["sample"], observed=True)
        width = mads * 1.4826 * spread.transform("median")
        found[reason] = (sign * distance > width).to_numpy()
    return found


@pytest.mark.parametrize("storage", ["h5ad", "csc", "dense", "store"])
def test_metrics_and_thresholds_match_scanpy_and_pandas(
    storage: str, small: ad.AnnData, small_dataset_path: Path, tmp_path: Path
) -> None:
    path = small_dataset_path
    if storage == "store":
        with open_dataset(small_dataset_path) as source:
            path = write_store(source, tmp_path / "small.tessellum.zarr")  # type: ignore[arg-type]
    elif storage != "h5ad":
        copy = ad.read_h5ad(small_dataset_path)
        copy.X = copy.X.tocsc() if storage == "csc" else copy.X.toarray()
        path = tmp_path / "copy.h5ad"
        copy.write_h5ad(path)
    run = api.create_run(path, "r", workspace=tmp_path / "runs")
    api.qc(run, api.QcParams(sample_column="sample", mads=2, ribosomal=True))

    for ours, theirs in METRICS.items():
        np.testing.assert_allclose(obs(run, ours), small.obs[theirs], rtol=1e-5)
    failures = expected_failures(small, 2)
    for reason, fails in failures.items():
        assert fails.any(), reason
        np.testing.assert_array_equal(obs(run, f"qc_fail_{reason}"), fails)
    passes = ~np.logical_or.reduce(list(failures.values()))
    np.testing.assert_array_equal(obs(run, "qc_pass"), passes)

    n_cells = np.asarray((small.X[passes] > 0).sum(axis=0)).ravel()
    np.testing.assert_array_equal(run.column("qc", "n_cells", "var").values, n_cells)


def test_a_small_memory_budget_gives_the_same_result(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    passes = []
    for name, budget in (("large", 2**32), ("tiny", 2**20)):
        run = api.create_run(small_dataset_path, name, workspace=tmp_path)
        api.run_step(run, "qc", {}, memory_budget_bytes=budget)
        passes.append(obs(run, "total_counts"))
    np.testing.assert_array_equal(*passes)


def test_each_sample_has_its_own_thresholds(make_run: MakeRun) -> None:
    x, options = two_samples()
    run = make_run(x, **options)
    api.qc(run, api.QcParams(sample_column="sample"))
    low = run.data("qc", "histograms")[0]["lower"]
    assert low[1] > 5 * low[0]
    record = api.qc(run)
    assert len(run.data("qc", "histograms")[0]["lower"]) == 1
    assert "one_sample" in codes(record)


def test_a_poor_sample_is_flagged(make_run: MakeRun) -> None:
    x, options = two_samples(poor=80)
    run = make_run(x, **options)
    record = api.qc(run, api.QcParams(sample_column="sample"))
    assert obs(run, "qc_pass")[200:280].sum() == 0
    [flag] = [flag for flag in record.flags if flag.code == "high_loss"]
    assert "b (" in flag.message
    assert "a (" not in flag.message
    removed = run.data("qc", "removed")
    assert removed["cells"] == [200, 200]
    assert removed["removed"][1] >= 80


def test_an_ordinary_sample_is_not_flagged(make_run: MakeRun) -> None:
    x, options = two_samples()
    record = api.qc(make_run(x, **options), api.QcParams(sample_column="sample"))
    assert codes(record) == set()


def test_excluded_cells_can_be_restored(make_run: MakeRun) -> None:
    x, options = two_samples(poor=80)
    run = make_run(x, **options)
    kept = api.cell_set(run, "rare cells", np.arange(195, 205))
    api.qc(run, api.QcParams(sample_column="sample", force_keep=kept))
    assert obs(run, "qc_pass")[195:205].all()
    assert not obs(run, "qc_pass")[205:280].any()
    assert obs(run, "qc_fail_low_counts")[200:205].all()  # the reason stays
    facts = run.data("qc", "facts")["force_keep"]
    assert (facts["name"], facts["cells"]) == ("rare cells", 10)
    assert facts["restored"] >= 5

    # Or with other thresholds.
    api.qc(run, api.QcParams(method="fixed"))
    assert obs(run, "qc_pass").all()


def test_fixed_limits_are_inclusive(make_run: MakeRun) -> None:
    x = np.zeros((4, 3))
    x[:, 1] = [1, 2, 3, 4]
    run = make_run(x)
    bounds = {"counts_min": 2, "counts_max": 3}
    api.run_step(run, "qc", {"method": "fixed", "bounds": bounds})
    np.testing.assert_array_equal(obs(run, "qc_pass"), [False, True, True, False])
    names = {c.name for c in run.columns("qc") if c.name.startswith("qc_fail")}
    assert names == {"qc_fail_low_counts", "qc_fail_high_counts"}


@pytest.mark.parametrize("count", [3, 7, 1000, 12345])
def test_a_cell_at_the_median_of_identical_cells_passes(
    count: int, make_run: MakeRun
) -> None:
    run = make_run(np.full((9, 3), count))
    api.qc(run)
    assert obs(run, "qc_pass").all()


def test_a_cell_without_counts_fails_and_has_no_percentage(make_run: MakeRun) -> None:
    x, options = two_samples()
    x[0] = 0
    run = make_run(x, **options)
    api.qc(run)
    assert np.isnan(obs(run, "percent_mt")[0])
    assert obs(run, "qc_fail_low_counts")[0]
    assert not obs(run, "qc_fail_high_mt")[0]


def test_a_dataset_without_counts_has_no_density(make_run: MakeRun) -> None:
    run = make_run(np.zeros((5, 3)))
    api.qc(run, api.QcParams(method="fixed"))
    assert run.data("qc", "density") is None
    assert obs(run, "qc_pass").all()


def test_mostly_empty_samples_are_refused(make_run: MakeRun) -> None:
    x, options = two_samples()
    x[:150] = 0
    with pytest.raises(ValueError, match="a: at least half of its cells"):
        api.qc(make_run(x, **options), api.QcParams(sample_column="sample"))


def test_genes_in_too_few_passing_cells_fail(make_run: MakeRun) -> None:
    x = np.full((10, 4), 5)
    x[:, 1] = [1, 1, 0, 0, 0, 0, 0, 0, 0, 0]
    x[:, 2] = [1, 1, 1, 0, 0, 0, 0, 0, 0, 0]
    run = make_run(x)
    api.qc(run, api.QcParams(method="fixed"))
    passed = run.column("qc", "gene_pass", "var")
    assert passed.codes is not None
    found = [passed.categories[c] for c in passed.codes]
    assert found == ["True", "False", "True", "True"]


def test_other_layers_and_normalised_values(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    run = api.create_run(small_dataset_path, "r", workspace=tmp_path)
    with pytest.raises(ValueError, match="normalised does not hold raw counts"):
        api.qc(run, api.QcParams(layer="normalised"))
    assert run.steps() == []


def test_a_gene_list_replaces_the_expression(make_run: MakeRun, tmp_path: Path) -> None:
    x, options = two_samples()
    run = make_run(x, **options)
    (tmp_path / "mt.csv").write_text("gene\ng0\ng1\nabsent\n")
    listed = api.GeneList(file=api.add_table(run, tmp_path / "mt.csv"), column="gene")
    record = api.qc(run, api.QcParams(mt_list=listed))
    expected = 100 * x[:, 2:4].sum(axis=1) / x.sum(axis=1)
    np.testing.assert_allclose(obs(run, "percent_mt"), expected, rtol=1e-5)
    assert "mt_genes_missing" in codes(record)
    assert "no_mt_genes" in codes(api.qc(run, api.QcParams(mt_pattern="^none")))
    with pytest.raises(ValueError, match="not a regular expression"):
        api.qc(run, api.QcParams(mt_pattern="("))


def test_the_density_covers_every_cell(small: ad.AnnData, tmp_path: Path) -> None:
    small_path = tmp_path / "s.h5ad"
    ad.AnnData(small.X, small.obs[["sample"]], small.var[[]]).write_h5ad(small_path)
    run = api.create_run(small_path, "r", workspace=tmp_path / "runs")
    api.qc(run)
    density = run.data("qc", "density")
    assert sum(density["cells"]) == small.n_obs
    assert max(density["x"]) == max(density["y"]) == density["bins"] - 1

    def bins(values: np.ndarray) -> np.ndarray:
        x = np.log10(1 + values.astype(float))
        edges = np.linspace(x.min(), x.max(), density["bins"] + 1)
        return np.clip(np.digitize(x, edges) - 1, 0, density["bins"] - 1)

    x = bins(small.obs["total_counts"].to_numpy())
    y = bins(small.obs["n_genes_by_counts"].to_numpy())
    fullest = int(np.argmax(density["cells"]))
    here = (x == density["x"][fullest]) & (y == density["y"][fullest])
    median = np.median(small.obs["pct_counts_mt"].to_numpy()[here])
    assert density["percent_mt"][fullest] == pytest.approx(median, abs=2e-3)
    for histogram in run.data("qc", "histograms"):
        assert np.sum(histogram["counts"]) == small.n_obs


def test_samples_from_the_metadata_step_are_an_input(
    make_run: MakeRun, tmp_path: Path
) -> None:
    x, _ = two_samples()
    run = make_run(x)
    rows = [f"c{i},{'a' if i < 200 else 'b'}" for i in range(400)]
    (tmp_path / "cells.csv").write_text("\n".join(["cell,sample", *rows]))
    cells = api.CellTable(
        file=api.add_table(run, tmp_path / "cells.csv"),
        key="cell",
        sample_column="sample",
    )
    api.sample_metadata(run, cells=cells)
    with open_dataset(tmp_path / "made.h5ad") as source:
        view = OverlayDataset(source, run)
        [column] = [c.name for c in view.obs_columns() if "sample" in c.name]
    record = api.qc(run, api.QcParams(sample_column=column))
    assert run.data("qc", "samples") == ["a", "b"]
    assert list(record.inputs) == ["sample_metadata"]
    assert run.status("qc") == "done"

    api.qc(run)  # which reads no other step
    assert list(run.record("qc").inputs) == []

    api.qc(run, api.QcParams(sample_column=column))
    (tmp_path / "other.csv").write_text("\n".join(["cell,sample", *rows[::-1]]))
    changed = api.add_table(run, tmp_path / "other.csv")
    api.sample_metadata(run, cells=cells.model_copy(update={"file": changed}))
    assert run.status("qc") == "stale"

    with pytest.raises(KeyError):  # its own output
        api.qc(run, api.QcParams(sample_column="qc_pass"))


def test_the_step_is_not_random() -> None:
    assert not QC.random

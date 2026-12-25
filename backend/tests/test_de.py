"""Tests of pseudobulk differential expression, against pandas and PyDESeq2."""

from pathlib import Path
from typing import Any

import anndata as ad
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from pydeseq2.dds import DeseqDataSet
from pydeseq2.ds import DeseqStats

from tessellum.data.dataset import open_dataset
from tessellum.server.app import create_app
from tessellum.workflow import api
from tessellum.workflow import pseudobulk as pb
from tessellum.workflow import pvalues as pv
from tessellum.workflow.matrix import passing, passing_blocks
from tessellum.workflow.run import AnalysisRun

COLUMNS = {
    "group_column": "cluster",
    "sample_column": "sample",
    "condition_column": "condition",
    "reference": "control",
    "test": "treated",
}


def params(**changes: Any) -> api.DeParams:
    return api.DeParams(**{**COLUMNS, **changes})


@pytest.fixture(scope="module")
def run(
    small_dataset_path: Path, tmp_path_factory: pytest.TempPathFactory
) -> AnalysisRun:
    folder = tmp_path_factory.mktemp("runs")
    found = api.create_run(small_dataset_path, "de", workspace=folder)
    api.qc(found, api.QcParams(sample_column="sample", mads=3))
    api.de(found, params())
    return found


def altered(tmp_path: Path, source: Path, **columns: Any) -> AnalysisRun:
    """Return a run of the small fixture with other cell columns."""
    data = ad.read_h5ad(source)
    for name, values in columns.items():
        data.obs[name] = values(data.obs) if callable(values) else values
    path = tmp_path / "altered.h5ad"
    data.write_h5ad(path)
    run = api.create_run(path, "altered", workspace=tmp_path)
    api.qc(run)
    return run


def group_of(run: AnalysisRun, name: str) -> dict[str, Any]:
    [found] = [g for g in run.data("de", "groups") if g["name"] == name]
    return dict(found)


def codes(run: AnalysisRun) -> list[str]:
    return [flag.code for flag in run.record("de").flags]


# Aggregation ------------------------------------------------------------------


def pandas_sums(run: AnalysisRun, cluster: str) -> pd.DataFrame:
    """Add up counts with a group-by on a dense copy, samples by genes."""
    data = ad.read_h5ad(run.info.dataset_path)
    data = data[run.mask("qc", "qc_pass"), run.mask("qc", "gene_pass", "var")]
    dense = data[data.obs["cluster"] == cluster].to_df()
    samples = data.obs["sample"][data.obs["cluster"] == cluster].astype(str)
    return dense.groupby(samples).sum()


def test_sums_equal_a_pandas_group_by(run: AnalysisRun) -> None:
    data = ad.read_h5ad(run.info.dataset_path)
    clusters = data.obs["cluster"].cat
    samples = data.obs["sample"].cat
    n = len(samples.categories)
    place = clusters.codes.to_numpy().astype(int) * n + samples.codes.to_numpy()
    with open_dataset(Path(run.info.dataset_path)) as dataset:
        blocks = [b for _, b in passing_blocks(dataset, passing(run), 50_000)]
    assert len(blocks) > 3
    total = n * len(clusters.categories)
    found = pb.sum_counts(iter(blocks), place, total, data.n_vars)
    assert found.dtype == np.int64
    genes = run.mask("qc", "gene_pass", "var")
    for i, cluster in enumerate(clusters.categories):
        expected = pandas_sums(run, cluster)
        np.testing.assert_array_equal(found[i * n : (i + 1) * n][:, genes], expected)


# The test ---------------------------------------------------------------------


def direct(
    run: AnalysisRun, cluster: str, design: str = "~condition", **covariate: Any
) -> tuple[pd.DataFrame, Any]:
    """Run PyDESeq2 as its documentation shows, on the group-by sums."""
    counts = pandas_sums(run, cluster).astype(int)
    counts = counts.loc[:, counts.sum() > 0]
    metadata = pd.DataFrame(
        {"condition": ["control"] * 3 + ["treated"] * 3, **covariate},
        index=counts.index,
    )
    data = DeseqDataSet(counts=counts, metadata=metadata, design=design, quiet=True)
    data.deseq2()
    stats = DeseqStats(data, contrast=["condition", "treated", "control"], quiet=True)
    stats.summary()
    return stats.results_df, data


def assert_same(ours: pd.DataFrame, theirs: pd.DataFrame) -> None:
    ours = ours.set_index("gene").loc[theirs.index]
    np.testing.assert_allclose(ours, theirs, rtol=1e-10, equal_nan=True)


@pytest.mark.parametrize("cluster", ["c0", "c2"])
def test_results_equal_pydeseq2(run: AnalysisRun, cluster: str) -> None:
    results, data = direct(run, cluster)
    assert_same(api.de_table(run, cluster), results)
    ours = run.array("de", "dispersions")
    names = [group["name"] for group in run.data("de", "groups")]
    ours = ours[names.index(cluster)][2]
    np.testing.assert_allclose(
        ours[~np.isnan(ours)], data.var["dispersions"].dropna(), rtol=1e-10
    )


def test_the_planted_genes_are_found_in_their_cluster(run: AnalysisRun) -> None:
    planted = ad.read_h5ad(run.info.dataset_path).uns["fixture"]
    table = api.de_table(run, planted["de_cluster"]).set_index("gene")
    found = table[table["p_adjusted"] < 0.05]["log2_fold_change"]
    # Those with few counts cannot be found with 3 samples a side.
    enough = set(table.index[table["base_mean"] >= 20])
    up, down = set(planted["de_genes_up"]), set(planted["de_genes_down"])
    missed = (up & enough) - set(found.index[found > 0])
    missed |= (down & enough) - set(found.index[found < 0])
    assert len(missed) <= 1 and len(found) >= 20
    assert len(set(found.index) - up - down) < 0.1 * len(found)
    change = table["log2_fold_change"].loc[sorted((up | down) & enough)].abs()
    assert change.median() == pytest.approx(np.log2(3), abs=0.15)
    group = group_of(run, planted["de_cluster"])
    assert (group["higher"], group["lower"]) == ((found > 0).sum(), (found < 0).sum())
    others = [g for g in run.data("de", "groups") if g["name"] != planted["de_cluster"]]
    assert max(g["higher"] + g["lower"] for g in others) < 10


def test_a_covariate_equals_pydeseq2(small_dataset_path: Path, tmp_path: Path) -> None:
    batch = dict(zip(["s1", "s2", "s3", "s4", "s5", "s6"], "xyxyxy", strict=True))
    age = dict(zip(batch, [30.0, 41, 52, 33, 47, 60], strict=True))
    run = altered(
        tmp_path,
        small_dataset_path,
        batch=lambda obs: obs["sample"].astype(str).map(batch),
        batch_number=lambda obs: obs["sample"].astype(str).map(batch).eq("y") * 1.0,
        age=lambda obs: obs["sample"].astype(str).map(age),
    )
    api.de(run, params(groups=("c2",), covariate_column="batch"))
    results, _ = direct(run, "c2", "~batch + condition", batch=list(batch.values()))
    assert_same(api.de_table(run, "c2"), results)
    assert run.data("de", "facts")["design"] == "~ batch + condition"
    # A batch that is a number is still categories, unless said otherwise.
    api.de(run, params(groups=("c2",), covariate_column="batch_number"))
    assert_same(api.de_table(run, "c2"), results)
    api.de(run, params(groups=("c2",), covariate_column="age"))
    assert (
        "too few" in group_of(run, "c2")["problem"]
        or "confounded" in (group_of(run, "c2")["problem"])
    )
    number = params(groups=("c2",), covariate_column="age", covariate_type="number")
    api.de(run, number)
    results, _ = direct(run, "c2", "~age + condition", age=list(age.values()))
    assert_same(api.de_table(run, "c2"), results)


def test_shrinking_changes_fold_changes_only(run: AnalysisRun, tmp_path: Path) -> None:
    source = Path(run.info.dataset_path)
    other = api.create_run(source, "shrunk", workspace=tmp_path)
    api.run_step(other, "qc", run.record("qc").parameters)
    api.de(other, params(groups=("c2",), shrink=True))
    ours, plain = api.de_table(other, "c2"), api.de_table(run, "c2")
    np.testing.assert_array_equal(ours["p_value"], plain["p_value"])
    size, before = ours["log2_fold_change"].abs(), plain["log2_fold_change"].abs()
    assert size.sum() < 0.9 * before.sum()


# Replicates and designs -------------------------------------------------------


def test_replicate_rules(run: AnalysisRun, small_dataset_path: Path) -> None:
    def outcome(keep: list[str]) -> tuple[str | None, bool]:
        tested = np.array([name > "s3" for name in keep])
        problem = pb.Design(tested).problem("condition", None)
        return problem, problem is None and min(tested.sum(), (~tested).sum()) == 2

    assert outcome(["s1", "s2", "s3", "s4", "s5", "s6"]) == (None, False)
    assert outcome(["s1", "s2", "s4", "s5", "s6"]) == (None, True)
    problem, _ = outcome(["s1", "s4", "s5", "s6"])
    assert problem is not None and "the reference level has 1 sample with" in problem
    problem, _ = outcome(["s1", "s2", "s3"])
    assert problem is not None and "the test level has no samples" in problem


def test_groups_are_judged_after_small_samples_are_left_out(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    def cluster(obs: pd.DataFrame) -> np.ndarray:
        """Leave 5 cells of s1 in c0, and of s1 and s2 in c1."""
        found = obs["cluster"].astype(str).to_numpy().astype(object)
        for name, samples in (("c0", ["s1"]), ("c1", ["s1", "s2"])):
            for sample in samples:
                at = np.flatnonzero((found == name) & (obs["sample"] == sample))
                found[at[5:]] = "rest"
        return found.astype(str)

    run = altered(tmp_path, small_dataset_path, cluster=cluster)
    record = api.de(run, params(groups=("c0", "c1", "c2")))
    assert group_of(run, "c0")["two_samples"] and group_of(run, "c0")["tested"] > 0
    assert group_of(run, "c0")["used"] == [False, True, True, True, True, True]
    assert "1 sample with enough cells" in group_of(run, "c1")["problem"]
    assert not group_of(run, "c2")["two_samples"]
    flags = {flag.code: flag.message for flag in record.flags}
    assert "c0" in flags["two_samples"] and "c2" not in flags["two_samples"]
    assert flags["not_tested"].startswith("Not tested. c1: the reference level has 1")
    assert "c1 (s1, s2)" in flags["small_samples"]
    with pytest.raises(ValueError, match="was not tested"):
        api.de_table(run, "c1")
    # With the limit lowered, the same samples are used.
    api.de(run, params(groups=("c1",), min_cells=1))
    assert group_of(run, "c1")["problem"] is None


def test_a_confounded_covariate_is_refused(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    run = altered(
        tmp_path,
        small_dataset_path,
        batch=lambda obs: (
            obs["condition"].astype(str).map({"control": "first", "treated": "second"})
        ),
        same="only",
    )
    record = api.de(run, params(groups=("c2",), covariate_column="batch"))
    problem = group_of(run, "c2")["problem"]
    assert "batch is confounded with condition" in problem
    assert "batch is confounded" in record.flags[0].message
    api.de(run, params(groups=("c2",), covariate_column="same"))
    assert "same in every sample" in group_of(run, "c2")["problem"]


def test_columns_that_cannot_be_used_are_refused(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    run = altered(
        tmp_path,
        small_dataset_path,
        paired=lambda obs: np.where(np.arange(len(obs)) % 2, "d1", "d2"),
    )
    for changes, message in (
        ({"sample_column": "paired"}, "cells with different values of condition"),
        ({"covariate_column": "cluster"}, "cells with different values of cluster"),
        ({"test": "control"}, "are the same"),
        ({"test": "missing"}, "no level 'missing'"),
        ({"groups": ("c99",)}, "no group c99"),
        ({"sample_column": None}, "choose the cell columns"),
        ({"covariate_column": "sample"}, "already used"),
    ):
        with pytest.raises(ValueError, match=message):
            api.de(run, params(**changes))


def test_samples_without_a_row_in_the_table_are_left_out(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    run = api.create_run(small_dataset_path, "unmatched", workspace=tmp_path)
    table = tmp_path / "samples.csv"
    table.write_text("id,donor\n" + "".join(f"s{i},d{i}\n" for i in range(1, 6)))
    file = api.add_table(run, table)
    api.sample_metadata(
        run, samples=api.SampleTable(file=file, key="id", dataset_key="sample")
    )
    api.qc(run)
    record = api.de(run, params(groups=("c2",)))
    assert group_of(run, "c2")["samples"] == ["s1", "s2", "s3", "s4", "s5"]
    assert "sample_metadata" in record.inputs
    assert "unmatched_samples" in codes(run)
    api.de(run, params(groups=("c2",), exclude_unmatched=False))
    assert group_of(run, "c2")["samples"][-1] == "s6"


# The p-value histogram --------------------------------------------------------


def uniform(n: int, seed: int = 0) -> np.ndarray:
    return np.random.default_rng(seed).random(n)


def beta(a: float, b: float, n: int) -> np.ndarray:
    return np.random.default_rng(1).beta(a, b, n)


def test_a_sound_design_raises_no_flag(run: AnalysisRun) -> None:
    assert codes(run) == []


def test_the_histogram_leaves_out_genes_with_few_counts(run: AnalysisRun) -> None:
    table, group = api.de_table(run, "c2"), group_of(run, "c2")
    enough = table[table["base_mean"] >= 5]
    assert sum(group["histogram"]) == enough["p_value"].notna().sum()
    assert group["tested"] == table["p_value"].notna().sum() > len(enough)


RISE = np.concatenate([uniform(8000), 1 - 0.05 * uniform(2000, 2)])
SHAPES = {
    "good": (np.concatenate([uniform(9000), beta(0.5, 10, 1000)]), []),
    "all null": (uniform(10_000), []),
    "rise": (RISE, ["p_rise"]),
    "u": (np.concatenate([RISE, 0.05 * uniform(2000, 3)]), ["p_u_shape"]),
    "hump": (np.concatenate([uniform(5000), beta(3, 3, 5000)]), ["p_hump"]),
    "few": (np.append(np.linspace(0, 1, 300), [np.nan] * 900), ["few_genes"]),
}


@pytest.mark.parametrize("shape", SHAPES)
def test_each_bad_shape_raises_its_own_flag(shape: str) -> None:
    values, expected = SHAPES[shape]
    assert pv.findings(pv.histogram(values), pv.Thresholds()) == expected


def test_a_good_histogram_seldom_raises_a_flag() -> None:
    for seed in range(200):
        rng = np.random.default_rng(seed)
        values = np.concatenate([rng.random(9000), rng.beta(0.5, 10, 1000)])
        assert pv.findings(pv.histogram(values), pv.Thresholds()) == []


def test_thresholds_are_parameters_and_flags_carry_the_caveat(
    run: AnalysisRun, tmp_path: Path
) -> None:
    source = Path(run.info.dataset_path)
    other = api.create_run(source, "strict", workspace=tmp_path)
    api.run_step(other, "qc", run.record("qc").parameters)
    strict = api.HistogramChecks(rise=0.01, hump=0.01, few_genes=10**6)
    record = api.de(other, params(groups=("c2",), checks=strict))
    flags = [flag for flag in record.flags if flag.code in pv.MEANINGS]
    assert {flag.code for flag in flags} == {"p_u_shape", "p_hump", "few_genes"}
    for flag in flags:
        assert flag.level == "warning" and flag.message.endswith(pv.CAVEAT)
    assert record.parameters["checks"]["rise"] == 0.01


# Other diagnostics ------------------------------------------------------------


def test_the_sample_pca_equals_scikit_learns(run: AnalysisRun) -> None:
    from sklearn.decomposition import PCA

    counts = pandas_sums(run, "c2").to_numpy(np.float64)
    logged = np.log2(counts / counts.sum(1, keepdims=True) * 1e6 + 1)
    top = np.argsort(-logged.var(0), kind="stable")[:500]
    theirs = PCA(2, svd_solver="full")
    expected = theirs.fit_transform(logged[:, top])
    found = group_of(run, "c2")["pca"]
    np.testing.assert_allclose(np.abs(found["coordinates"]), np.abs(expected))
    np.testing.assert_allclose(found["explained"], theirs.explained_variance_ratio_)


def test_the_routes_give_the_results(run: AnalysisRun) -> None:
    dataset = open_dataset(Path(run.info.dataset_path))
    app = create_app(dataset, "secret", workspace=run.path.parents[1])
    table = api.de_table(run, "c2")
    with TestClient(app, headers={"Authorization": "Bearer secret"}) as client:
        rows = client.get("/api/runs/de/de", params={"group": "c2", "limit": 5}).json()
        assert [row["gene"] for row in rows] == list(table["gene"][:5])
        assert rows[0]["p_value"] == pytest.approx(table["p_value"].iloc[0])
        genes = client.get("/api/runs/de/de/genes", params={"group": "c2"}).json()
        assert {len(values) for values in genes.values()} == {len(table)}
        first = genes["gene"].index(rows[0]["gene"])
        assert genes["log2_fold_change"][first] == rows[0]["log2_fold_change"]
        text = client.get("/api/runs/de/de.csv", params={"group": "c2"}).text
        head = [line for line in text.splitlines() if line.startswith("#")]
        assert "Design ~ condition, treated against control" in head[1]
        assert "s1 (control, " in head[2] and "s6 (treated, " in head[2]
        assert head[-1].endswith(pv.CAVEAT)
        assert len(text.splitlines()) == len(head) + 1 + len(table)
        missing = client.get("/api/runs/de/de", params={"group": "none"})
        assert missing.status_code == 404
    dataset.close()

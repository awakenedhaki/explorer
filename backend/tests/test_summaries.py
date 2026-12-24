"""Summaries and the exploratory ranking, against pandas, numpy and scipy."""

import threading
import time
from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp
from scipy.stats import mannwhitneyu

from tessellum.data.dataset import open_dataset
from tessellum.data.store import default_output, write_store
from tessellum.jobs import CancelledError, JobContext, JobRunner
from tessellum.summaries import (
    CAVEAT,
    composition,
    expression_summary,
    rank_genes,
)

RNG = np.random.default_rng(11)


@pytest.fixture(scope="module")
def adata(small_dataset_path: Path) -> ad.AnnData:
    """The small fixture in memory, with 30 genes zeroed and 20 negative."""
    data = ad.read_h5ad(small_dataset_path)
    x = data.X.toarray()
    x[:, 5:35] = 0  # all-zero genes
    x[:, 40:60] -= 0.5 * (x[:, 40:60] > 0)  # some values below zero... and
    x[::7, 60:80] = -1.25  # some cells negative where others are zero
    data.X = sp.csr_matrix(x)
    return data


@pytest.fixture(scope="module", params=["csr", "csc", "dense", "store"])
def path(
    request: pytest.FixtureRequest,
    adata: ad.AnnData,
    tmp_path_factory: pytest.TempPathFactory,
) -> Path:
    folder = tmp_path_factory.mktemp(request.param)
    out = folder / "data.h5ad"
    copy = adata.copy()
    if request.param == "csc":
        copy.X = sp.csc_matrix(copy.X)
    elif request.param == "dense":
        copy.X = copy.X.toarray()
    copy.write_h5ad(out)
    if request.param == "store":
        with open_dataset(out) as reader:
            return write_store(reader, default_output(out))
    return out


def selections(n: int) -> tuple[np.ndarray, np.ndarray]:
    cells = RNG.permutation(n)
    return np.sort(cells[:1500]), np.sort(cells[1500:4000])


def test_composition_matches_crosstab(
    adata: ad.AnnData, small_dataset_path: Path
) -> None:
    chosen, _ = selections(adata.n_obs)
    with open_dataset(small_dataset_path) as ds:
        got = composition(ds, chosen, "cluster")
    flag = np.zeros(adata.n_obs, bool)
    flag[chosen] = True
    table = pd.crosstab(adata.obs["cluster"], flag)
    assert got.categories == list(adata.obs["cluster"].cat.categories)
    assert got.selected == table[True].reindex(got.categories, fill_value=0).tolist()
    assert got.total == (table[True] + table[False]).reindex(got.categories).tolist()
    assert got.selected_missing == 0 and got.total_missing == 0


def test_composition_counts_missing(tmp_path: Path, adata: ad.AnnData) -> None:
    copy = adata[:200].copy()
    copy.obs["cluster"] = copy.obs["cluster"].astype(object)
    copy.obs.loc[copy.obs_names[:7], "cluster"] = np.nan
    copy.obs["cluster"] = copy.obs["cluster"].astype("category")
    copy.write_h5ad(tmp_path / "m.h5ad")
    with open_dataset(tmp_path / "m.h5ad") as ds:
        got = composition(ds, np.arange(5), "cluster")
    assert got.selected_missing == 5 and got.total_missing == 7
    assert sum(got.total) == 193


def test_expression_summary_matches_numpy(adata: ad.AnnData, path: Path) -> None:
    genes = [str(g) for g in adata.var_names[[0, 7, 44, 65, 247]]]
    chosen, _ = selections(adata.n_obs)
    with open_dataset(path) as ds:
        got = expression_summary(ds, genes, "cluster", chosen, bins=16)
    x = adata[:, genes].X.toarray().astype(np.float64)
    clusters = adata.obs["cluster"].to_numpy()
    assert got.groups == [
        c for c in adata.obs["cluster"].cat.categories if (clusters[chosen] == c).any()
    ]
    for i, group in enumerate(got.groups):
        rows = chosen[clusters[chosen] == group]
        assert got.n_cells[i] == len(rows)
        np.testing.assert_allclose(got.mean[i], x[rows].mean(axis=0), rtol=1e-6)
        np.testing.assert_allclose(got.fraction[i], (x[rows] > 0).mean(axis=0))
        for j in range(len(genes)):
            counts, _ = np.histogram(x[rows, j], np.asarray(got.edges[j]))
            assert got.counts[i][j] == counts.tolist()
    for j in range(len(genes)):
        assert got.edges[j][0] == pytest.approx(x[chosen, j].min())


def test_ranking_matches_scipy(adata: ad.AnnData, path: Path) -> None:
    a, b = selections(adata.n_obs)
    with open_dataset(path) as ds:
        got = rank_genes(JobContext(), ds, a, b)
    x = adata.X.toarray().astype(np.float64)
    genes = np.r_[
        np.arange(5, 15),
        np.arange(40, 80),
        RNG.choice(adata.n_vars, 150, replace=False),
    ]
    for g in genes:
        xa, xb = x[a, g], x[b, g]
        expected = mannwhitneyu(xa, xb).statistic / (len(xa) * len(xb))
        assert got.auc[g] == pytest.approx(expected, abs=1e-12), g
        assert got.mean_a[g] == pytest.approx(xa.mean(), rel=1e-6, abs=1e-9)
        assert got.mean_b[g] == pytest.approx(xb.mean(), rel=1e-6, abs=1e-9)
        assert got.fraction_a[g] == pytest.approx((xa > 0).mean())
        assert got.fraction_difference[g] == pytest.approx(
            (xa > 0).mean() - (xb > 0).mean()
        )
    assert all(got.auc[g] == 0.5 for g in range(5, 35))  # all-zero genes tie
    assert got.exploratory is True and got.caveat == CAVEAT
    assert not any(k == "p" or "pval" in k or "p_value" in k for k in vars(got))


def test_ranking_against_the_rest(adata: ad.AnnData, small_dataset_path: Path) -> None:
    a, _ = selections(adata.n_obs)
    with open_dataset(small_dataset_path) as ds:
        got = rank_genes(JobContext(), ds, a, None)
    assert got.n_a == len(a) and got.n_b == adata.n_obs - len(a)


def test_ranking_refuses_bad_selections(small_dataset_path: Path) -> None:
    with open_dataset(small_dataset_path) as ds:
        with pytest.raises(ValueError, match="share cells"):
            rank_genes(JobContext(), ds, np.arange(10), np.arange(5, 20))
        with pytest.raises(ValueError, match="at least one cell"):
            rank_genes(JobContext(), ds, np.arange(0), None)
        with pytest.raises(ValueError, match="between 0 and"):
            rank_genes(JobContext(), ds, np.array([ds.n_obs]), None)


def test_ranking_reports_progress_and_stops_when_cancelled(
    small_dataset_path: Path,
) -> None:
    seen: list[float] = []

    class Watching(JobContext):
        def report(self, progress: float, message: str = "") -> None:
            super().report(progress, message)
            seen.append(progress)
            if len(seen) == 2:
                self.cancel_event.set()

    with open_dataset(small_dataset_path) as ds, pytest.raises(CancelledError):
        rank_genes(Watching(), ds, np.arange(100), None)
    assert seen == sorted(seen) and 0 < seen[0] < 1 and len(seen) == 2


def test_runner_states_and_cancel() -> None:
    runner = JobRunner()
    started = threading.Event()

    def slow(ctx: JobContext) -> str:
        started.set()
        for i in range(1000):
            ctx.check()
            ctx.report(i / 1000)
            time.sleep(0.01)
        return "finished"

    def broken(ctx: JobContext) -> None:
        raise ValueError("boom")

    job = runner.submit(slow)
    assert started.wait(2)
    begin = time.perf_counter()
    runner.cancel(job)
    while runner.status(job).state == "running":
        time.sleep(0.01)
    assert runner.status(job).state == "cancelled"
    assert time.perf_counter() - begin < 2

    done = runner.submit(lambda ctx: 42)
    failed = runner.submit(broken)
    for _ in range(200):
        if (
            runner.status(done).state == "done"
            and runner.status(failed).state == "failed"
        ):
            break
        time.sleep(0.01)
    assert runner.status(done).result == 42
    assert runner.status(failed).error == "boom"
    with pytest.raises(KeyError):
        runner.status("nope")
    runner.shutdown()


def test_routes(small_dataset_path: Path) -> None:
    from fastapi.testclient import TestClient

    from tessellum.server.app import create_app

    auth = {"Authorization": "Bearer t"}
    with (
        open_dataset(small_dataset_path) as ds,
        TestClient(create_app(ds, "t")) as client,
    ):
        body = client.post(
            "/api/summaries/composition",
            json={"column": "cluster", "cells": [0, 1, 2, 3]},
            headers=auth,
        ).json()
        assert body == vars(composition(ds, np.arange(4), "cluster"))

        genes = [str(g) for g in ds.var_names()[:3]]
        body = client.post(
            "/api/summaries/expression",
            json={"genes": genes, "group_column": "cluster", "bins": 8},
            headers=auth,
        ).json()
        assert body["mean"] == expression_summary(ds, genes, "cluster", bins=8).mean
        too_many = {"genes": genes * 17, "group_column": "cluster"}
        assert (
            client.post(
                "/api/summaries/expression", json=too_many, headers=auth
            ).status_code
            == 422
        )

        job = client.post(
            "/api/summaries/rank", json={"a": list(range(500))}, headers=auth
        ).json()
        for _ in range(500):
            job = client.get(f"/api/jobs/{job['id']}", headers=auth).json()
            if job["state"] not in ("queued", "running"):
                break
            time.sleep(0.02)
        assert job["state"] == "done" and job["progress"] == 1
        result = job["result"]
        assert result["exploratory"] is True and result["caveat"] == CAVEAT
        assert not any(k.startswith("p") and "val" in k for k in result)
        expected = rank_genes(JobContext(), ds, np.arange(500), None)
        assert result["auc"] == expected.auc

        bad = client.post("/api/summaries/rank", json={"a": []}, headers=auth).json()
        for _ in range(200):
            bad = client.get(f"/api/jobs/{bad['id']}", headers=auth).json()
            if bad["state"] == "failed":
                break
            time.sleep(0.02)
        assert "at least one cell" in bad["error"]
        cancelled = client.delete(f"/api/jobs/{bad['id']}", headers=auth).json()
        assert cancelled["state"] == "failed"  # already finished
        assert client.get("/api/jobs/none", headers=auth).status_code == 404

"""Tests of the script that repeats a run (S10)."""

import ast
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scanpy as sc
import zarr
from fastapi.testclient import TestClient

from tessellum.data.dataset import open_dataset
from tessellum.server.app import create_app
from tessellum.workflow import api
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.script import run_script

TIMES = re.compile(r'"(time|started|finished)": "[^"]+"')


def outputs(run: AnalysisRun) -> dict[str, Any]:
    """Every array and every JSON file of a run's steps, by path."""
    root = run.path / "steps"
    found: dict[str, Any] = {}
    for path in sorted(root.rglob("*")):
        name = path.relative_to(root).as_posix()
        if path.name == "zarr.json":
            node = json.loads(path.read_text())
            if node["node_type"] == "array":
                found[name] = zarr.open_array(path.parent, mode="r")[...]
            text = json.dumps(node.get("attributes"))
            found[f"{name} attributes"] = TIMES.sub("", text)
        elif path.suffix == ".json" and path.name != "record.json":
            found[name] = TIMES.sub("", path.read_text())
    return found


def assert_same_run(first: AnalysisRun, second: AnalysisRun) -> None:
    ours, theirs = outputs(first), outputs(second)
    assert ours.keys() == theirs.keys()
    assert sum(isinstance(value, np.ndarray) for value in ours.values()) > 3
    for name, value in ours.items():
        np.testing.assert_array_equal(value, theirs[name], err_msg=name)
    assert set(first.steps()) == set(second.steps())
    for step in first.steps():
        record, again = first.record(step), second.record(step)
        for part in ("method", "parameters", "flags", "memory_budget_bytes"):
            assert getattr(again, part) == getattr(record, part), step


def rerun(run: AnalysisRun, tmp_path: Path, name: str = "again") -> AnalysisRun:
    script = tmp_path / "script.py"
    script.write_text(run_script(run), "utf-8")
    done = subprocess.run(
        [sys.executable, str(script), name],
        capture_output=True,
        text=True,
        cwd=tmp_path,
        check=False,
    )
    assert done.returncode == 0, done.stderr
    assert "Results may differ" not in done.stdout
    return api.open_run(run.path.with_name(f"{name}.analysis.zarr"))


@pytest.fixture(scope="module")
def whole(
    small_dataset_path: Path, tmp_path_factory: pytest.TempPathFactory
) -> AnalysisRun:
    """The whole workflow on the small fixture, apart from regions."""
    folder = tmp_path_factory.mktemp("runs")
    table = folder / "samples.csv"
    names = [f"s{i}" for i in range(1, 7)]
    donors = pd.DataFrame({"id": names, "donor": ["d1", "d2", "d3"] * 2})
    donors.to_csv(table, index=False)
    run = api.create_run(small_dataset_path, "whole", workspace=folder)
    api.sample_metadata(
        run,
        samples=api.SampleTable(
            file=api.add_table(run, table), key="id", dataset_key="sample"
        ),
    )
    kept = api.cell_set(run, 'odd "name"\n', np.arange(50))
    api.qc(run, api.QcParams(sample_column="sample", force_keep=kept))
    api.normalise(run)
    api.features(run, api.FeaturesParams(n_top_genes=500))
    api.run_step(run, "pca", {"n_comps": 20}, memory_budget_bytes=1 << 30)
    api.neighbours(run, api.NeighboursParams(n_pcs=15, metric="cosine"), seed=5)
    api.umap(run, seed=6)
    api.umap(run, api.UmapParams(min_dist=0.1, start="pca"), label="b", seed=7)
    api.clustering(run, api.ClusteringParams(resolutions=(0.5,)), seed=8)
    api.markers(run, api.MarkersParams(group_column="leiden_r0.5"), seed=9)
    labels = api.GroupLabels(column="leiden_r0.5", labels={"0": "T cells", "1": "B"})
    picked = api.LabelledCells(cells=kept, label="Mine")
    api.labels_manual(run, api.LabelsManualParams(groups=labels, overrides=(picked,)))
    api.de(
        run,
        api.DeParams(
            group_column="cell_label",
            sample_column="sample",
            condition_column="condition",
            reference="control",
            test="treated",
            covariate_column="donor",
        ),
    )
    return run


def test_the_script_repeats_the_whole_workflow(
    whole: AnalysisRun, tmp_path: Path
) -> None:
    before = {p: p.stat().st_mtime_ns for p in whole.path.rglob("*") if p.is_file()}
    again = rerun(whole, tmp_path)
    assert len(whole.steps()) == 12
    assert_same_run(whole, again)
    after = {p: p.stat().st_mtime_ns for p in whole.path.rglob("*") if p.is_file()}
    assert after == before


def test_the_script_repeats_regions(fixture_dir: Path, tmp_path: Path) -> None:
    run = api.create_run(fixture_dir / "tma.h5ad", "cores", workspace=tmp_path)
    file = api.add_regions(run, fixture_dir / "tma_cores.geojson")
    table = api.add_table(run, fixture_dir / "tma_core_map.csv")
    api.place_image(
        run,
        "scan",
        "s1",
        api.FromMatrix(file="m.csv", matrix=((1, 0, 3), (0, 1, 4), (0, 0, 1))),
    )
    params = api.RegionsParams(
        files=(api.RegionFile(file=file, coordinate_system="image:scan"),),
        drawn=(
            api.DrawnRegion(
                id="mine", sample="s1", polygon=[[(0, 0), (9, 0), (9, 9), (0, 0)]]
            ),
        ),
        table=api.RegionTable(file=table, key="core_id"),
    )
    api.regions(run, params)
    assert_same_run(run, rerun(run, tmp_path))


def test_every_parameter_and_seed_is_written_out(whole: AnalysisRun) -> None:
    text = run_script(whole)
    calls = {
        node.func.attr: node
        for node in ast.walk(ast.parse(text))
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
    }
    written = {k.arg for k in calls["QcParams"].keywords}
    assert written == set(api.QcParams.model_fields)
    assert {k.arg for k in calls["Bounds"].keywords} == set(api.Bounds.model_fields)
    seeds = [k.value.value for k in calls["neighbours"].keywords if k.arg == "seed"]  # type: ignore[attr-defined]
    assert seeds == [5]
    assert whole.info.dataset_checksum in text


def run_comments(lines: list[str], run: AnalysisRun) -> ad.AnnData:
    """Run the comments that are scanpy, after the one that reads the dataset."""
    data = ad.read_h5ad(run.info.dataset_path)
    # The fixture has index arrays of two integer types, which scipy refuses to
    # change in place; a copy has one. Double precision is what the run uses.
    data.X = data.X.astype(np.float64)
    space: dict[str, Any] = {"sc": sc, "run": run, "adata": data}
    assert lines[0] == "adata = sc.read_h5ad(DATASET)"
    exec("\n".join(lines[1:]), space)
    return space["adata"]


def test_the_scanpy_comments_do_the_same(
    whole: AnalysisRun,
) -> None:
    """The comments up to the components are run, and compared with the run."""
    lines = re.findall(r"# >>> (.*)", run_script(whole))
    stop = next(i for i, line in enumerate(lines) if "neighbors" in line)
    data = run_comments(lines[:stop], whole)
    genes = whole.mask("qc", "gene_pass", "var")
    chosen = whole.mask("features", "highly_variable", "var")[genes]
    np.testing.assert_array_equal(data.var["highly_variable"], chosen)
    np.testing.assert_allclose(
        data.uns["pca"]["variance_ratio"],
        whole.array("pca", "variance_ratio"),
        rtol=1e-3,
    )


@pytest.mark.parametrize("scale", [True, False])
@pytest.mark.parametrize("method", ["log_library_size", "pearson_residuals"])
def test_the_other_scanpy_comments_run(
    method: str, scale: bool, small_dataset_path: Path, tmp_path: Path
) -> None:
    run = api.create_run(small_dataset_path, "r", workspace=tmp_path)
    api.qc(run, api.QcParams(ribosomal=True))
    api.run_step(run, "normalise", {"method": method})
    api.features(run, api.FeaturesParams(flavour="pearson_residuals", n_top_genes=100))
    api.pca(run, api.PcaParams(n_comps=10, scale=scale))
    data = run_comments(re.findall(r"# >>> (.*)", run_script(run)), run)
    np.testing.assert_allclose(
        data.uns["pca"]["variance_ratio"],
        run.array("pca", "variance_ratio"),
        rtol=1e-3,
    )


@pytest.fixture
def short(small_dataset_path: Path, tmp_path: Path) -> AnalysisRun:
    run = api.create_run(small_dataset_path, "short", workspace=tmp_path)
    api.qc(run)
    api.normalise(run)
    return run


def test_stale_steps_are_left_out_and_named(short: AnalysisRun) -> None:
    api.qc(short, api.QcParams(min_cells=5))
    text = run_script(short)
    assert "api.normalise(" not in text
    assert "out of date:\n- Normali" in text


def test_a_run_without_steps_has_no_script(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    run = api.create_run(small_dataset_path, "empty", workspace=tmp_path)
    with pytest.raises(ValueError, match="no step"):
        run_script(run)


def test_a_changed_dataset_or_file_is_refused(
    short: AnalysisRun, small_dataset_path: Path, tmp_path: Path
) -> None:
    with pytest.raises(ValueError, match="not the dataset"):
        api.create_run(
            small_dataset_path, "other", workspace=tmp_path, checksum="something"
        )
    assert not list(tmp_path.rglob("other.analysis.zarr"))
    (tmp_path / "a.csv").write_text("a")
    with pytest.raises(ValueError, match="changed since"):
        api.check_files(tmp_path, {"a.csv": "0" * 64})


def test_other_versions_are_named() -> None:
    [found] = api.version_differences({"numpy": "0.1", "tessellum-none": None})
    assert found.startswith("numpy is ")
    assert found.endswith("was 0.1")


def test_the_script_is_served(short: AnalysisRun, tmp_path: Path) -> None:
    app = create_app(
        open_dataset(short.info.dataset_path), "secret", workspace=tmp_path
    )
    with TestClient(app, headers={"Authorization": "Bearer secret"}) as client:
        found = client.get("/api/runs/short/script")
        assert found.status_code == 200
        assert "api.normalise(" in found.text

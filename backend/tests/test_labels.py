"""Tests of the labels that the user gives to cells."""

from pathlib import Path

import anndata as ad
import numpy as np
import pytest

from tessellum.data.dataset import open_dataset
from tessellum.workflow import api
from tessellum.workflow.overlay import OverlayDataset
from tessellum.workflow.run import AnalysisRun


@pytest.fixture
def run(small_dataset_path: Path, tmp_path: Path) -> AnalysisRun:
    found = api.create_run(small_dataset_path, "labels", workspace=tmp_path)
    api.qc(found, api.QcParams(sample_column="sample", mads=3))
    return found


def params(
    labels: dict[str, str], *overrides: api.LabelledCells, column: str = "cluster"
) -> api.LabelsManualParams:
    groups = api.GroupLabels(column=column, labels=labels)
    return api.LabelsManualParams(groups=groups, overrides=overrides)


def source(run: AnalysisRun, column: str = "cluster") -> np.ndarray:
    return ad.read_h5ad(run.info.dataset_path).obs[column].astype(str).to_numpy()


def labels_of(run: AnalysisRun) -> np.ndarray:
    column = run.column("labels_manual", "cell_label")
    assert column.codes is not None
    return np.array([*column.categories, None], object)[column.codes]


def test_groups_get_their_labels(run: AnalysisRun) -> None:
    first, second, third, *_ = np.unique(source(run))
    given = {first: "T cells", second: " B cells ", third: "T cells"}
    record = api.labels_manual(run, params({**given, "not there": " "}))
    expected = np.array([given.get(c, "").strip() or None for c in source(run)], object)
    passes = run.mask("qc", "qc_pass")
    expected[~passes] = None
    np.testing.assert_array_equal(labels_of(run), expected)
    labels = run.data("labels_manual", "facts")["labels"]
    assert [label["name"] for label in labels] == ["T cells", "B cells"]
    assert labels[0]["groups"] == [first, third]
    assert labels[0]["cells"] == (expected == "T cells").sum()
    [flag] = record.flags
    missing = (expected[passes] == None).sum()  # noqa: E711
    assert flag.code == "unlabelled" and f"{missing:,} of" in flag.message
    with open_dataset(Path(run.info.dataset_path)) as dataset:
        shown = {column.name for column in OverlayDataset(dataset, run).obs_columns()}
    assert "cell_label" in shown


def test_a_selection_overrides_its_group_and_the_last_one_counts(
    run: AnalysisRun,
) -> None:
    group = source(run)[0]
    one = api.LabelledCells(
        cells=api.cell_set(run, "one", np.arange(100)), label="Rare"
    )
    two = api.LabelledCells(
        cells=api.cell_set(run, "two", np.arange(50, 80)), label="Rarer"
    )
    api.labels_manual(run, params({group: "Common"}, one, two))
    passes, found = run.mask("qc", "qc_pass"), labels_of(run)
    assert set(found[:50][passes[:50]]) == {"Rare"}
    assert set(found[50:80][passes[50:80]]) == {"Rarer"}
    assert set(found[80:100][passes[80:100]]) == {"Rare"}
    assert (found[~passes] == None).all()  # noqa: E711
    rest = (source(run) == group) & passes
    assert set(found[100:][rest[100:]]) == {"Common"}


def test_every_change_is_kept_with_its_time(run: AnalysisRun) -> None:
    first, second, *_ = np.unique(source(run))
    chosen = api.LabelledCells(cells=api.cell_set(run, "s", np.arange(9)), label="X")

    def changes() -> list[tuple[str, str | None, str, str | None, str | None]]:
        history = run.data("labels_manual", "history")
        assert all(entry["time"].endswith("+00:00") for entry in history)
        keys = ("kind", "column", "name", "from", "to")
        return [tuple(entry[key] for key in keys) for entry in history]

    api.labels_manual(run, params({first: "A", second: "B"}))
    expected = [
        ("group", "cluster", first, None, "A"),
        ("group", "cluster", second, None, "B"),
    ]
    assert changes() == expected
    api.labels_manual(run, params({first: "A", second: "B"}))  # nothing new
    assert changes() == expected
    api.labels_manual(run, params({first: "C"}, chosen))
    expected += [
        ("group", "cluster", first, "A", "C"),
        ("group", "cluster", second, "B", None),
        ("selection", None, "s", None, "X"),
    ]
    assert changes() == expected
    # The same name in another column is another group.
    sample = source(run, "sample")[0]
    api.labels_manual(run, params({sample: "C"}, chosen, column="sample"))
    expected += [
        ("group", "cluster", first, "C", None),
        ("group", "sample", sample, None, "C"),
    ]
    assert changes() == expected


def test_a_failed_attempt_keeps_the_labels_and_the_history(run: AnalysisRun) -> None:
    group = source(run)[0]
    api.labels_manual(run, params({group: "A"}))
    before = run.data("labels_manual", "history")
    with pytest.raises(ValueError, match="no group nowhere"):
        api.labels_manual(run, params({"nowhere": "B"}))
    assert run.data("labels_manual", "history") == before
    assert run.status("labels_manual") == "done"


def test_labels_warn_when_the_clusters_changed(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    run = api.create_run(small_dataset_path, "again", workspace=tmp_path)
    api.qc(run)
    api.normalise(run)
    api.features(run, api.FeaturesParams(n_top_genes=200))
    api.pca(run, api.PcaParams(n_comps=10))
    api.neighbours(run, api.NeighboursParams(n_pcs=10))
    api.clustering(run, api.ClusteringParams(resolutions=(1,)), seed=0)
    given = params({"0": "A", "1": "B"}, column="leiden_r1")
    assert "groups_changed" not in [f.code for f in api.labels_manual(run, given).flags]
    # The same clusters again: stale, but nothing to check.
    api.clustering(run, api.ClusteringParams(resolutions=(1,)), seed=0)
    assert run.status("labels_manual") == "stale"
    assert "groups_changed" not in [f.code for f in api.labels_manual(run, given).flags]
    api.neighbours(run, api.NeighboursParams(n_pcs=4, n_neighbors=8))
    api.clustering(run, api.ClusteringParams(resolutions=(1,)), seed=4)
    record = api.labels_manual(run, given)
    assert "groups_changed" in [f.code for f in record.flags]
    entry = run.data("labels_manual", "history")[-1]
    assert entry["from"] == entry["to"]
    # Running it again says that they were checked.
    assert "groups_changed" not in [f.code for f in api.labels_manual(run, given).flags]


def test_what_cannot_be_used_is_refused(run: AnalysisRun) -> None:
    cells = api.cell_set(run, "s", np.arange(9))
    with pytest.raises(ValueError, match="at least one"):
        api.labels_manual(run, api.LabelsManualParams())
    with pytest.raises(ValueError, match="choose the cell column"):
        groups = api.GroupLabels(labels={"0": "A"})
        api.labels_manual(run, api.LabelsManualParams(groups=groups))
    with pytest.raises(ValueError, match="needs a selection and a label"):
        api.labels_manual(run, params({}, api.LabelledCells(cells=cells)))
    twice = [api.LabelledCells(cells=cells, label=label) for label in "AB"]
    with pytest.raises(ValueError, match="two labels"):
        api.labels_manual(run, params({}, *twice))

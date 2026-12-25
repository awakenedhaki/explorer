"""Tests of the dataset with a run's outputs added."""

from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest

from tessellum.data.dataset import Dataset, open_dataset
from tessellum.workflow.execute import execute_step
from tessellum.workflow.overlay import OverlayDataset
from tessellum.workflow.run import AnalysisRun, create_run
from tessellum.workflow.step import DiagnosticSet, StepContext
from tessellum.workflow.steps.noop import NOOP, NoopParams


@pytest.fixture
def dataset(small_dataset_path: Path) -> Iterator[Dataset]:
    ds = open_dataset(small_dataset_path)
    yield ds
    ds.close()


@pytest.fixture
def run(dataset: Dataset, tmp_path: Path) -> AnalysisRun:
    return create_run(dataset, "first", workspace=tmp_path)


def test_the_overlay_shows_outputs(dataset: Dataset, run: AnalysisRun) -> None:
    view = OverlayDataset(dataset, run)
    before = [c.name for c in view.obs_columns()]
    assert before == [c.name for c in dataset.obs_columns()]
    execute_step(run, dataset, NOOP, NoopParams(groups=4))

    added = [c for c in view.obs_columns() if c.name not in before]
    assert [(c.name, c.kind) for c in added] == [
        ("noop_group", "categorical"),
        ("noop_value", "continuous"),
    ]
    assert view.obs_column("noop_group").categories == ["g0", "g1", "g2", "g3"]
    assert view.embeddings() == [*dataset.embeddings(), "X_noop"]
    assert view.embedding("X_noop").shape == (dataset.n_obs, 2)
    assert run.embedding("noop", "X_noop").shape == (dataset.n_obs, 3)
    # Everything else is the source's.
    gene = str(dataset.var_names()[0])
    np.testing.assert_array_equal(view.expression(gene), dataset.expression(gene))
    with pytest.raises(KeyError):
        view.obs_column("nothing")


def test_the_overlay_never_hides_a_source_column(
    dataset: Dataset, run: AnalysisRun
) -> None:
    name = dataset.obs_columns()[0].name

    def clash(context: StepContext, params: NoopParams) -> None:
        context.out.obs(name, np.full(dataset.n_obs, -5.0))

    step = replace(
        NOOP, name="clash", run=clash, diagnostics=lambda run: DiagnosticSet()
    )
    execute_step(run, dataset, step, NoopParams())
    view = OverlayDataset(dataset, run)
    values = view.obs_column(f"{name} (clash)").values
    assert values is not None
    assert (values == -5).all()
    source, shown = dataset.obs_column(name), view.obs_column(name)
    np.testing.assert_array_equal(source.codes, shown.codes)
    np.testing.assert_array_equal(source.values, shown.values)


def test_the_overlay_needs_its_own_dataset(
    dataset: Dataset, run: AnalysisRun, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(dataset, "checksum", lambda: "other")
    with pytest.raises(ValueError, match="another dataset"):
        OverlayDataset(dataset, run)

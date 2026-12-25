"""A dataset with a run's outputs added to its columns and embeddings."""

from __future__ import annotations

from dataclasses import replace
from typing import Any, cast

import numpy as np

from tessellum.data.dataset import Column, ColumnInfo, Dataset
from tessellum.workflow.registry import steps
from tessellum.workflow.run import AnalysisRun


class OverlayDataset:
    """The source, with the outputs of a run's finished steps beside it.

    Outputs are looked up at each call, so a step shows as soon as it is done.
    Steps come in workflow order, so what a step can read never depends on
    the steps after it.
    An output with the name of something in the source, or of an earlier
    step's output, is shown as ``name (step)``: nothing is ever hidden.
    Everything else comes from the source.
    """

    def __init__(self, source: Dataset, run: AnalysisRun, *, before: str | None = None):
        """Combine a dataset and a run.

        Args:
            source: The dataset.
            run: A run of it.
            before: Show only the outputs of steps before this one.

        Raises:
            ValueError: If the run is for another dataset.
        """
        run.check_dataset(source)
        self.source = source
        self.run = run
        self._before = before

    def _steps(self) -> list[str]:
        """Return the finished steps to show; any unknown to this version last."""
        order = list(steps())
        found = [step for step in self.run.steps() if step != self._before]
        if self._before in order:
            earlier = order[: order.index(self._before)]
            found = [step for step in found if step in earlier]
        return sorted(
            found, key=lambda step: order.index(step) if step in order else len(order)
        )

    def __getattr__(self, name: str) -> Any:
        """Take whatever is not defined here from the source."""
        if name == "source":  # not set yet, as when unpickling
            raise AttributeError(name)
        return getattr(self.source, name)

    def obs_columns(self) -> list[ColumnInfo]:
        """Describe the source's columns, then the run's."""
        columns = self.source.obs_columns()
        added = [
            replace(info, name=shown, step=step)
            for shown, (step, info) in self._columns().items()
        ]
        return columns + added

    def column_step(self, name: str) -> str | None:
        """Return the step that wrote a column.

        Args:
            name: Name, as ``obs_columns`` gives it.

        Returns:
            The step; None for a column of the source, or of no name shown.
        """
        found = self._columns().get(name)
        return None if found is None else found[0]

    def obs_column(self, name: str) -> Column:
        """Return a column of the source or the run.

        Args:
            name: Name, as ``obs_columns`` gives it.

        Returns:
            Its values.
        """
        found = self._columns().get(name)
        if found is None:
            return self.source.obs_column(name)
        step, info = found
        column = self.run.column(step, info.name)
        return Column(name, column.values, column.codes, column.categories)

    def embeddings(self) -> list[str]:
        """Return the source's embeddings, then the run's."""
        return self.source.embeddings() + list(self._embeddings())

    def embedding_steps(self) -> dict[str, str]:
        """Return the step that wrote each of the run's embeddings."""
        return {shown: step for shown, (step, _) in self._embeddings().items()}

    def embedding(self, name: str) -> np.ndarray:
        """Return the first 2 dimensions of an embedding.

        Args:
            name: Name, as ``embeddings`` gives it.

        Returns:
            ``float32``, shape ``(n_obs, 2)``.
        """
        found = self._embeddings().get(name)
        if found is None:
            return self.source.embedding(name)
        step, stored = found
        return self.run.embedding(step, stored)[:, :2]

    def _columns(self) -> dict[str, tuple[str, ColumnInfo]]:
        taken = {column.name for column in self.source.obs_columns()}
        found: dict[str, tuple[str, ColumnInfo]] = {}
        for step in self._steps():
            for info in self.run.columns(step):
                shown = _free_name(info.name, step, taken | found.keys())
                found[shown] = (step, info)
        return found

    def _embeddings(self) -> dict[str, tuple[str, str]]:
        taken = set(self.source.embeddings())
        found: dict[str, tuple[str, str]] = {}
        for step in self._steps():
            for name in self.run.embeddings(step):
                found[_free_name(name, step, taken | found.keys())] = (step, name)
        return found


def _free_name(name: str, step: str, taken: set[str]) -> str:
    return f"{name} ({step})" if name in taken else name


def overlay(source: Dataset, run: AnalysisRun) -> Dataset:
    """Return a dataset that shows a run's outputs beside its source.

    Args:
        source: The dataset.
        run: A run of it.

    Returns:
        An ``OverlayDataset``, typed as what it stands in for.
    """
    return cast(Dataset, OverlayDataset(source, run))

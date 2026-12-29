"""Cell labels that the user gives to groups of cells."""

from __future__ import annotations

import datetime as dt
import hashlib
from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
from pydantic import Field, JsonValue

from tessellum.session import CellSet, decode_mask
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.step import Check, DiagnosticSet, Step, StepContext, StepParams
from tessellum.workflow.steps.qc import CELL_SET
from tessellum.workflow.steps.sample_metadata import CELL_COLUMN, cell_keys

NAME = "labels_manual"
GROUP_LABELS: dict[str, JsonValue] = {"widget": "group-labels"}


class GroupLabels(StepParams, frozen=True):
    """A cell column, and the label of each of its groups."""

    column: str | None = Field(
        default=None,
        description="Cell column with the groups, such as leiden_r1.",
        json_schema_extra=CELL_COLUMN,
    )
    labels: dict[str, str] = Field(
        default={},
        description="Label by group. Groups may share one; a group without a label "
        "leaves its cells without one.",
    )


class LabelledCells(StepParams, frozen=True):
    """A saved selection, and the label of its cells."""

    cells: CellSet | None = Field(
        default=None,
        title="Selection",
        description="Saved selection.",
        json_schema_extra=CELL_SET,
    )
    label: str = Field(default="", description="Label of its cells.")


class LabelsManualParams(StepParams, frozen=True):
    """Parameters of the manual label step."""

    groups: GroupLabels = Field(
        default=GroupLabels(),
        title="Labels of groups",
        description="What the cells of each group are.",
        json_schema_extra=GROUP_LABELS,
    )
    overrides: tuple[LabelledCells, ...] = Field(
        default=(),
        title="Labels of selections",
        description="Used instead of the group's label. Where selections overlap, "
        "the last one counts.",
    )


@dataclass(frozen=True)
class _Given:
    """One label as it was given: to what, and to which cells."""

    label: str
    cells: np.ndarray

    def state(self) -> dict[str, Any]:
        digest = hashlib.sha256(self.cells.astype(np.int64).tobytes()).hexdigest()
        return {"label": self.label, "cells": len(self.cells), "digest": digest[:16]}


def _run(context: StepContext, params: LabelsManualParams) -> None:
    column = params.groups.column
    passes = context.run.mask("qc", "qc_pass")
    groups = _groups(context, params.groups, passes)
    sets = _sets(params.overrides, passes)
    if not groups and not sets:
        raise ValueError("give a label to at least one group or selection")

    names = list(dict.fromkeys(g.label for g in [*groups.values(), *sets.values()]))
    codes = np.full(context.dataset.n_obs, -1, np.int32)
    for given in [*groups.values(), *sets.values()]:
        codes[given.cells] = names.index(given.label)
    context.out.obs("cell_label", pd.Categorical.from_codes(codes, pd.Index(names)))

    state = {
        "column": column,
        "groups": {name: given.state() for name, given in groups.items()},
        "sets": {name: given.state() for name, given in sets.items()},
    }
    earlier: dict[str, Any] = {"groups": {}, "sets": {}}
    history: list[dict[str, Any]] = []
    if context.run.status(NAME) != "not run":
        earlier = context.run.data(NAME, "state")
        history = context.run.data(NAME, "history")
    changes = _changes(earlier, state)
    counts = np.bincount(codes[codes >= 0], minlength=len(names))
    context.out.data("state", state)
    context.out.data("history", history + changes)
    # The same label for other cells: worth a second look.
    context.out.data(
        "moved",
        [c["name"] for c in changes if c["kind"] == "group" and c["from"] == c["to"]],
    )
    context.out.data(
        "facts",
        {
            "column": column,
            "cells": int(passes.sum()),
            "labels": [
                {
                    "name": name,
                    "cells": int(count),
                    "groups": [k for k, given in groups.items() if given.label == name],
                    "sets": [k for k, given in sets.items() if given.label == name],
                }
                for name, count in zip(names, counts, strict=True)
            ],
        },
    )


def _groups(
    context: StepContext, given: GroupLabels, passes: np.ndarray
) -> dict[str, _Given]:
    """Return the label and the passing cells of each group that has a label."""
    labels = {group: label.strip() for group, label in given.labels.items()}
    labels = {group: label for group, label in labels.items() if label}
    if not labels:
        return {}
    if given.column is None:
        raise ValueError("choose the cell column that the labels are for")
    keys = cell_keys(context, given.column)
    unknown = [group for group in labels if group not in keys.labels]
    if unknown:
        raise ValueError(
            f"cell column {given.column!r} has no group {', '.join(unknown)}; "
            "remove its label"
        )
    return {
        group: _Given(
            label, np.flatnonzero(passes & (keys.codes == keys.labels.index(group)))
        )
        for group, label in labels.items()
    }


def _sets(
    overrides: tuple[LabelledCells, ...], passes: np.ndarray
) -> dict[str, _Given]:
    """Return the label and the passing cells of each selection."""
    found: dict[str, _Given] = {}
    for given in overrides:
        label = given.label.strip()
        if given.cells is None or not label:
            raise ValueError("each labelled selection needs a selection and a label")
        name = given.cells.name
        if name in found:
            raise ValueError(f"selection {name!r} has two labels; remove one")
        inside = decode_mask(given.cells.cells, len(passes))
        found[name] = _Given(label, np.flatnonzero(inside & passes))
    return found


def _changes(before: dict[str, Any], after: dict[str, Any]) -> list[dict[str, Any]]:
    """Return what changed since the step last ran, with the time.

    A label is a change when it is given, altered or removed, and also when it
    stays but the cells it is for are not the same.
    """
    now = dt.datetime.now(dt.UTC).isoformat(timespec="seconds")
    found = []
    for kind, key in (("group", "groups"), ("selection", "sets")):
        old = {(before.get("column"), name): v for name, v in before[key].items()}
        new = {(after["column"], name): v for name, v in after[key].items()}
        if kind == "selection":  # these do not belong to a column
            old = {(None, name): v for (_, name), v in old.items()}
            new = {(None, name): v for (_, name), v in new.items()}
        for column, name in dict.fromkeys([*old, *new]):
            was, now_is = old.get((column, name)), new.get((column, name))
            if was == now_is:
                continue
            found.append(
                {
                    "time": now,
                    "kind": kind,
                    "column": column,
                    "name": name,
                    "from": was and was["label"],
                    "to": now_is and now_is["label"],
                    "cells": (now_is or was or {})["cells"],
                }
            )
    return found


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    facts, moved = run.data(NAME, "facts"), run.data(NAME, "moved")
    data = {"facts": facts, "history": run.data(NAME, "history")}
    return DiagnosticSet(data, checks(facts, moved))


def checks(facts: dict[str, Any], moved: list[str]) -> list[Check]:
    """Look at whether labels still fit their groups, and cells without one.

    Args:
        facts: The step's facts.
        moved: Groups whose cells changed after they were labelled.

    Returns:
        The checks.
    """
    found = []
    if moved:
        message = (
            f"The cells of {facts['column']} changed after these groups were labelled: "
            f"{', '.join(moved)}. Check that each label still fits."
        )
        title = "Groups changed after they were labelled"
        found.append(
            Check(code="groups_changed", level="warning", title=title, message=message)
        )
    else:
        title = "No labelled group has changed"
        message = "Each has the cells it had when its label was given."
        found.append(Check(code="groups_changed", title=title, message=message))
    missing = facts["cells"] - sum(label["cells"] for label in facts["labels"])
    message = f"{missing:,} of {facts['cells']:,} passing cells have no label."
    if missing:
        title = "Cells without a label"
        found.append(
            Check(code="unlabelled", level="info", title=title, message=message)
        )
    else:
        title = "Every passing cell has a label"
        found.append(Check(code="unlabelled", title=title, message=message))
    return found


LABELS_MANUAL = Step(
    NAME,
    "Cell labels",
    LabelsManualParams,
    ("qc",),
    _run,
    _diagnostics,
    random=False,
)

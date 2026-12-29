"""A step that does nothing useful, for tests of the workflow itself."""

from __future__ import annotations

import time
from typing import Literal

import numpy as np
import pandas as pd
from pydantic import Field

from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.step import Check, DiagnosticSet, Step, StepContext, StepParams

TICKS = 20


class NoopParams(StepParams, frozen=True):
    """Parameters of the test step."""

    seconds: float = Field(0.0, ge=0, le=600, description="How long to take.")
    groups: Literal[2, 3, 4] = Field(2, description="How many groups to make.")


def _run(context: StepContext, params: NoopParams) -> None:
    n = context.dataset.n_obs
    context.out.obs("noop_value", np.linspace(0, 1, n))
    for tick in range(TICKS):
        time.sleep(params.seconds / TICKS)
        context.progress((tick + 1) / TICKS, f"tick {tick + 1} of {TICKS}")
    rng = np.random.default_rng(context.seed)
    labels = np.array([f"g{i}" for i in range(params.groups)])
    groups = labels[rng.integers(0, params.groups, n)]
    context.out.obs("noop_group", pd.Categorical(groups, categories=labels))
    context.out.obsm("X_noop", rng.random((n, 3)))


def _diagnostics(run: AnalysisRun) -> DiagnosticSet:
    group = run.column("noop", "noop_group")
    assert group.codes is not None
    counts = np.bincount(group.codes, minlength=len(group.categories)).tolist()
    checks = [
        Check(
            code="noop",
            level="info",
            title="A test step",
            message="This step only tests the app.",
        ),
        Check(
            code="groups",
            title="Every group has cells",
            message=f"The smallest has {min(counts):,}.",
        ),
    ]
    return DiagnosticSet({"group": group.categories, "cells": counts}, checks)


NOOP = Step("noop", "Noop", NoopParams, (), _run, _diagnostics)

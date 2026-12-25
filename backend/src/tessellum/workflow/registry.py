"""The workflow's steps, in order."""

from __future__ import annotations

import os

from tessellum.workflow.step import Step
from tessellum.workflow.steps.clustering import CLUSTERING
from tessellum.workflow.steps.de import DE
from tessellum.workflow.steps.features import FEATURES
from tessellum.workflow.steps.labels import LABELS_MANUAL
from tessellum.workflow.steps.markers import MARKERS
from tessellum.workflow.steps.neighbours import NEIGHBOURS
from tessellum.workflow.steps.normalise import NORMALISE
from tessellum.workflow.steps.pca import PCA
from tessellum.workflow.steps.qc import QC
from tessellum.workflow.steps.regions import REGIONS
from tessellum.workflow.steps.sample_metadata import SAMPLE_METADATA
from tessellum.workflow.steps.umap import UMAPS

TEST_STEPS_VARIABLE = "TESSELLUM_TEST_STEPS"

STEPS: tuple[Step, ...] = (
    SAMPLE_METADATA,
    REGIONS,
    QC,
    NORMALISE,
    FEATURES,
    PCA,
    NEIGHBOURS,
    *UMAPS,
    CLUSTERING,
    MARKERS,
    LABELS_MANUAL,
    DE,
)
"""Every step users see; each depends only on steps before it."""


def steps() -> dict[str, Step]:
    """Return the available steps.

    Returns:
        Step by name, in workflow order. With ``TESSELLUM_TEST_STEPS`` set,
        the test step comes first.
    """
    available = STEPS
    if os.environ.get(TEST_STEPS_VARIABLE):
        from tessellum.workflow.steps.noop import NOOP

        available = (NOOP, *STEPS)
    return {step.name: step for step in available}


def get_step(name: str) -> Step:
    """Return one step.

    Args:
        name: The step's name.

    Returns:
        The step.

    Raises:
        KeyError: If there is no such step.
    """
    found = steps()
    if name not in found:
        raise KeyError(f"no workflow step {name!r}")
    return found[name]

"""The contract every workflow step follows."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Literal

from pydantic import BaseModel

from tessellum.data.dataset import Dataset

if TYPE_CHECKING:
    from tessellum.workflow.run import AnalysisRun, StepWriter

MEMORY_BUDGET = 4 << 30
"""Bytes a step may plan for, unless told otherwise."""


class StepParams(BaseModel, extra="forbid", frozen=True):
    """Base of every step's parameters; unknown names are refused.

    Every field has a default and a description, because the interface builds
    its form from them.
    """


class Flag(BaseModel, frozen=True):
    """Advice from a diagnostic. It never blocks a step or claims validity.

    Attributes:
        code: Short identifier, the same whatever the data.
        level: How much attention it asks for.
        message: What was seen, in plain words.
    """

    code: str
    level: Literal["info", "warning"]
    message: str


@dataclass(frozen=True)
class DiagnosticSet:
    """What a step's diagnostic shows.

    Attributes:
        data: Tables and arrays, ready for JSON. Never one value per cell.
        flags: Advice drawn from the data.
    """

    data: dict[str, Any] = field(default_factory=dict)
    flags: list[Flag] = field(default_factory=list)


@dataclass(frozen=True)
class StepContext:
    """What a running step is given.

    Attributes:
        dataset: The source, read-only.
        run: Outputs of earlier steps, to read.
        out: Where this step writes its outputs.
        seed: Seed for anything random; it is recorded.
        memory_budget_bytes: Memory to plan chunks for.
        progress: Reports the fraction done, 0 to 1, and a message.
    """

    dataset: Dataset
    run: AnalysisRun
    out: StepWriter
    seed: int
    memory_budget_bytes: int
    progress: Callable[[float, str], None]


@dataclass(frozen=True)
class Step:
    """One step of the workflow.

    Attributes:
        name: Identifier, also the folder its outputs are in.
        params: Parameter model.
        depends_on: Steps whose outputs it reads.
        run: Does the work, writing through ``context.out``.
        diagnostics: Computes the diagnostic from the finished outputs.
        random: Whether the seed matters; if not, the interface does not ask.
    """

    name: str
    params: type[StepParams]
    depends_on: tuple[str, ...]
    run: Callable[[StepContext, Any], None]
    diagnostics: Callable[[AnalysisRun], DiagnosticSet]
    random: bool = True

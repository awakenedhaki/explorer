"""The processors and memory this process may use, inside a container or a job.

A library that counts the machine's processors starts far too many threads in
a container that may use two of them. The limits are therefore read from the
control groups (cgroups) that containers and Slurm set, and handed to the
libraries through environment variables, which worker processes inherit.
"""

from __future__ import annotations

import os
import re
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

THREAD_VARIABLES = (
    "OMP_NUM_THREADS",
    "OPENBLAS_NUM_THREADS",
    "MKL_NUM_THREADS",
    "NUMBA_NUM_THREADS",
    "LOKY_MAX_CPU_COUNT",  # joblib, which PyDESeq2 uses
)
NO_LIMIT = 1 << 60
"""Version 1 writes a number near 2**63 for "no limit"."""
UNITS = {"": 1, "K": 1 << 10, "M": 1 << 20, "G": 1 << 30, "T": 1 << 40}


@dataclass(frozen=True)
class Limits:
    """What the control groups allow; ``None`` where they set no limit."""

    cpus: float | None = None
    memory_bytes: int | None = None


def read_limits(
    membership: Path = Path("/proc/self/cgroup"), root: Path = Path("/sys/fs/cgroup")
) -> Limits:
    """Read the limits of this process's control groups, version 2 or 1.

    A limit may be set on any group above the process's own, so the smallest
    counts.

    Args:
        membership: The file that lists the process's groups.
        root: Where the control groups are mounted.

    Returns:
        The limits; empty where there are no control groups.
    """
    try:
        lines = membership.read_text().splitlines()
    except OSError:
        return Limits()
    cpus: list[float] = []
    memory: list[int] = []
    for line in lines:
        _, controllers, group = line.split(":", 2)
        if not controllers:  # version 2: one tree for everything
            for folder in _upwards(root, group):
                quota, _, period = _text(folder / "cpu.max").partition(" ")
                cpus += _cpus(quota, period)
                memory += _bytes(_text(folder / "memory.max"))
            continue
        for controller in controllers.split(","):
            for folder in _upwards(root / controller, group):
                if controller == "cpu":
                    quota = _text(folder / "cpu.cfs_quota_us")
                    cpus += _cpus(quota, _text(folder / "cpu.cfs_period_us"))
                elif controller == "memory":
                    memory += _bytes(_text(folder / "memory.limit_in_bytes"))
    return Limits(min(cpus, default=None), min(memory, default=None))


def usable_threads(limits: Limits) -> int:
    """Return how many threads can run at once.

    Args:
        limits: What the control groups allow.

    Returns:
        The processors this process may use, at least 1.
    """
    if hasattr(os, "sched_getaffinity"):
        count = len(os.sched_getaffinity(0))
    else:
        count = os.cpu_count() or 1
    return count if limits.cpus is None else max(1, min(count, int(limits.cpus)))


def set_threads(threads: int) -> None:
    """Tell numerical libraries how many threads to start.

    They read it once, so this must run before any of them is imported.

    Args:
        threads: The number, at least 1.
    """
    for name in THREAD_VARIABLES:
        os.environ[name] = str(threads)


def parse_size(text: str) -> int:
    """Read an amount of memory.

    Args:
        text: Bytes, or a number with K, M, G or T, such as ``16G``. Units are
            powers of 1,024, as Slurm and Docker count them.

    Returns:
        Bytes.

    Raises:
        ValueError: If it is not an amount above zero.
    """
    match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*([KMGT]?)(?:I?B)?", text.strip().upper())
    size = int(float(match[1]) * UNITS[match[2]]) if match else 0
    if size == 0:
        raise ValueError(f"{text!r} is not an amount of memory, such as 16G")
    return size


def _upwards(root: Path, group: str) -> Iterator[Path]:
    """Yield a group's folder and each above it; in a container some are absent."""
    folder = root / group.strip("/")
    yield folder
    while folder != root:
        folder = folder.parent
        yield folder


def _text(path: Path) -> str:
    try:
        return path.read_text().strip()
    except OSError:
        return ""


def _cpus(quota: str, period: str) -> list[float]:
    # "max", and -1 in version 1, mean no limit.
    return [int(quota) / int(period)] if quota.isdigit() and period.isdigit() else []


def _bytes(limit: str) -> list[int]:
    return [int(limit)] if limit.isdigit() and int(limit) < NO_LIMIT else []

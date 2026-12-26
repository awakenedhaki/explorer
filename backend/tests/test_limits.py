"""Tests for reading the limits of containers and jobs."""

import os
from pathlib import Path

import pytest

from tessellum.limits import (
    THREAD_VARIABLES,
    Limits,
    parse_size,
    read_limits,
    set_threads,
    usable_threads,
)

GIB = 1 << 30


def write(root: Path, files: dict[str, str]) -> None:
    for name, text in files.items():
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text(text + "\n")


@pytest.fixture
def membership(tmp_path: Path) -> Path:
    return tmp_path / "membership"


def test_version_2_as_a_container_sees_it(tmp_path: Path, membership: Path) -> None:
    membership.write_text("0::/\n")
    write(tmp_path / "fs", {"cpu.max": "150000 100000", "memory.max": str(8 * GIB)})
    assert read_limits(membership, tmp_path / "fs") == Limits(1.5, 8 * GIB)


def test_the_smallest_limit_of_the_groups_above_counts(
    tmp_path: Path, membership: Path
) -> None:
    membership.write_text("0::/slurm/job_1/step_0\n")
    files = {
        "slurm/memory.max": str(64 * GIB),
        "slurm/job_1/memory.max": str(16 * GIB),
        "slurm/job_1/cpu.max": "400000 100000",
        "slurm/job_1/step_0/memory.max": "max",
        "slurm/job_1/step_0/cpu.max": "max 100000",
    }
    write(tmp_path / "fs", files)
    assert read_limits(membership, tmp_path / "fs") == Limits(4.0, 16 * GIB)


def test_version_1(tmp_path: Path, membership: Path) -> None:
    # In a Docker container the group's own folder is not visible.
    membership.write_text("4:memory:/docker/a\n3:cpu,cpuacct:/docker/a\n1:name=x:/\n")
    files = {
        "memory/memory.limit_in_bytes": str(2 * GIB),
        "cpu/cpu.cfs_quota_us": "200000",
        "cpu/cpu.cfs_period_us": "100000",
    }
    write(tmp_path / "fs", files)
    assert read_limits(membership, tmp_path / "fs") == Limits(2.0, 2 * GIB)
    files = {
        "memory/memory.limit_in_bytes": "9223372036854771712",
        "cpu/cpu.cfs_quota_us": "-1",
    }
    write(tmp_path / "fs", files)
    assert read_limits(membership, tmp_path / "fs") == Limits()


def test_without_control_groups_there_is_no_limit(tmp_path: Path) -> None:
    assert read_limits(tmp_path / "none", tmp_path) == Limits()


def test_threads_follow_the_quota_and_the_processors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(os, "sched_getaffinity", lambda pid: set(range(8)), False)
    assert usable_threads(Limits()) == 8
    assert usable_threads(Limits(cpus=2.5)) == 2
    assert usable_threads(Limits(cpus=0.5)) == 1
    assert usable_threads(Limits(cpus=64)) == 8


def test_threads_are_set_for_every_library(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in THREAD_VARIABLES:
        monkeypatch.setenv(name, "99")
    set_threads(3)
    assert {os.environ[name] for name in THREAD_VARIABLES} == {"3"}


def test_sizes() -> None:
    assert parse_size("1024") == 1024
    assert parse_size("16G") == parse_size("16 GiB") == parse_size("16gb") == 16 * GIB
    assert parse_size("1.5g") == 3 * GIB // 2
    for text in ("", "0", "lots", "-1G", "16X"):
        with pytest.raises(ValueError, match="16G"):
            parse_size(text)

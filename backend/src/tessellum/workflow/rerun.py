"""What a generated script checks before it repeats a run."""

from __future__ import annotations

import hashlib
from pathlib import Path

from tessellum.workflow.run import package_versions


def check_files(folder: Path, files: dict[str, str]) -> None:
    """Check that files are there and have not changed.

    Args:
        folder: The folder that the names start from.
        files: The SHA-256 of each file, by name.

    Raises:
        FileNotFoundError: If a file is missing.
        ValueError: If a file has changed.
    """
    for name, expected in files.items():
        if hashlib.sha256((folder / name).read_bytes()).hexdigest() != expected:
            raise ValueError(f"{folder / name}: changed since the script was written")


def version_differences(expected: dict[str, str | None]) -> list[str]:
    """Compare installed packages with those of the original run.

    Args:
        expected: The version of each package.

    Returns:
        A sentence for each that differs.
    """
    installed = package_versions()
    return [
        f"{name} is {installed.get(name) or 'missing'}, was {version or 'missing'}"
        for name, version in expected.items()
        if installed.get(name) != version
    ]

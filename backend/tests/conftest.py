"""Shared pytest fixtures."""

from collections.abc import Iterator
from pathlib import Path

import pytest

FIXTURE_DIR = Path(__file__).resolve().parents[2] / "benchmarks" / "fixtures"


@pytest.fixture(scope="session", autouse=True)
def data_dir(tmp_path_factory: pytest.TempPathFactory) -> Iterator[Path]:
    """Keep sessions written by tests out of the user data directory."""
    folder = tmp_path_factory.mktemp("data-dir")
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("TESSELLUM_WORKSPACE", str(folder))
        yield folder


@pytest.fixture(scope="session")
def fixture_dir() -> Path:
    """Directory of the committed fixtures."""
    return FIXTURE_DIR


@pytest.fixture(scope="session")
def small_dataset_path() -> Path:
    """Path of the committed small fixture: 10,000 cells x 2,000 genes."""
    path = FIXTURE_DIR / "small.h5ad"
    if not path.exists():
        pytest.fail(f"{path} is missing; run benchmarks/make_fixtures.py")
    return path

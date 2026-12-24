"""Tests for the release notes script."""

import importlib.util
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "release_notes.py"
spec = importlib.util.spec_from_file_location("release_notes", SCRIPT)
assert spec is not None and spec.loader is not None
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


@pytest.fixture
def repository(tmp_path: Path) -> Path:
    package = tmp_path / "backend/src/tessellum"
    package.mkdir(parents=True)
    (package / "__init__.py").write_text('"""Doc."""\n\n__version__ = "0.1.0"\n')
    (tmp_path / "CHANGELOG.md").write_text(
        "# Changelog\n\n## [Unreleased]\n\n- Later.\n\n"
        "## [0.1.0] - 2027-01-01\n\n### Added\n\n- First.\n\n## [0.0.1]\n\n- Old.\n"
    )
    return tmp_path


def test_notes_are_the_section_of_the_tagged_version(repository: Path) -> None:
    assert module.release_notes("v0.1.0", repository) == "### Added\n\n- First."


def test_a_tag_that_is_not_the_version_is_refused(repository: Path) -> None:
    with pytest.raises(ValueError, match=r"v0\.2\.0 does not match .* 0\.1\.0"):
        module.release_notes("v0.2.0", repository)


def test_a_version_missing_from_the_changelog_is_refused(repository: Path) -> None:
    (repository / "CHANGELOG.md").write_text("## [Unreleased]\n\n- Later.\n")
    with pytest.raises(ValueError, match="no section"):
        module.release_notes("v0.1.0", repository)

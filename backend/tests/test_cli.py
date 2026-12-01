"""Tests for the command-line interface."""

from typer.testing import CliRunner

from explorer import __version__
from explorer.cli import app


def test_version_prints_package_version() -> None:
    result = CliRunner().invoke(app, ["--version"])
    assert result.exit_code == 0
    assert result.stdout.strip() == f"explorer {__version__}"

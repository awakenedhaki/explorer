"""Tests for the command-line interface."""

from typer.testing import CliRunner

from tessellum import __version__
from tessellum.cli import app


def test_version_prints_package_version() -> None:
    result = CliRunner().invoke(app, ["--version"])
    assert result.exit_code == 0
    assert result.stdout.strip() == f"tessellum {__version__}"

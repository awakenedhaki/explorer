"""Command-line interface for Explorer."""

from typing import Annotated

import typer

from explorer import __version__

app = typer.Typer(
    name="explorer",
    help="Explore single-cell and spatial data on your own machine.",
    no_args_is_help=True,
    add_completion=False,
)


def _print_version(value: bool) -> None:
    """Print the package version and exit when ``--version`` is given.

    Args:
        value: Whether the flag was passed.

    Raises:
        typer.Exit: Always, after printing, when ``value`` is true.
    """
    if value:
        typer.echo(f"explorer {__version__}")
        raise typer.Exit


@app.callback()
def main(
    version: Annotated[
        bool,
        typer.Option(
            "--version",
            callback=_print_version,
            is_eager=True,
            help="Show the version and exit.",
        ),
    ] = False,
) -> None:
    """Explore single-cell and spatial data on your own machine."""

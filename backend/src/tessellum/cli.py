"""Command-line interface for Tessellum."""

import os
import shutil
import uuid
from pathlib import Path
from typing import Annotated

import typer

from tessellum import __version__

app = typer.Typer(
    name="tessellum",
    help="Explore single-cell and spatial data on your own machine.",
    no_args_is_help=True,
    add_completion=False,
)

USER_ERRORS = (FileNotFoundError, FileExistsError, ValueError, KeyError, RuntimeError)


def _print_version(value: bool) -> None:
    """Print the package version and exit when ``--version`` is given.

    Args:
        value: Whether the flag was passed.

    Raises:
        typer.Exit: Always, after printing, when ``value`` is true.
    """
    if value:
        typer.echo(f"tessellum {__version__}")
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


def _fail(error: BaseException) -> typer.Exit:
    message = error.args[0] if isinstance(error, KeyError) and error.args else error
    typer.echo(f"error: {message}", err=True)
    return typer.Exit(1)


@app.command()
def prepare(
    source: Annotated[Path, typer.Argument(help="Dataset or 10x output folder.")],
    out: Annotated[
        Path | None,
        typer.Option(help="Store to write; by default beside the input."),
    ] = None,
    layer: Annotated[
        str | None, typer.Option(help="Layer to store instead of the main matrix.")
    ] = None,
    table: Annotated[
        str | None, typer.Option(help="SpatialData table, when there are several.")
    ] = None,
    force: Annotated[
        bool, typer.Option("--force", help="Replace an existing prepared store.")
    ] = False,
) -> None:
    """Write a prepared store, so each gene is one fast read. Never writes the input.

    Raises:
        typer.Exit: With status 1, and a message, when the input or output is
            refused.
    """
    from tessellum.data.anndata_reader import AnnDataReader
    from tessellum.data.dataset import open_dataset
    from tessellum.data.spatial_reader import SpatialDataReader
    from tessellum.data.store import check_output, default_output, write_store
    from tessellum.data.vendor import convert_vendor, detect_vendor

    out = out or default_output(source)
    try:
        if not source.exists():
            raise FileNotFoundError(f"{source}: no such file or directory")
        check_output(source, out, force=force)
        vendor = detect_vendor(source)
        if vendor is None:
            dataset = open_dataset(source, table=table)
            if not isinstance(dataset, AnnDataReader):
                raise ValueError(f"{source} is already a prepared store")
            with dataset:
                write_store(dataset, out, layer, force=force)
        else:
            scratch = out.parent / f".{out.name}.{vendor}-{uuid.uuid4().hex[:8]}"
            out.parent.mkdir(parents=True, exist_ok=True)
            try:
                typer.echo(f"reading 10x {vendor} output with spatialdata-io")
                convert_vendor(source, vendor, scratch)
                with SpatialDataReader(scratch, table=table) as dataset:
                    write_store(dataset, out, layer, force=force, source=source)
            finally:
                shutil.rmtree(scratch, ignore_errors=True)
    except USER_ERRORS as error:
        raise _fail(error) from error
    typer.echo(f"wrote {out}")


@app.command()
def info(
    path: Annotated[Path, typer.Argument(help="Dataset or prepared store.")],
    table: Annotated[
        str | None, typer.Option(help="SpatialData table, when there are several.")
    ] = None,
) -> None:
    """Describe a dataset: counts, columns, embeddings, samples and layers.

    Raises:
        typer.Exit: With status 1, and a message, when the path cannot be read.
    """
    from tessellum.data.anndata_reader import AnnDataReader
    from tessellum.data.dataset import open_dataset
    from tessellum.data.spatial_reader import SpatialDataReader
    from tessellum.data.store import PreparedStore

    try:
        dataset = open_dataset(path, table=table)
    except USER_ERRORS as error:
        raise _fail(error) from error

    if isinstance(dataset, PreparedStore):
        kind = f"prepared store (holds {dataset.manifest['matrix']})"
    elif isinstance(dataset, SpatialDataReader):
        kind = f"SpatialData store, table {dataset.table!r}"
    else:
        kind = "AnnData"
    lines = [
        f"{path}",
        f"  type        {kind}",
        f"  cells       {dataset.n_obs:,}",
        f"  genes       {dataset.n_vars:,}",
        f"  layers      {', '.join(dataset.layers()) or '-'}",
        f"  embeddings  {', '.join(dataset.embeddings()) or '-'}",
    ]
    samples = dataset.samples()
    if samples:
        counts = [f"{s} ({len(dataset.spatial(s).indices):,})" for s in samples]
        lines.append(f"  samples     {', '.join(counts)}")
    else:
        lines.append("  samples     - (no spatial coordinates)")
    lines.append("  columns")
    for column in dataset.obs_columns():
        detail: str = column.kind
        if column.kind == "categorical":
            detail = f"categorical, {column.n_categories} categories"
        elif column.kind == "unsupported":
            detail = f"unsupported: {column.reason}"
        lines.append(f"    {column.name:<20} {detail}")
    if isinstance(dataset, AnnDataReader):
        if not dataset.has_main_matrix():
            lines.append(
                "  note        no main matrix X; choose a layer to colour by genes"
            )
        elif dataset.matrix_encoding() == "csr_matrix":
            lines.append(
                "  note        stored by cell; "
                "`tessellum prepare` makes gene reads fast"
            )
    dataset.close()
    typer.echo("\n".join(lines))


@app.command()
def launch(
    path: Annotated[Path, typer.Argument(help="Dataset or prepared store.")],
    port: Annotated[
        int | None, typer.Option(help="Port; a free one if omitted.")
    ] = None,
    no_browser: Annotated[
        bool, typer.Option("--no-browser", help="Do not open a browser.")
    ] = False,
    table: Annotated[
        str | None, typer.Option(help="SpatialData table, when there are several.")
    ] = None,
    workspace: Annotated[
        Path | None,
        typer.Option(help="Folder for analysis runs; your data folder if omitted."),
    ] = None,
    dev: Annotated[
        bool,
        typer.Option(
            "--dev",
            help="Front-end development: use the token in TESSELLUM_DEV_TOKEN, "
            "open no browser.",
        ),
    ] = False,
) -> None:
    """Open a dataset in the browser, served on this machine only.

    Raises:
        typer.Exit: With status 1, and a message, when the path cannot be read.
    """
    from tessellum.data.dataset import open_dataset
    from tessellum.server.launch import serve

    token = None
    if dev:
        token = os.environ.get("TESSELLUM_DEV_TOKEN")
        if not token:
            raise _fail(ValueError("--dev needs a token in TESSELLUM_DEV_TOKEN"))
    try:
        dataset = open_dataset(path, table=table)
    except USER_ERRORS as error:
        raise _fail(error) from error
    try:
        serve(
            dataset,
            port=port,
            open_browser=not (no_browser or dev),
            token=token,
            workspace=workspace,
        )
    finally:
        dataset.close()

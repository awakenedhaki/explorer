"""The FastAPI application, over one dataset or a folder of them."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, Response

from tessellum import __version__
from tessellum.data.dataset import Dataset
from tessellum.jobs import JobRunner
from tessellum.server.base_path import BasePath
from tessellum.server.deps import (
    ClientGoneError,
    OpenDataset,
    OpenDatasets,
    gone_response,
    require_token,
)
from tessellum.server.routes import (
    cells,
    datasets,
    de,
    genes,
    images,
    meta,
    regions,
    select,
    session,
    summaries,
    transforms,
    workflow,
)
from tessellum.workflow.jobs import StepRunner
from tessellum.workflow.run import RunBusyError
from tessellum.workflow.step import MEMORY_BUDGET

STATIC_DIR = Path(__file__).resolve().parent / "static"
"""The built front end; ``npm --prefix frontend run build`` writes it here."""

POLICY = "; ".join(
    [
        "default-src 'self'",
        "img-src 'self' blob: data:",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'self'",
    ]
)
"""What the interface may load: its own files, and what it makes itself."""


def create_app(
    dataset: Dataset | None,
    token: str,
    static_dir: Path = STATIC_DIR,
    workspace: Path | None = None,
    *,
    data_dir: Path | None = None,
    base_path: str = "",
    step_memory: int = MEMORY_BUDGET,
    desktop: bool = False,
    on_worker: Callable[[int, bool], None] | None = None,
) -> FastAPI:
    """Build the API over one open dataset, or a folder to choose from.

    Every ``/api`` route needs ``Authorization: Bearer <token>``, except
    ``/api/health`` and ``/api/ready``. Errors are JSON with a ``detail``
    naming the file and the problem: 404 for unknown names, 422 for values
    that cannot be served.

    Args:
        dataset: The open dataset, or None to choose from ``data_dir``.
        token: The launch token.
        static_dir: The built front end, served at ``/`` with ``index.html``
            for any path that is not a file, so the app's own routes work.
        workspace: Folder for analysis runs; the user data directory when None.
        data_dir: Folder of datasets to choose from.
        base_path: Path the app is served below, from ``clean_base_path``.
        step_memory: Bytes a workflow step plans for, unless a request says.
        desktop: Whether the desktop app started this. It may then be without a
            folder, and be stopped with ``POST /api/shutdown``, which calls
            ``app.state.stop``.
        on_worker: Told when a workflow step's process starts and ends.

    Returns:
        The application.
    """
    jobs = JobRunner()
    steps = StepRunner(on_worker)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        jobs.shutdown()  # running jobs stop at their next check
        steps.shutdown()

    app = FastAPI(title="Tessellum", version=__version__, lifespan=lifespan)
    app.state.jobs = jobs
    app.state.steps = steps
    app.state.workspace = workspace
    app.state.dataset = None if dataset is None else OpenDataset(dataset)
    app.state.datasets = OpenDatasets()
    app.state.data_dir = data_dir
    app.state.step_memory = step_memory
    app.state.desktop = desktop
    app.state.token = token
    if base_path:
        app.add_middleware(BasePath, base=base_path)

    app.include_router(meta.public, prefix="/api")
    app.include_router(datasets.public, prefix="/api")
    secured = [Depends(require_token)]
    routers = (
        meta.router,
        datasets.router,
        regions.router,
        transforms.router,
        cells.router,
        genes.router,
        images.router,
        select.router,
        session.router,
        summaries.router,
        workflow.router,
        de.router,
    )
    for router in routers:
        app.include_router(router, prefix="/api", dependencies=secured)
    if desktop:
        app.include_router(meta.desktop, prefix="/api", dependencies=secured)

    @app.exception_handler(KeyError)
    async def not_found(request: Request, error: KeyError) -> JSONResponse:
        detail = error.args[0] if error.args else "not found"
        return JSONResponse({"detail": str(detail)}, status_code=404)

    @app.exception_handler(ValueError)
    async def unprocessable(request: Request, error: ValueError) -> JSONResponse:
        return JSONResponse({"detail": str(error)}, status_code=422)

    @app.exception_handler(FileNotFoundError)
    async def no_file(request: Request, error: FileNotFoundError) -> JSONResponse:
        return JSONResponse({"detail": str(error)}, status_code=404)

    @app.exception_handler(FileExistsError)
    @app.exception_handler(RunBusyError)
    async def conflict(request: Request, error: Exception) -> JSONResponse:
        return JSONResponse({"detail": str(error)}, status_code=409)

    @app.exception_handler(ClientGoneError)
    async def client_gone(request: Request, error: ClientGoneError) -> Response:
        return gone_response()

    @app.get("/{path:path}", include_in_schema=False)
    async def front_end(path: str) -> Response:
        return _static_file(static_dir, path)

    return app


def _static_file(static_dir: Path, path: str) -> Response:
    if path.startswith("api/"):
        return JSONResponse({"detail": f"no API route /{path}"}, status_code=404)
    index = static_dir / "index.html"
    if not index.is_file():
        return JSONResponse(
            {
                "detail": f"the interface is not built: {index} is missing. Run "
                "`npm --prefix frontend ci && npm --prefix frontend run build`."
            },
            status_code=404,
        )
    headers = {"Content-Security-Policy": POLICY}
    root = static_dir.resolve()
    target = (root / path).resolve()
    if path and target.is_file() and root in target.parents:
        return FileResponse(target, headers=headers)
    return FileResponse(index, headers={**headers, "Cache-Control": "no-cache"})


def openapi_schema() -> dict[str, Any]:
    """Return the API schema, which does not depend on any dataset.

    Returns:
        The OpenAPI document.
    """
    return create_app(None, "").openapi()

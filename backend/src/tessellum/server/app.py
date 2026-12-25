"""The FastAPI application over one dataset."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, cast

from fastapi import Depends, FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, Response

from tessellum import __version__
from tessellum.data.dataset import Dataset
from tessellum.jobs import JobRunner
from tessellum.server.deps import (
    ClientGoneError,
    ExpressionCache,
    gone_response,
    require_token,
)
from tessellum.server.routes import (
    cells,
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

STATIC_DIR = Path(__file__).resolve().parent / "static"
"""The built front end; ``npm --prefix frontend run build`` writes it here."""


def create_app(
    dataset: Dataset,
    token: str,
    static_dir: Path = STATIC_DIR,
    workspace: Path | None = None,
) -> FastAPI:
    """Build the API over one open dataset.

    Every ``/api`` route needs ``Authorization: Bearer <token>``, except
    ``/api/health``. Errors are JSON with a ``detail`` naming the file and
    the problem: 404 for unknown names, 422 for values that cannot be served.

    Args:
        dataset: The open dataset.
        token: The launch token.
        static_dir: The built front end, served at ``/`` with ``index.html``
            for any path that is not a file, so the app's own routes work.
        workspace: Folder for analysis runs; the user data directory when None.

    Returns:
        The application.
    """
    jobs = JobRunner()
    steps = StepRunner()

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        jobs.shutdown()  # running jobs stop at their next check
        steps.shutdown()

    app = FastAPI(title="Tessellum", version=__version__, lifespan=lifespan)
    app.state.jobs = jobs
    app.state.steps = steps
    app.state.workspace = workspace
    app.state.dataset = dataset
    app.state.token = token
    app.state.expression_cache = ExpressionCache()
    app.state.sample_info = {}
    if dataset is not None:
        app.state.gene_names = [str(g) for g in dataset.var_names()]
        ids = dataset.gene_ids()
        app.state.gene_ids = None if ids is None else [str(g) for g in ids]
        app.state.obs_names = dataset.obs_names()

    app.include_router(meta.public, prefix="/api")
    secured = [Depends(require_token)]
    routers = (
        meta.router,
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
    root = static_dir.resolve()
    target = (root / path).resolve()
    if path and target.is_file() and root in target.parents:
        return FileResponse(target)
    return FileResponse(index, headers={"Cache-Control": "no-cache"})


def openapi_schema() -> dict[str, Any]:
    """Return the API schema, which does not depend on any dataset.

    Returns:
        The OpenAPI document.
    """
    return create_app(cast(Dataset, None), "").openapi()

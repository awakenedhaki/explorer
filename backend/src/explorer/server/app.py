"""The FastAPI application over one dataset."""

from __future__ import annotations

from typing import Any, cast

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse, Response

from explorer import __version__
from explorer.data.dataset import Dataset
from explorer.server.deps import (
    ClientGoneError,
    ExpressionCache,
    gone_response,
    require_token,
)
from explorer.server.routes import cells, genes, meta


def create_app(dataset: Dataset, token: str) -> FastAPI:
    """Build the API over one open dataset.

    Every ``/api`` route needs ``Authorization: Bearer <token>``, except
    ``/api/health``. Errors are JSON with a ``detail`` naming the file and
    the problem: 404 for unknown names, 422 for values that cannot be served.

    Args:
        dataset: The open dataset.
        token: The launch token.

    Returns:
        The application.
    """
    app = FastAPI(title="Explorer", version=__version__)
    app.state.dataset = dataset
    app.state.token = token
    app.state.expression_cache = ExpressionCache()
    if dataset is not None:
        app.state.gene_names = [str(g) for g in dataset.var_names()]

    app.include_router(meta.public, prefix="/api")
    secured = [Depends(require_token)]
    for router in (meta.router, cells.router, genes.router):
        app.include_router(router, prefix="/api", dependencies=secured)

    @app.exception_handler(KeyError)
    async def not_found(request: Request, error: KeyError) -> JSONResponse:
        detail = error.args[0] if error.args else "not found"
        return JSONResponse({"detail": str(detail)}, status_code=404)

    @app.exception_handler(ValueError)
    async def unprocessable(request: Request, error: ValueError) -> JSONResponse:
        return JSONResponse({"detail": str(error)}, status_code=422)

    @app.exception_handler(ClientGoneError)
    async def client_gone(request: Request, error: ClientGoneError) -> Response:
        return gone_response()

    return app


def openapi_schema() -> dict[str, Any]:
    """Return the API schema, which does not depend on any dataset.

    Returns:
        The OpenAPI document.
    """
    return create_app(cast(Dataset, None), "").openapi()

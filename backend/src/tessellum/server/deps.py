"""Shared request plumbing: the token check, the dataset and blocking reads."""

from __future__ import annotations

import secrets
import threading
from collections import OrderedDict
from collections.abc import Callable
from typing import Annotated

import numpy as np
from fastapi import Depends, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool

from tessellum.data.dataset import Dataset

CACHE_SIZE = 32


class ClientGoneError(Exception):
    """The client disconnected before its response was ready."""


def require_token(request: Request) -> None:
    """Reject requests without the launch token.

    Args:
        request: The request, which must carry ``Authorization: Bearer <token>``.

    Raises:
        HTTPException: 401 when the token is missing or wrong.
    """
    expected: str = request.app.state.token
    scheme, _, given = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not secrets.compare_digest(
        given.encode(), expected.encode()
    ):
        raise HTTPException(
            401, "missing or wrong token", headers={"WWW-Authenticate": "Bearer"}
        )


def dataset(request: Request) -> Dataset:
    """Return the open dataset.

    Args:
        request: The request.

    Returns:
        The dataset the app was created with.
    """
    ds: Dataset = request.app.state.dataset
    return ds


DatasetDep = Annotated[Dataset, Depends(dataset)]
"""Route parameter type that receives the open dataset."""


async def read[T](request: Request, fn: Callable[..., T], *args: object) -> T:
    """Run a blocking read in the thread pool, abandoning it for gone clients.

    Args:
        request: The request.
        fn: The blocking function.
        *args: Its arguments.

    Returns:
        What ``fn`` returns.

    Raises:
        ClientGoneError: If the client disconnected while ``fn`` ran.
    """
    result = await run_in_threadpool(fn, *args)
    if await request.is_disconnected():
        raise ClientGoneError
    return result


def gone_response() -> Response:
    """Return the response for a client that has gone: nothing, status 499."""
    return Response(status_code=499)


class ExpressionCache:
    """Least-recently-used cache of expression vectors, safe across threads."""

    def __init__(self, size: int = CACHE_SIZE) -> None:
        """Create an empty cache.

        Args:
            size: Vectors kept.
        """
        self.size = size
        self._items: OrderedDict[tuple[str, str | None], np.ndarray] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, ds: Dataset, gene: str, layer: str | None) -> np.ndarray:
        """Return a gene's values, reading them only when not cached.

        Args:
            ds: The dataset.
            gene: Gene name.
            layer: Layer name, or ``None``.

        Returns:
            ``float32`` values, one per cell. Treat as read-only.
        """
        key = (gene, layer)
        with self._lock:
            if key in self._items:
                self._items.move_to_end(key)
                return self._items[key]
        values = ds.expression(gene, layer)
        with self._lock:
            self._items[key] = values
            self._items.move_to_end(key)
            while len(self._items) > self.size:
                self._items.popitem(last=False)
        return values

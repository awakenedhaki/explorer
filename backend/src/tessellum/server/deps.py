"""Shared request plumbing: the token check, the dataset and blocking reads."""

from __future__ import annotations

import hashlib
import secrets
import threading
from collections import OrderedDict
from collections.abc import Callable
from pathlib import Path
from typing import Annotated, Any

import numpy as np
from fastapi import Depends, HTTPException, Query, Request, Response
from starlette.concurrency import run_in_threadpool

from tessellum.data.dataset import Dataset
from tessellum.data.store import PreparedStore
from tessellum.workflow.overlay import overlay
from tessellum.workflow.run import AnalysisRun, run_path

CACHE_SIZE = 32
KEEP_OPEN = 4
"""Datasets chosen from a folder that stay open."""
DATASET_HEADER = "X-Tessellum-Dataset"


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


class OpenDataset:
    """An open dataset, with what is kept in memory about it.

    Attributes:
        dataset: The dataset.
        gene_names: Its genes.
        gene_ids: Their identifiers, or None.
        obs_names: Its cells.
        expression: Values of the genes read last.
        samples: What is known of each spatial sample asked for.
    """

    def __init__(self, dataset: Dataset) -> None:
        """Read the names.

        Args:
            dataset: The dataset.
        """
        self.dataset = dataset
        self.gene_names = [str(g) for g in dataset.var_names()]
        ids = dataset.gene_ids()
        self.gene_ids = None if ids is None else [str(g) for g in ids]
        self.obs_names = dataset.obs_names()
        self.expression = ExpressionCache()
        self.samples: dict[str, Any] = {}


class OpenDatasets:
    """The datasets chosen from a folder that are open, a few at a time.

    Browser tabs may show different ones, so each request names its own.
    """

    def __init__(self) -> None:
        """Start with none open."""
        self._items: OrderedDict[str, OpenDataset] = OrderedDict()
        self._lock = threading.Lock()

    def add(self, path: Path, dataset: Dataset) -> str:
        """Keep a dataset open.

        Args:
            path: Its path.
            dataset: The dataset.

        Returns:
            Its id: the same for the same contents at the same path. A store
            that was prepared again has a new one, so that a browser does not
            show the tiles it kept of the old one, which is closed.
        """
        made = dataset.manifest["created"] if isinstance(dataset, PreparedStore) else ""
        text = f"{path}\0{dataset.checksum()}\0{made}"
        key = hashlib.sha256(text.encode()).hexdigest()[:16]
        opened = OpenDataset(dataset)
        with self._lock:
            for old, item in list(self._items.items()):
                if old != key and item.dataset.path == dataset.path:
                    del self._items[old]
            self._items[key] = opened
            self._items.move_to_end(key)
            # Not closed here, since a request may be reading: its file closes
            # when the last reference to it goes.
            while len(self._items) > KEEP_OPEN:
                self._items.popitem(last=False)
        return key

    def get(self, key: str) -> OpenDataset | None:
        """Return an open dataset.

        Args:
            key: Its id.

        Returns:
            The dataset, or None if it is not open.
        """
        with self._lock:
            if key in self._items:
                self._items.move_to_end(key)
            return self._items.get(key)


def opened(request: Request) -> OpenDataset:
    """Return the dataset a request is about.

    Args:
        request: The request. When datasets are chosen from a folder, its
            ``X-Tessellum-Dataset`` header says which.

    Returns:
        The open dataset.

    Raises:
        HTTPException: 409 when it names none, or one that is not open.
    """
    only: OpenDataset | None = request.app.state.dataset
    if only is not None:
        return only
    datasets: OpenDatasets = request.app.state.datasets
    found = datasets.get(request.headers.get(DATASET_HEADER, ""))
    if found is None:
        raise HTTPException(409, "this dataset is not open; choose it again")
    return found


OpenDep = Annotated[OpenDataset, Depends(opened)]
"""Route parameter type that receives the dataset with what is kept about it."""


def dataset(found: OpenDep) -> Dataset:
    """Return the dataset a request is about.

    Args:
        found: The open dataset.

    Returns:
        The dataset.
    """
    return found.dataset


DatasetDep = Annotated[Dataset, Depends(dataset)]
"""Route parameter type that receives the open dataset."""


def analysis_run(run: str, request: Request, ds: DatasetDep) -> AnalysisRun:
    """Return a run of the open dataset by name.

    Args:
        run: The run's name.
        request: The request.
        ds: The open dataset.

    Returns:
        The run.

    Raises:
        FileNotFoundError: If there is no such run.
    """
    return AnalysisRun(run_path(ds, run, request.app.state.workspace))


RunDep = Annotated[AnalysisRun, Depends(analysis_run)]
"""Route parameter type that receives the run named in the path."""


def view(
    request: Request,
    ds: DatasetDep,
    run: Annotated[
        str | None, Query(description="Add this run's columns and embeddings.")
    ] = None,
) -> Dataset:
    """Return the open dataset, with a run's outputs when one is named.

    Args:
        request: The request.
        ds: The open dataset.
        run: The run's name.

    Returns:
        The dataset or its overlay.
    """
    return ds if run is None else overlay(ds, analysis_run(run, request, ds))


ViewDep = Annotated[Dataset, Depends(view)]
"""Route parameter type for routes that read columns or embeddings."""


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

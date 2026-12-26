"""A scripted session against a real server, sampling its memory with psutil."""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import numpy as np
import psutil

TOKEN = "bench"
SAMPLE_SECONDS = 0.02
START_TIMEOUT = 120.0
RANK_CELLS = 100_000


@dataclass
class SessionResult:
    """What a scripted session measured.

    Attributes:
        ready_seconds: From running ``tessellum launch`` to the first answer.
        peak_bytes: Peak resident memory of the server, ranking included.
        peak_before_ranking_bytes: The peak before the ranking started.
        rank_seconds: Time the ranking took.
    """

    ready_seconds: float
    peak_bytes: int
    peak_before_ranking_bytes: int
    rank_seconds: float


class _MemorySampler(threading.Thread):
    """Keeps the highest resident memory seen of a process."""

    def __init__(self, pid: int) -> None:
        super().__init__(daemon=True)
        self.process = psutil.Process(pid)
        self.peak = 0
        self.stopped = threading.Event()

    def run(self) -> None:
        while not self.stopped.wait(SAMPLE_SECONDS):
            try:
                self.peak = max(self.peak, self.process.memory_info().rss)
            except psutil.NoSuchProcess:
                return


def _wait_ready(client: httpx.Client, server: subprocess.Popen[bytes]) -> None:
    deadline = time.monotonic() + START_TIMEOUT
    while time.monotonic() < deadline:
        if server.poll() is not None:
            raise RuntimeError(f"the server stopped with status {server.returncode}")
        try:
            if client.get("/api/health").status_code == 200:
                return
        except httpx.TransportError:
            time.sleep(0.02)
    raise TimeoutError("the server did not start")


def _explore(client: httpx.Client, n_genes: int) -> list[int]:
    """Use every part of the interface but the ranking; return selected cells."""

    def get(path: str) -> httpx.Response:
        return client.get(path).raise_for_status()

    def post(path: str, body: dict[str, Any]) -> httpx.Response:
        return client.post(path, json=body).raise_for_status()

    info = get("/api/dataset").json()
    embedding = "X_umap"
    get(f"/api/embeddings/{embedding}")
    get("/api/lod")
    for column in info["columns"]:
        if column["kind"] != "unsupported":
            get(f"/api/obs/{column['name']}")
    get("/api/obs/cluster/categories")
    for sample in info["samples"]:
        for part in ("", "/indices", "/info"):
            get(f"/api/spatial/{sample}{part}")

    genes: list[str] = []
    for k in range(10 * n_genes):
        found = get(f"/api/genes?query={k}").json()["genes"]
        genes.extend(g["name"] for g in found if g["name"] not in genes)
        if len(genes) >= n_genes:
            break
    genes = genes[:n_genes]
    for gene in genes:
        get(f"/api/expression/{gene}")

    far = 1e6
    box = [[-far, -far], [far, -far], [far, far], [-far, far]]
    found = post(
        "/api/select", {"space": "embedding", "name": embedding, "polygon": box}
    )
    cells: list[int] = np.frombuffer(found.content, np.uint32).tolist()
    post("/api/summaries/composition", {"column": "sample", "cells": cells})
    post(
        "/api/summaries/expression",
        {"genes": genes[:10], "group_column": "cluster", "cells": cells},
    )
    return cells


def _rank(client: httpx.Client, cells: list[int]) -> float:
    n = min(RANK_CELLS, len(cells) // 2)
    chosen = np.random.default_rng(0).choice(cells, n, replace=False)
    start = time.perf_counter()
    job = client.post("/api/summaries/rank", json={"a": np.sort(chosen).tolist()})
    status = job.raise_for_status().json()
    while status["state"] in ("queued", "running"):
        time.sleep(0.1)
        status = client.get(f"/api/jobs/{status['id']}").json()
    if status["state"] != "done":
        raise RuntimeError(f"the ranking ended {status['state']}: {status['error']}")
    return time.perf_counter() - start


def scripted_session(path: Path, n_genes: int = 20) -> SessionResult:
    """Launch a server on a dataset, use it as the interface does, and measure.

    Args:
        path: Dataset file or prepared store.
        n_genes: Number of genes to colour by.

    Returns:
        Start time, peak memory and the ranking's time.

    Raises:
        RuntimeError: If the server or the ranking stops early.
        TimeoutError: If the server does not start.
    """
    from tessellum.server.launch import free_port

    port = free_port()
    command = [sys.executable, "-m", "tessellum", "launch", str(path), "--dev"]
    with tempfile.TemporaryDirectory() as data_dir:
        env = os.environ | {
            "TESSELLUM_DEV_TOKEN": TOKEN,
            "TESSELLUM_WORKSPACE": data_dir,
        }
        start = time.perf_counter()
        server = subprocess.Popen(
            [*command, "--port", str(port)],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        sampler = _MemorySampler(server.pid)
        sampler.start()
        try:
            with httpx.Client(
                base_url=f"http://127.0.0.1:{port}",
                headers={"Authorization": f"Bearer {TOKEN}"},
                timeout=600,
            ) as client:
                _wait_ready(client, server)
                ready = time.perf_counter() - start
                cells = _explore(client, n_genes)
                before = sampler.peak
                seconds = _rank(client, cells)
        finally:
            sampler.stopped.set()
            sampler.join()
            server.terminate()
            server.wait()
    return SessionResult(ready, sampler.peak, before, seconds)

"""Tests for the server as the desktop app starts it: it must never be left behind."""

import json
import os
import signal
import subprocess
import sys
import time
import urllib.request
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import anndata as ad
import numpy as np
import psutil
import pytest
from fastapi.testclient import TestClient

from tessellum import __version__
from tessellum.server.app import create_app

TOKEN = "secret"

Start = Callable[..., "Desktop"]


class Desktop:
    """A server started as the app starts it, by a process that stands for the app."""

    def __init__(self, folder: Path, *command: str) -> None:
        """Start it, and wait for its ready line."""
        self.output: list[dict[str, Any]] = []
        self.app = subprocess.Popen(
            [sys.executable, "-c", APP, *command],
            stdout=subprocess.PIPE,
            text=True,
            env={
                **os.environ,
                "TESSELLUM_TOKEN": TOKEN,
                "TESSELLUM_TEST_STEPS": "1",
                "TESSELLUM_WORKSPACE": str(folder / "workspace"),
                "TESSELLUM_CACHE_DIR": str(folder / "cache"),
            },
        )
        self.server = psutil.Process(self.next("started")["pid"])
        self.url = f"http://127.0.0.1:{self.next('ready')['port']}/api"

    def next(self, event: str) -> dict[str, Any]:
        """Read lines up to an event. Every line is JSON, and none has the token."""
        assert self.app.stdout is not None
        for line in self.app.stdout:
            assert TOKEN not in line
            self.output.append(json.loads(line))
            if self.output[-1]["event"] == event:
                return self.output[-1]
        raise AssertionError(f"no {event} in {self.output}")

    def call(self, path: str, body: object = None, **headers: str) -> Any:
        """Send a request, a POST when it has a body."""
        request = urllib.request.Request(
            self.url + path,
            data=None if body is None else json.dumps(body).encode(),
            headers={
                "Authorization": f"Bearer {TOKEN}",
                "Content-Type": "application/json",
                **{name.replace("_", "-"): value for name, value in headers.items()},
            },
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)

    def run_step(self) -> psutil.Process:
        """Start a step that takes minutes, and return its process."""
        body = {"path": "one.h5ad", "prepare": False}
        dataset = self.call("/datasets/open", body)["dataset"]
        header = {"X_Tessellum_Dataset": dataset}
        self.call("/runs", {"name": "first"}, **header)
        step = {"params": {"seconds": 300}}
        self.call("/runs/first/steps/noop", step, **header)
        return psutil.Process(self.next("worker-started")["pid"])


# Starts the server, says its process id, and waits like the app would.
APP = """
import json, os, subprocess, sys
command = [sys.executable, "-m", "tessellum", "serve", "--desktop", "--port", "0",
           "--ready-json", "--parent-pid", str(os.getpid()), *sys.argv[1:]]
server = subprocess.Popen(command, start_new_session=True)
print(json.dumps({"event": "started", "pid": server.pid}), flush=True)
server.wait()
"""


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    data = ad.AnnData(np.ones((5, 3), np.float32))
    (tmp_path / "data").mkdir()
    data.write_h5ad(tmp_path / "data" / "one.h5ad")
    return tmp_path


@pytest.fixture
def start(folder: Path) -> Iterator[Start]:
    started: list[Desktop] = []

    def start(*command: str) -> Desktop:
        started.append(Desktop(folder, "--data-dir", str(folder / "data"), *command))
        return started[-1]

    yield start
    for desktop in started:
        desktop.app.kill()
        desktop.app.wait()


def seconds_until_gone(*processes: psutil.Process, limit: float = 10) -> float:
    began = time.monotonic()
    _, left = psutil.wait_procs(processes, timeout=limit)
    assert not left, f"still running: {left}"
    return time.monotonic() - began


def test_the_server_ends_with_the_app(start: Start) -> None:
    desktop = start()
    assert desktop.output[-1]["version"] == __version__
    worker = desktop.run_step()
    desktop.app.kill()  # it cannot say goodbye
    assert seconds_until_gone(desktop.server, worker) < 3.5


def test_the_app_can_stop_the_server(start: Start) -> None:
    desktop = start()
    worker = desktop.run_step()
    desktop.call("/shutdown", {})
    assert seconds_until_gone(desktop.server, worker) < 5
    assert desktop.next("worker-ended")["pid"] == worker.pid


@pytest.mark.skipif(os.name == "nt", reason="signals")
def test_a_server_that_hangs_ends_with_the_app_too(start: Start) -> None:
    desktop = start()
    worker = desktop.run_step()
    worker.send_signal(signal.SIGSTOP)  # as if a library never let go
    desktop.app.kill()
    assert seconds_until_gone(desktop.server, worker) < 4


@pytest.mark.skipif(os.name != "nt", reason="job objects")
def test_windows_ends_the_workers_of_a_killed_server(start: Start) -> None:
    desktop = start()
    worker = desktop.run_step()
    worker.suspend()
    desktop.server.kill()
    seconds_until_gone(desktop.server, worker)


def test_only_the_app_can_stop_a_server(folder: Path) -> None:
    stopped: list[bool] = []
    auth = {"Authorization": f"Bearer {TOKEN}"}
    plain = TestClient(create_app(None, TOKEN, data_dir=folder), headers=auth)
    assert plain.post("/api/shutdown").status_code in (404, 405)
    app = create_app(None, TOKEN, desktop=True)
    app.state.stop = lambda: stopped.append(True)
    client = TestClient(app)
    assert client.post("/api/shutdown").status_code == 401
    assert not stopped
    assert client.post("/api/shutdown", headers=auth).status_code == 202
    assert stopped


def test_the_app_needs_no_folder() -> None:
    client = TestClient(
        create_app(None, TOKEN, desktop=True),
        headers={"Authorization": f"Bearer {TOKEN}"},
    )
    assert client.get("/api/server").json()["choose"]
    assert client.get("/api/datasets").json() == []

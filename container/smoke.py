"""Check a running `tessellum serve` from outside, with the small fixture.

Needs only Python. ``container/smoke.sh`` runs it against the image::

    python container/smoke.py http://127.0.0.1:8080 TOKEN [--all-steps] [--memory 3]
"""

from __future__ import annotations

import argparse
import array
import json
import time
import urllib.error
import urllib.request
from typing import Any

DATASET = "small.h5ad"
CELLS = 10_000
WAIT_SECONDS = 1200  # an emulated processor is slow

STEPS: list[tuple[str, dict[str, Any]]] = [
    ("qc", {"sample_column": "sample"}),
    ("normalise", {}),
    ("features", {}),
    ("pca", {}),
    ("neighbours", {}),
    ("umap_a", {}),
    ("clustering", {}),
    ("markers", {"group_column": "leiden_r1"}),
    (
        "de",
        {
            "group_column": "leiden_r1",
            "sample_column": "sample",
            "condition_column": "condition",
            "reference": "control",
            "test": "treated",
        },
    ),
]
"""The first is always run; together they use every library that starts threads
or processes, or that compiles code into a cache."""


class Server:
    """A server, and the dataset that requests are about."""

    def __init__(self, url: str, token: str) -> None:
        """Remember where it is.

        Args:
            url: Its address, with any base path.
            token: Its token.
        """
        self.url = url.rstrip("/")
        self.headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }

    def read(self, path: str, body: object = None) -> bytes:
        """Return the body of a response; POST when there is a body to send."""
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(self.url + path, data, self.headers)
        with urllib.request.urlopen(request, timeout=120) as response:
            return bytes(response.read())

    def json(self, path: str, body: object = None) -> Any:
        """Return a JSON response."""
        return json.loads(self.read(path, body))


def wait_until_ready(server: Server) -> None:
    """Wait for ``/api/ready``.

    Args:
        server: The server.

    Raises:
        TimeoutError: If it does not become ready.
    """
    deadline = time.monotonic() + WAIT_SECONDS
    problem = "no answer"
    while time.monotonic() < deadline:
        try:
            server.read("/api/ready")
            return
        except urllib.error.HTTPError as error:
            problem = error.read().decode()
        except OSError as error:
            problem = str(error)
        time.sleep(1)
    raise TimeoutError(f"{server.url} is not ready: {problem}")


def open_small(server: Server) -> None:
    """Open the small fixture, waiting while it is prepared.

    Args:
        server: The server; its later requests are about the fixture.

    Raises:
        RuntimeError: If it cannot be prepared.
    """
    while True:
        opened = server.json("/api/datasets/open", {"path": DATASET})
        if opened["dataset"] is not None:
            server.headers["X-Tessellum-Dataset"] = opened["dataset"]
            return
        if opened["job"]["state"] == "failed":
            raise RuntimeError(opened["job"]["error"])
        time.sleep(1)


def run_step(server: Server, run: str, step: str, params: dict[str, Any]) -> None:
    """Run a workflow step and wait for it.

    Args:
        server: The server.
        run: The run's name.
        step: The step's name.
        params: Its parameters.

    Raises:
        RuntimeError: If it fails.
    """
    started = time.monotonic()
    job = server.json(f"/api/runs/{run}/steps/{step}", {"params": params})
    while job["state"] in ("queued", "running"):
        time.sleep(0.5)
        job = server.json(f"/api/jobs/{job['id']}")
    if job["state"] != "done":
        raise RuntimeError(f"{step}: {job['error']}\n" + "\n".join(job["log"]))
    print(f"{step:12} {time.monotonic() - started:6.1f} s", flush=True)


def check(condition: bool, message: str) -> None:
    """Stop unless something holds.

    Args:
        condition: What has to hold.
        message: What is wrong if it does not.

    Raises:
        RuntimeError: If it does not hold.
    """
    if not condition:
        raise RuntimeError(message)


def main() -> None:
    """Run every check."""
    parser = argparse.ArgumentParser(description=main.__doc__)
    parser.add_argument("url")
    parser.add_argument("token")
    parser.add_argument("--all-steps", action="store_true")
    parser.add_argument(
        "--memory", type=float, help="GiB a step should plan for: half the limit"
    )
    options = parser.parse_args()

    server = Server(options.url, options.token)
    wait_until_ready(server)
    memory = server.json("/api/server")["step_memory_bytes"] / 2**30
    if options.memory is not None:
        check(memory == options.memory, f"a step plans for {memory} GiB")
    paths = [entry["path"] for entry in server.json("/api/datasets")]
    check(DATASET in paths, f"{DATASET} is not among {paths}")
    try:
        Server(options.url, "wrong").read("/api/datasets")
    except urllib.error.HTTPError as error:
        check(error.code == 401, f"a wrong token gives {error.code}")
    else:
        raise RuntimeError("a wrong token is accepted")
    check(b'<div id="root">' in server.read("/"), "the interface is missing")

    open_small(server)
    info = server.json("/api/dataset")
    check(info["n_obs"] == CELLS and info["prepared"], f"wrong dataset: {info}")
    values = array.array("f", server.read("/api/expression/MT-CO1"))
    check(len(values) == CELLS and max(values) > 0, "wrong expression values")

    run = f"smoke-{int(time.time())}"
    server.json("/api/runs", {"name": run})
    for step, params in STEPS if options.all_steps else STEPS[:1]:
        run_step(server, run, step, params)
    print("smoke test passed")


if __name__ == "__main__":
    main()

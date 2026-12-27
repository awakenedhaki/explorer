"""Start the server: for one dataset on this machine, or for a folder of them."""

from __future__ import annotations

import contextlib
import json
import secrets
import socket
import sys
import threading
import time
import webbrowser
from pathlib import Path

import uvicorn

from tessellum import __version__
from tessellum.data.dataset import Dataset
from tessellum.server import parent
from tessellum.server.app import create_app

HOST = "127.0.0.1"
DESKTOP_GRACE_SECONDS = 1
"""How long requests may still take when the desktop app quits."""


def check_host(host: str) -> None:
    """Refuse any address but loopback; ``launch`` serves this machine only.

    Args:
        host: The address to bind.

    Raises:
        ValueError: For any address other than ``127.0.0.1``.
    """
    if host != HOST:
        raise ValueError(f"refusing to bind {host}: this version serves {HOST} only")


def free_port() -> int:
    """Return a port that is free on the loopback interface right now.

    Returns:
        A port number.
    """
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((HOST, 0))
        return int(sock.getsockname()[1])


def make_token() -> str:
    """Return a new random token for one launch.

    Returns:
        A URL-safe token with 256 bits of randomness.
    """
    return secrets.token_urlsafe(32)


def launch_url(port: int, token: str) -> str:
    """Return the address the browser opens.

    Args:
        port: The server port.
        token: The launch token.

    Returns:
        The URL, with the token as a query parameter.
    """
    return f"http://{HOST}:{port}/?token={token}"


def serve(
    dataset: Dataset,
    *,
    port: int | None = None,
    open_browser: bool = True,
    host: str = HOST,
    token: str | None = None,
    workspace: Path | None = None,
) -> None:
    """Serve a dataset until interrupted.

    Args:
        dataset: The open dataset.
        port: Port to use; a free one when ``None``.
        open_browser: Open the default browser once the server is up.
        host: Address to bind; only ``127.0.0.1`` is allowed.
        token: A fixed token, for development and tests; a new random one
            when ``None``.
        workspace: Folder for analysis runs; the user data directory when None.
    """
    check_host(host)
    token = token or make_token()
    port = port or free_port()
    server = uvicorn.Server(
        uvicorn.Config(
            create_app(dataset, token, workspace=workspace),
            host=host,
            port=port,
            log_level="warning",
        )
    )
    url = launch_url(port, token)
    print(f"Open: {url}\nPress Ctrl+C to stop.", flush=True)
    if open_browser:
        threading.Thread(
            target=_open_when_started, args=(server, url), daemon=True
        ).start()
    server.run()


def serve_folder(
    data_dir: Path | None,
    *,
    host: str,
    port: int,
    base_path: str,
    token: str,
    step_memory: int,
    desktop: bool = False,
    parent_pid: int | None = None,
    ready_json: bool = False,
) -> None:
    """Serve a folder of datasets until stopped, and say when it is ready.

    Prints the address, then a line of JSON, ``{"event": "ready", "port": N,
    "version": V}``, once requests are answered.

    Args:
        data_dir: Folder of datasets; only read. None only with ``desktop``.
        host: Address to bind.
        port: Port; a free one when 0.
        base_path: Path to serve below, from ``clean_base_path``.
        token: The token every request needs.
        step_memory: Bytes a workflow step plans for.
        desktop: Whether the desktop app started this, and may stop it.
        parent_pid: A process to end with.
        ready_json: Print only lines of JSON, without the token. There is then
            one for each workflow step's process as well, when it starts and ends.
    """
    app = create_app(
        None,
        token,
        data_dir=data_dir,
        base_path=base_path,
        step_memory=step_memory,
        desktop=desktop,
        on_worker=_say_worker if ready_json else None,
    )
    config = uvicorn.Config(
        app,
        host=host,
        port=port,
        log_level="warning",
        timeout_graceful_shutdown=DESKTOP_GRACE_SECONDS if desktop else None,
    )
    server = uvicorn.Server(config)

    def stop() -> None:
        app.state.steps.shutdown()
        server.should_exit = True

    app.state.stop = stop
    if parent_pid is not None:
        parent.end_children_with_me()
        parent.leave_with(parent_pid, stop)
    with config.bind_socket() as sock:  # now, so that nobody can take the port
        port = sock.getsockname()[1]
        address = f"[{host}]" if ":" in host else host
        if not ready_json:
            print(
                f"Open: http://{address}:{port}{base_path}/?token={token}", flush=True
            )
        threading.Thread(
            target=_say_when_started, args=(server, port), daemon=True
        ).start()
        server.run(sockets=[sock])


def _say_when_started(server: uvicorn.Server, port: int) -> None:
    while not server.started:
        time.sleep(0.05)
    _say("ready", port=port, version=__version__)


def _say_worker(pid: int, running: bool) -> None:
    _say("worker-started" if running else "worker-ended", pid=pid)


def _say(event: str, **details: object) -> None:
    line = json.dumps({"event": event, **details}) + "\n"
    with contextlib.suppress(OSError):  # the desktop app may be gone
        sys.stdout.write(line)  # at once, since threads may write together
        sys.stdout.flush()


def _open_when_started(server: uvicorn.Server, url: str) -> None:
    for _ in range(300):
        if server.started:
            webbrowser.open(url)
            return
        time.sleep(0.1)

"""Start the server on the loopback interface with a per-launch token."""

from __future__ import annotations

import secrets
import socket
import threading
import time
import webbrowser
from pathlib import Path

import uvicorn

from tessellum.data.dataset import Dataset
from tessellum.server.app import create_app

HOST = "127.0.0.1"


def check_host(host: str) -> None:
    """Refuse any address but loopback; Phase 1 serves this machine only.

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


def _open_when_started(server: uvicorn.Server, url: str) -> None:
    for _ in range(300):
        if server.started:
            webbrowser.open(url)
            return
        time.sleep(0.1)

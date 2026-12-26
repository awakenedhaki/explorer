"""Start the server: for one dataset on this machine, or for a folder of them."""

from __future__ import annotations

import json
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
    data_dir: Path,
    *,
    host: str,
    port: int,
    base_path: str,
    token: str,
    step_memory: int,
) -> None:
    """Serve a folder of datasets until stopped, and say when it is ready.

    Prints the address, then a line of JSON, ``{"event": "ready", "port": N}``,
    once requests are answered.

    Args:
        data_dir: Folder of datasets; only read.
        host: Address to bind.
        port: Port; a free one when 0.
        base_path: Path to serve below, from ``clean_base_path``.
        token: The token every request needs.
        step_memory: Bytes a workflow step plans for.
    """
    app = create_app(
        None, token, data_dir=data_dir, base_path=base_path, step_memory=step_memory
    )
    config = uvicorn.Config(app, host=host, port=port, log_level="warning")
    with config.bind_socket() as sock:  # now, so that nobody can take the port
        port = sock.getsockname()[1]
        address = f"[{host}]" if ":" in host else host
        print(f"Open: http://{address}:{port}{base_path}/?token={token}", flush=True)
        server = uvicorn.Server(config)
        threading.Thread(
            target=_say_when_started, args=(server, port), daemon=True
        ).start()
        server.run(sockets=[sock])


def _say_when_started(server: uvicorn.Server, port: int) -> None:
    while not server.started:
        time.sleep(0.05)
    print(json.dumps({"event": "ready", "port": port}), flush=True)


def _open_when_started(server: uvicorn.Server, url: str) -> None:
    for _ in range(300):
        if server.started:
            webbrowser.open(url)
            return
        time.sleep(0.1)

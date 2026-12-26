"""Serving the app below a path, such as ``/tessellum/``, behind a proxy."""

from __future__ import annotations

import re

from starlette.responses import RedirectResponse
from starlette.types import ASGIApp, Receive, Scope, Send


def clean_base_path(text: str) -> str:
    """Return a base path with one leading slash and none at the end.

    Args:
        text: The path as given; empty, or ``/``, for none.

    Returns:
        Such as ``/node/host/8080``, or the empty string.

    Raises:
        ValueError: If it has characters that a path in a URL cannot have.
    """
    path = text.strip("/")
    if not re.fullmatch(r"[\w.~/-]*", path, re.ASCII) or "//" in path:
        raise ValueError(f"{text!r} is not a URL path, such as /tessellum")
    return f"/{path}" if path else ""


class BasePath:
    """Middleware that takes the base path off each request.

    Some proxies take it off themselves, so a path without it works too.
    """

    def __init__(self, app: ASGIApp, base: str) -> None:
        """Wrap an application.

        Args:
            app: The application.
            base: The path, from ``clean_base_path``; not empty.
        """
        self.app = app
        self.base = base

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Handle a request."""
        if scope["type"] == "http":
            path: str = scope["path"]
            if path == self.base:
                # Without the slash, the page's relative addresses would miss.
                query = scope["query_string"].decode("latin-1")
                target = f"{self.base}/" + (f"?{query}" if query else "")
                await RedirectResponse(target)(scope, receive, send)
                return
            if path.startswith(f"{self.base}/"):
                scope = {**scope, "root_path": self.base}
        await self.app(scope, receive, send)

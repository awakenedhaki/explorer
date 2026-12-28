#!/usr/bin/env python3
"""A backend that misbehaves, for the tests: it hangs, and so does its worker."""

import http.server
import json
import signal
import subprocess
import sys

signal.signal(signal.SIGTERM, signal.SIG_IGN)


class Hangs(http.server.BaseHTTPRequestHandler):
    """Shows an empty page, and never answers a request to stop."""

    def do_GET(self) -> None:
        """Answer with an empty page."""
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"<title>fake</title>")

    def do_POST(self) -> None:
        """Hang."""
        signal.pause()

    def log_message(self, *args: object) -> None:
        """Print nothing."""


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Hangs)
sleep = (
    "import signal, time; "
    "signal.signal(signal.SIGTERM, signal.SIG_IGN); time.sleep(300)"
)
worker = subprocess.Popen([sys.executable, "-c", sleep], start_new_session=True)
for event in (
    {"event": "worker-started", "pid": worker.pid},
    {"event": "ready", "port": server.server_port},
):
    print(json.dumps(event), flush=True)
server.serve_forever()

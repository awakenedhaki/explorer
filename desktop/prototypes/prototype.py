"""Two ways to ship Python inside the desktop app, built and measured alike.

From the repository's folder, with the wheel in ``dist/`` and uv installed::

    python desktop/prototypes/prototype.py build standalone OUT
    python desktop/prototypes/prototype.py build frozen OUT
    python desktop/prototypes/prototype.py measure standalone OUT --json FILE

``docs/decisions/0001-python-runtime.md`` has the results. Needs only Python.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import re
import secrets
import shutil
import statistics
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
PYTHON = "3.12"
PYINSTALLER = ("pyinstaller==6.22.3", "pyinstaller-hooks-contrib==2026.11")
KINDS = ("standalone", "frozen")
READY_SECONDS = 600
WARM_STARTS = 3
WINDOWS = sys.platform == "win32"
# Per-user installers put the app here; Windows names have at most 20 letters.
WINDOWS_PREFIX = (
    r"C:\Users" + "\\" + "u" * 20 + r"\AppData\Local\Programs\Tessellum\resources"
)
# Packages that load their own modules or data by name, which PyInstaller's
# reading of import statements cannot see.
COLLECT = ("tessellum", "scanpy", "spatialdata", "pydeseq2", "imagecodecs")


def run(*command: str | Path) -> str:
    """Run a command, showing it, and return what it printed."""
    print("+", *command, flush=True)
    done = subprocess.run(
        [str(part) for part in command], cwd=ROOT, stdout=subprocess.PIPE, check=True
    )
    return done.stdout.decode(errors="replace")


def install(python: Path, *extra: str) -> None:
    """Install the locked dependencies and the wheel for an interpreter."""
    (wheel,) = (ROOT / "dist").glob("tessellum-*.whl")
    with tempfile.TemporaryDirectory() as folder:
        wanted = Path(folder) / "requirements.txt"
        run("uv", "export", "--frozen", "--package", "tessellum", "--extra", "readers",
            "--no-dev", "--no-emit-workspace", "--quiet",
            "--output-file", wanted)  # fmt: skip
        pip = ("uv", "pip", "install", "--python", python, "--break-system-packages",
               "--link-mode", "copy", "--compile-bytecode")  # fmt: skip
        run(*pip, "--require-hashes", "--no-deps", "-r", wanted)
        run(*pip, "--no-deps", wheel)
        if extra:
            run(*pip, *extra)


def build_standalone(out: Path) -> None:
    """Install everything into a relocatable CPython."""
    with tempfile.TemporaryDirectory(dir=out.parent) as folder:
        run("uv", "python", "install", PYTHON, "--install-dir", folder, "--no-bin")
        # Beside it is a link with a shorter name.
        (found,) = (
            path
            for path in Path(folder).glob("cpython-*")
            if not path.is_symlink() and re.match(r"cpython-\d+\.\d+\.\d+", path.name)
        )
        shutil.move(found, out)
    python = executable("standalone", out)
    install(python)
    # uv compiles what it installs; this is for Python's own library, so that the
    # app never writes into its folder. Some of its test files cannot be compiled.
    subprocess.run([python, "-m", "compileall", "-q", out], capture_output=True)


def build_frozen(out: Path) -> None:
    """Freeze the server with PyInstaller, as one folder."""
    with tempfile.TemporaryDirectory(dir=out.parent) as folder:
        venv = Path(folder) / "venv"
        run("uv", "venv", "--python", PYTHON, "--managed-python", venv)
        python = venv / ("Scripts/python.exe" if WINDOWS else "bin/python")
        install(python, *PYINSTALLER)
        collect = [part for name in COLLECT for part in ("--collect-all", name)]
        run(python, "-m", "PyInstaller", "--noconfirm", "--onedir", "--console",
            "--name", "tessellum", "--distpath", Path(folder) / "dist",
            "--workpath", Path(folder) / "work", "--specpath", folder,
            "--log-level", "WARN", "--recursive-copy-metadata", "tessellum", *collect,
            ROOT / "desktop/prototypes/frozen_entry.py")  # fmt: skip
        shutil.move(Path(folder) / "dist/tessellum", out)


def executable(kind: str, app: Path) -> Path:
    """Return the program a prototype starts with."""
    if kind == "frozen":
        return app / ("tessellum.exe" if WINDOWS else "tessellum")
    return app / ("python.exe" if WINDOWS else f"bin/python{PYTHON}")


def command(kind: str, app: Path) -> list[str]:
    """Return the start of a command line that runs ``tessellum``."""
    start = [str(executable(kind, app))]
    # -I: nothing of the user's own Python may be picked up.
    return start if kind == "frozen" else [*start, "-I", "-m", "tessellum"]


class Backend:
    """A running server, and how long it took to say it is ready."""

    def __init__(self, kind: str, app: Path, data: Path, state: Path) -> None:
        """Start it and wait.

        Args:
            kind: Which prototype.
            app: Its folder.
            data: Folder of datasets.
            state: Folder for the workspace and for compiled code.

        Raises:
            RuntimeError: If it ends, or is not ready in time.
        """
        self.token = secrets.token_urlsafe(16)
        self.lines: list[str] = []
        environment = {
            name: value
            for name, value in os.environ.items()
            if not name.startswith(("PYTHON", "TESSELLUM", "NUMBA", "VIRTUAL_ENV"))
        }
        started = time.perf_counter()
        self.process = subprocess.Popen(
            [*command(kind, app), "serve", "--data-dir", str(data), "--port", "0",
             "--workspace", str(state / "workspace"),
             "--cache-dir", str(state / "cache")],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            env={**environment, "TESSELLUM_TOKEN": self.token,
                 "PYTHONUNBUFFERED": "1", "PYTHONUTF8": "1"},
        )  # fmt: skip
        self.port: int | None = None
        self.ready = threading.Event()
        threading.Thread(target=self._read, daemon=True).start()
        self.ready.wait(READY_SECONDS)
        self.seconds = time.perf_counter() - started
        if self.port is None:
            self.stop()
            raise RuntimeError("not ready:\n" + "".join(self.lines[-60:]))

    def _read(self) -> None:
        assert self.process.stdout is not None
        for raw in self.process.stdout:
            line = raw.decode(errors="replace")
            self.lines.append(line)
            if found := re.search(r'"event": "ready", "port": (\d+)', line):
                self.port = int(found[1])
                self.ready.set()
        self.ready.set()  # it has ended

    def stop(self) -> None:
        """End it and the processes it started."""
        if WINDOWS:
            kill = ["taskkill", "/T", "/F", "/PID", str(self.process.pid)]
            subprocess.run(kill, capture_output=True, check=False)
        else:
            self.process.terminate()
        self.process.wait(60)


def files(app: Path) -> list[Path]:
    """Return every file of a prototype, without links."""
    return [p for p in app.rglob("*") if p.is_file() and not p.is_symlink()]


def compressed_bytes(app: Path) -> int:
    """Return the size as a gzip archive, which is about that of an installer."""
    with tempfile.TemporaryDirectory() as folder:
        archive = Path(folder) / "app.tar.gz"
        with tarfile.open(archive, "w:gz", compresslevel=6) as tar:
            tar.add(app, "app")
        return archive.stat().st_size


def sign(app: Path) -> dict[str, int]:
    """Give every Mach-O file an ad-hoc signature, then verify each.

    Args:
        app: The prototype's folder.

    Returns:
        How many there are, and how many failed before and after.
    """
    magic = {b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe"}
    binaries = []
    for path in files(app):
        with path.open("rb") as file:
            if file.read(4) in magic and path.suffix != ".class":
                binaries.append(path)

    def failing() -> int:
        verify = ["codesign", "--verify", "--strict"]
        return sum(
            subprocess.run([*verify, path], capture_output=True).returncode != 0
            for path in binaries
        )

    before = failing()
    for path in binaries:
        subprocess.run(
            ["codesign", "--force", "--sign", "-", path],
            capture_output=True,
            check=True,
        )
    return {
        "binaries": len(binaries),
        "failing_before": before,
        "failing_after": failing(),
    }


def workflow(backend: Backend) -> tuple[dict[str, float], str | None]:
    """Run every step on the small fixture.

    Args:
        backend: The running server.

    Returns:
        The seconds each finished step took, and what went wrong, if anything.
    """
    done = subprocess.run(
        [sys.executable, str(ROOT / "container/smoke.py"),
         f"http://127.0.0.1:{backend.port}", backend.token, "--all-steps"],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )  # fmt: skip
    print(done.stdout, flush=True)
    seconds = {
        name: float(taken)
        for name, taken in re.findall(r"^(\w+) +([\d.]+) s$", done.stdout, re.M)
    }
    if done.returncode == 0:
        return seconds, None
    print("".join(backend.lines[-60:]), flush=True)
    return seconds, done.stdout[-1500:]


def measure(kind: str, built: Path) -> dict[str, Any]:
    """Measure a prototype, moved away from where it was built.

    Args:
        kind: Which prototype.
        built: Its folder, as built.

    Returns:
        The measurements. ``error`` is there if it did not work.
    """
    result: dict[str, Any] = {
        "kind": kind,
        "system": platform.system(),
        "release": platform.release(),
        "machine": platform.machine(),
        "processors": os.cpu_count(),
    }
    # resolve(): Windows may give the temporary folder's short name.
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as name:
        folder = Path(name).resolve()
        # A space, since "Application Support" and many user names have one.
        app = folder / "moved here" / "python"
        shutil.copytree(built, app, symlinks=True)
        if sys.platform == "darwin":
            result["signatures"] = sign(app)
        found = files(app)
        deepest = max((str(p.relative_to(app.parent)) for p in found), key=len)
        result |= {
            "files": len(found),
            "unpacked_mb": round(sum(p.stat().st_size for p in found) / 1e6),
            "compressed_mb": round(compressed_bytes(app) / 1e6),
            "tests_mb": round(
                sum(
                    p.stat().st_size
                    for p in found
                    if {"tests", "test"} & set(p.relative_to(app).parts)
                )
                / 1e6
            ),
            "longest_windows_path": len(WINDOWS_PREFIX) + 1 + len(deepest),
            "deepest": deepest,
        }
        data, state = folder / "data", folder / "state"
        data.mkdir()
        shutil.copy(ROOT / "benchmarks/fixtures/small.h5ad", data)
        before = {path for path in app.rglob("*")}
        try:
            backend = Backend(kind, app, data, state)
            result["first_start_s"] = round(backend.seconds, 1)
            try:
                result["workflow_s"], problem = workflow(backend)
            finally:
                backend.stop()
            if problem:
                result["error"] = problem
            # What the first start costs beyond filling the app's own caches.
            backend = Backend(kind, app, data, folder / "empty state")
            result["empty_caches_start_s"] = round(backend.seconds, 1)
            backend.stop()
            warm = []
            for _ in range(WARM_STARTS):
                backend = Backend(kind, app, data, state)
                warm.append(backend.seconds)
                backend.stop()
            result["warm_start_s"] = round(statistics.median(warm), 1)
        except (RuntimeError, OSError) as error:
            result["error"] = str(error)
        result["files_written_into_app"] = len(set(app.rglob("*")) - before)
    return result


def main() -> None:
    """Build or measure a prototype."""
    parser = argparse.ArgumentParser(description=main.__doc__)
    parser.add_argument("action", choices=("build", "measure"))
    parser.add_argument("kind", choices=KINDS)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--json", type=Path, help="where to write measurements")
    options = parser.parse_args()
    folder = options.folder.resolve()
    if options.action == "build":
        folder.parent.mkdir(parents=True, exist_ok=True)
        {"standalone": build_standalone, "frozen": build_frozen}[options.kind](folder)
        return
    result = measure(options.kind, folder)
    text = json.dumps(result, indent=2)
    print(text)
    if options.json:
        options.json.write_text(text + "\n", encoding="utf-8")
    if "error" in result:
        sys.exit(1)


if __name__ == "__main__":
    main()

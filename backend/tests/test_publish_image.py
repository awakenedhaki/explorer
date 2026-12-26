"""Tests for container/publish.sh, with stand-ins for docker and trivy."""

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "container" / "publish.sh"
IMAGE = "ghcr.io/me/tessellum"
DOCKER = """#!/bin/sh
echo "docker $*" >> "$CALLS"
while [ $# -gt 0 ]; do
    [ "$1" != --metadata-file ] || echo '{"containerimage.digest": "sha256:abc"}' > "$2"
    shift
done
"""

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="a shell script")


def publish(folder: Path, *args: str, scan: int = 0, smoke: int = 0) -> list[str]:
    """Run a copy of the script and return the commands it ran."""
    scripts, commands = folder / "container", folder / "bin"
    scripts.mkdir()
    commands.mkdir()
    shutil.copy(SCRIPT, scripts)
    for path, text in (
        (commands / "docker", DOCKER),
        (commands / "trivy", f'#!/bin/sh\necho "trivy $*" >> "$CALLS"\nexit {scan}\n'),
        (
            scripts / "smoke.sh",
            f'#!/bin/sh\necho "smoke $*" >> "$CALLS"\nexit {smoke}\n',
        ),
    ):
        path.write_text(text)
        path.chmod(0o755)
    calls = folder / "calls"
    path_variable = f"{commands}{os.pathsep}{os.environ['PATH']}"
    done = subprocess.run(
        [scripts / "publish.sh", IMAGE, *args],
        env={**os.environ, "PATH": path_variable, "CALLS": str(calls)},
        capture_output=True,
        check=False,
    )
    assert (done.returncode == 0) == (scan == smoke == 0)
    return calls.read_text().splitlines()


@pytest.mark.parametrize(
    ("args", "tags"),
    [
        (["0.2.1", "--latest"], ["0.2.1", "0.2", "latest"]),
        (["0.2.1"], ["0.2.1", "0.2"]),
        (["0.3.0rc1", "--latest"], ["0.3.0rc1"]),
    ],
)
def test_tags_what_was_checked(
    tmp_path: Path, args: list[str], tags: list[str]
) -> None:
    calls = publish(tmp_path, *args)
    options = " ".join(f"--tag {IMAGE}:{tag}" for tag in tags)
    pushed = f"{IMAGE}@sha256:abc"
    assert calls[-1] == f"docker buildx imagetools create {options} {pushed}"
    assert calls.count(f"smoke {pushed}") == 2
    assert sum(call.startswith("trivy") for call in calls) == 2


@pytest.mark.parametrize("failure", [{"scan": 1}, {"smoke": 1}])
def test_a_failed_check_leaves_no_tag(tmp_path: Path, failure: dict[str, int]) -> None:
    calls = publish(tmp_path, "0.2.1", "--latest", **failure)
    assert not any("--tag" in call for call in calls)

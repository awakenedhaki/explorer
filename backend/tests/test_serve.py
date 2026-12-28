"""Tests for server mode: a folder of datasets, behind a proxy and its limits."""

import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import anndata as ad
import numpy as np
import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from tessellum.cli import app as cli
from tessellum.data.anndata_reader import AnnDataReader
from tessellum.data.dataset import open_dataset
from tessellum.data.store import write_store
from tessellum.jobs import CancelledError
from tessellum.server import binary
from tessellum.server.app import create_app
from tessellum.server.base_path import clean_base_path

AUTH = {"Authorization": "Bearer secret"}
links = pytest.mark.skipif(os.name == "nt", reason="links need a privilege")


def small(path: Path, n: int, value: float) -> Path:
    """A dataset in which every value is the same, so mixing two is noticed."""
    path.parent.mkdir(parents=True, exist_ok=True)
    data = ad.AnnData(np.full((n, 3), value, np.float32))
    data.var_names = ["A", "B", "C"]
    if path.suffix == ".zarr":
        data.write_zarr(path)
    else:
        data.write_h5ad(path)
    return path


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    data = tmp_path / "data"
    small(data / "one.h5ad", 5, 1)
    small(data / "sub" / "two.zarr", 7, 2)
    small(data / "a" / "b" / "three.h5ad", 3, 3)
    small(data / "a" / "b" / "c" / "too-deep.h5ad", 3, 3)
    small(data / ".hidden.h5ad", 3, 3)
    (data / "notes.txt").write_text("x")
    with open_dataset(data / "one.h5ad") as reader:
        assert isinstance(reader, AnnDataReader)
        write_store(reader, data / "ready.tessellum.zarr")
    return data


@pytest.fixture
def workspace(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    chosen = tmp_path / "workspace"
    monkeypatch.setenv("TESSELLUM_WORKSPACE", str(chosen))
    return chosen


@pytest.fixture
def client(folder: Path, workspace: Path) -> Iterator[TestClient]:
    app = create_app(None, "secret", data_dir=folder, step_memory=1 << 30)
    with TestClient(app, headers=AUTH) as client:
        yield client


def finished(client: TestClient, job: dict[str, Any]) -> dict[str, Any]:
    deadline = time.monotonic() + 30
    while job["state"] in ("queued", "running"):
        assert time.monotonic() < deadline
        time.sleep(0.02)
        job = client.get(f"/api/jobs/{job['id']}").json()
    return job


def choose(client: TestClient, path: str, **options: object) -> dict[str, str]:
    """Open a dataset, waiting for it to be prepared; return its header."""
    body = {"path": path, **options}
    opened = client.post("/api/datasets/open", json=body).json()
    if opened["job"] is not None:
        assert finished(client, opened["job"])["state"] == "done"
        opened = client.post("/api/datasets/open", json=body).json()
    return {"X-Tessellum-Dataset": opened["dataset"]}


def expression(client: TestClient, header: dict[str, str]) -> list[float]:
    response = client.get("/api/expression/A", headers=header)
    assert response.status_code == 200, response.text
    values = binary.decode(
        response.content, response.headers["x-dtype"], response.headers["x-shape"]
    )
    return [float(value) for value in values]


def test_the_folder_is_listed_to_a_depth_of_three(client: TestClient) -> None:
    listed = client.get("/api/datasets").json()
    assert [(entry["path"], entry["kind"], entry["prepared"]) for entry in listed] == [
        ("a/b/three.h5ad", "AnnData", False),
        ("one.h5ad", "AnnData", False),
        ("ready.tessellum.zarr", "prepared", True),
        ("sub/two.zarr", "AnnData", False),
    ]
    assert listed[1]["size"] > 0 and listed[2]["size"] is None
    assert client.get("/api/server").json() == {
        "choose": True,
        "step_memory_bytes": 1 << 30,
    }


def test_a_dataset_is_prepared_into_the_workspace(
    client: TestClient, folder: Path, workspace: Path
) -> None:
    before = sorted(folder.rglob("*"))
    header = choose(client, "one.h5ad")
    info = client.get("/api/dataset", headers=header).json()
    assert (info["n_obs"], info["prepared"]) == (5, True)
    assert expression(client, header) == [1.0] * 5
    assert list(workspace.glob("prepared/one.h5ad/*")) == [
        workspace / "prepared" / "one.h5ad" / "one.tessellum.zarr"
    ]
    assert sorted(folder.rglob("*")) == before
    listed = {e["path"]: e["prepared"] for e in client.get("/api/datasets").json()}
    assert listed["one.h5ad"]
    # The second time there is nothing to prepare, until the dataset changes.
    again = client.post("/api/datasets/open", json={"path": "one.h5ad"}).json()
    assert again["dataset"] == header["X-Tessellum-Dataset"]
    small(folder / "one.h5ad", 6, 9)
    assert expression(client, choose(client, "one.h5ad")) == [9.0] * 6


def test_a_dataset_can_be_prepared_again(client: TestClient, workspace: Path) -> None:
    old = choose(client, "one.h5ad")
    [store] = workspace.glob("prepared/one.h5ad/*")
    manifest = json.loads((store / "manifest.json").read_text())
    earlier = manifest | {"created": "2026-01-01T00:00:00+00:00"}
    (store / "manifest.json").write_text(json.dumps(earlier))
    old = choose(client, "one.h5ad")
    body = {"path": "one.h5ad", "again": True}
    job = client.post("/api/datasets/open", json=body).json()["job"]
    assert finished(client, job)["state"] == "done"
    made = json.loads((store / "manifest.json").read_text())["created"]
    assert made != earlier["created"]
    # A new id, so that no tile kept of the old one is shown.
    new = choose(client, "one.h5ad")
    assert new != old and expression(client, new) == [1.0] * 5
    assert client.get("/api/dataset", headers=old).status_code == 409


def test_a_dataset_can_be_opened_as_it_is(client: TestClient, workspace: Path) -> None:
    header = choose(client, "sub/two.zarr", prepare=False)
    assert not client.get("/api/dataset", headers=header).json()["prepared"]
    assert expression(client, header) == [2.0] * 7
    assert not (workspace / "prepared").exists()


def test_each_tab_keeps_its_own_dataset(client: TestClient) -> None:
    one, two = choose(client, "one.h5ad"), choose(client, "sub/two.zarr")
    for _ in range(2):  # the second time from the cache
        assert expression(client, one) == [1.0] * 5
        assert expression(client, two) == [2.0] * 7
    client.post("/api/runs", json={"name": "first"}, headers=one)
    assert len(client.get("/api/runs", headers=one).json()) == 1
    assert client.get("/api/runs", headers=two).json() == []


def test_a_request_must_name_an_open_dataset(client: TestClient) -> None:
    for header in ({}, {"X-Tessellum-Dataset": "nope"}):
        response = client.get("/api/dataset", headers=header)
        assert response.status_code == 409
        assert "choose it again" in response.json()["detail"]


def test_only_a_few_datasets_stay_open(client: TestClient, folder: Path) -> None:
    first = choose(client, "one.h5ad", prepare=False)
    for i in range(4):
        small(folder / f"more{i}.h5ad", 3, i)
        choose(client, f"more{i}.h5ad", prepare=False)
    assert client.get("/api/dataset", headers=first).status_code == 409


@pytest.mark.parametrize(
    "path", ["../outside.h5ad", "sub/../../outside.h5ad", "", ".", "..\\outside.h5ad"]
)
@pytest.mark.parametrize("prepare", [True, False])
def test_paths_stay_inside_the_folder(
    client: TestClient, folder: Path, path: str, prepare: bool
) -> None:
    small(folder.parent / "outside.h5ad", 3, 1)
    body = {"path": path, "prepare": prepare}
    response = client.post("/api/datasets/open", json=body)
    assert response.status_code == 422
    assert "inside the data folder" in response.json()["detail"]
    absolute = {"path": str(folder.parent / "outside.h5ad"), "prepare": prepare}
    assert client.post("/api/datasets/open", json=absolute).status_code == 422
    missing = {"path": "missing.h5ad", "prepare": prepare}
    assert client.post("/api/datasets/open", json=missing).status_code == 404


@links
def test_links_must_stay_inside_too(client: TestClient, folder: Path) -> None:
    outside = small(folder.parent / "elsewhere" / "secret.h5ad", 3, 1)
    (folder / "file.h5ad").symlink_to(outside)
    (folder / "folder").symlink_to(outside.parent)
    (folder / "broken.h5ad").symlink_to(folder / "gone.h5ad")
    (folder / "circle").symlink_to(folder / "circle")
    (folder / "within.h5ad").symlink_to(folder / "one.h5ad")
    listed = [entry["path"] for entry in client.get("/api/datasets").json()]
    assert "within.h5ad" in listed
    assert not {"file.h5ad", "folder/secret.h5ad", "broken.h5ad"} & set(listed)
    for path in ("file.h5ad", "folder/secret.h5ad"):
        body = {"path": path, "prepare": False}
        assert client.post("/api/datasets/open", json=body).status_code == 422


def test_a_dataset_that_cannot_be_read_says_so(
    client: TestClient, folder: Path, workspace: Path
) -> None:
    (folder / "bad.h5ad").write_text("not a dataset")
    opened = client.post("/api/datasets/open", json={"path": "bad.h5ad"}).json()
    job = finished(client, opened["job"])
    assert job["state"] == "failed" and "not an HDF5 file" in job["error"]
    assert not list(workspace.rglob("*.tessellum.zarr"))


def test_one_dataset_is_prepared_once_at_a_time(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def wait(context: Any, *args: object) -> None:
        while True:
            context.check()
            time.sleep(0.01)

    monkeypatch.setattr("tessellum.server.routes.datasets.prepare_into", wait)

    def start(path: str) -> str:
        response = client.post("/api/datasets/open", json={"path": path})
        return str(response.json()["job"]["id"])

    first = start("one.h5ad")
    assert start("one.h5ad") == first
    other = start("sub/two.zarr")
    assert other != first
    client.delete(f"/api/jobs/{first}")
    assert start("one.h5ad") != first  # a cancelled one is not joined


def test_cancelled_preparing_leaves_nothing(folder: Path, tmp_path: Path) -> None:
    seen: list[float] = []

    def progress(fraction: float) -> None:
        seen.append(fraction)
        if fraction >= 0.1:
            raise CancelledError

    out = tmp_path / "out" / "one.tessellum.zarr"
    with open_dataset(folder / "one.h5ad") as reader, pytest.raises(CancelledError):
        assert isinstance(reader, AnnDataReader)
        write_store(reader, out, progress=progress)
    assert seen[0] == 0
    assert list(out.parent.iterdir()) == []


def test_a_small_memory_budget_gives_the_same_store(
    small_dataset_path: Path, tmp_path: Path
) -> None:
    stores, fractions = [], []
    for name, budget in (("plenty", None), ("little", 4 << 20)):
        with open_dataset(small_dataset_path) as reader:
            assert isinstance(reader, AnnDataReader)
            out = tmp_path / f"{name}.tessellum.zarr"
            seen: list[float] = []
            write_store(reader, out, memory_budget_bytes=budget, progress=seen.append)
        stores.append(open_dataset(out))
        assert seen == sorted(seen) and seen[-1] <= 1
        fractions.append(len(seen))
    assert fractions[1] > fractions[0]
    for gene in stores[0].var_names()[:20]:
        np.testing.assert_array_equal(*[store.expression(gene) for store in stores])


# Ready ------------------------------------------------------------------------


def test_ready_needs_no_token_and_names_what_is_wrong(
    client: TestClient, folder: Path, workspace: Path
) -> None:
    client.headers.pop("Authorization")
    response = client.get("/api/ready")
    assert response.status_code == 200
    assert response.json() == {"ready": True, "problems": []}
    shutil.rmtree(folder)
    shutil.rmtree(workspace)
    workspace.write_text("a file, not a folder")
    response = client.get("/api/ready")
    assert response.status_code == 503
    problems = response.json()["problems"]
    assert len(problems) == 2 and str(folder.parent) not in response.text


# Base path --------------------------------------------------------------------


def test_base_paths_are_cleaned() -> None:
    assert clean_base_path("") == clean_base_path("/") == ""
    assert clean_base_path("node/c1/8080/") == "/node/c1/8080"
    for text in ("/a b", "/a?b", "//evil", "/a//b", "http://x"):
        if text == "//evil":
            assert clean_base_path(text) == "/evil"  # never another host
        else:
            with pytest.raises(ValueError, match="not a URL path"):
                clean_base_path(text)


def test_the_app_lives_below_its_base_path(folder: Path, tmp_path: Path) -> None:
    static = tmp_path / "static"
    static.mkdir()
    (static / "index.html").write_text("<html>app</html>")
    app = create_app(None, "secret", static, data_dir=folder, base_path="/node/c1/8080")
    client = TestClient(app, follow_redirects=False)
    assert client.get("/node/c1/8080/").text == "<html>app</html>"
    assert client.get("/node/c1/8080/api/health").json()["status"] == "ok"
    # A proxy may take the path off itself.
    assert client.get("/api/health").json()["status"] == "ok"
    bare = client.get("/node/c1/8080?token=x")
    assert bare.status_code == 307
    assert bare.headers["location"] == "/node/c1/8080/?token=x"


# The command ------------------------------------------------------------------


def serve(folder: Path, workspace: Path, **variables: str) -> subprocess.Popen[str]:
    env = {
        **os.environ,
        "TESSELLUM_DATA_DIR": str(folder),
        "TESSELLUM_WORKSPACE": str(workspace),
        "TESSELLUM_CACHE_DIR": str(workspace / "cache"),
        "TESSELLUM_TEST_STEPS": "1",
        **variables,
    }
    command = [sys.executable, "-m", "tessellum", "serve", "--port", "0"]
    return subprocess.Popen(
        [*command, "--base-path", "/tessellum/"],
        env=env,
        stdout=subprocess.PIPE,
        text=True,
    )


def call(url: str, token: str, body: object = None, **headers: str) -> Any:
    request = urllib.request.Request(
        url,
        data=None if body is None else json.dumps(body).encode(),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            **{name.replace("_", "-"): value for name, value in headers.items()},
        },
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


@links
def test_the_command_serves_a_read_only_folder(folder: Path, tmp_path: Path) -> None:
    for path in [folder, *folder.rglob("*")]:
        path.chmod(0o555 if path.is_dir() else 0o444)
    process = serve(
        folder, tmp_path / "work", TESSELLUM_TOKEN="given", TESSELLUM_THREADS="2"
    )
    try:
        assert process.stdout is not None
        address = process.stdout.readline()
        port = json.loads(process.stdout.readline())
        assert port["event"] == "ready"
        base = f"http://127.0.0.1:{port['port']}/tessellum"
        assert address == f"Open: {base}/?token=given\n"
        assert call(f"{base}/api/ready", "")["ready"]

        opened = call(f"{base}/api/datasets/open", "given", {"path": "one.h5ad"})
        while opened["dataset"] is None:
            time.sleep(0.05)
            body = {"path": "one.h5ad"}
            opened = call(f"{base}/api/datasets/open", "given", body)
        header = {"X_Tessellum_Dataset": opened["dataset"]}
        call(f"{base}/api/runs", "given", {"name": "first"}, **header)
        run = f"{base}/api/runs/first"
        call(f"{run}/steps/noop", "given", {"params": {"seconds": 0}}, **header)
        while True:
            state = call(run, "given", **header)["steps"][0]
            if state["status"] not in ("running", "not run"):
                break
            time.sleep(0.05)
        assert state["status"] == "done", state
        assert list((tmp_path / "work" / "runs").rglob("first.analysis.zarr"))
    finally:
        process.terminate()
        process.wait(timeout=20)
        for path in [folder, *folder.rglob("*")]:
            path.chmod(0o755)


def test_threads_reach_the_worker_processes(tmp_path: Path) -> None:
    code = (
        "import multiprocessing as mp, os\n"
        "from tessellum.limits import set_threads\n"
        "def report(q):\n"
        "    import numba\n"
        "    q.put((os.environ['OMP_NUM_THREADS'], numba.get_num_threads()))\n"
        "if __name__ == '__main__':\n"
        "    set_threads(1)\n"
        "    ctx = mp.get_context('spawn'); q = ctx.Queue()\n"
        "    p = ctx.Process(target=report, args=(q,)); p.start()\n"
        "    print(q.get()); p.join()\n"
    )
    script = tmp_path / "threads.py"
    script.write_text(code)
    done = subprocess.run(
        [sys.executable, str(script)], capture_output=True, text=True, check=True
    )
    assert done.stdout.strip() == "('1', 1)"


def test_no_numerical_library_loads_before_the_threads_are_set() -> None:
    code = (
        "import sys; import tessellum.cli, tessellum.limits; "
        "print({'numpy', 'numba', 'scipy', 'sklearn'} & set(sys.modules))"
    )
    done = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, check=True
    )
    assert done.stdout.strip() == "set()"


def test_refused_settings(
    folder: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    for name in ("NUMBA_CACHE_DIR", "MPLCONFIGDIR", "TESSELLUM_WORKSPACE"):
        monkeypatch.setenv(name, str(tmp_path / name))
    monkeypatch.setattr("tessellum.limits.set_threads", lambda threads: None)

    def refused(*options: str) -> str:
        result = CliRunner().invoke(cli, ["serve", *options])
        assert result.exit_code != 0
        # GitHub Actions turns colours on, which split the options' names.
        plain = re.sub(r"\x1b\[[\d;]*m", "", result.output)
        return re.sub(r"\s+", " ", plain)

    assert "--data-dir" in refused()
    assert "no such folder" in refused("--data-dir", str(tmp_path / "none"))
    given = ("--data-dir", str(folder))
    assert "such as 16G" in refused(*given, "--memory-limit", "lots")
    assert "not a URL path" in refused(*given, "--base-path", "a b")


def test_half_the_memory_limit_is_for_a_step(
    folder: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    for name in ("NUMBA_CACHE_DIR", "MPLCONFIGDIR", "TESSELLUM_WORKSPACE"):
        monkeypatch.setenv(name, str(tmp_path / name))
    monkeypatch.setattr("tessellum.limits.set_threads", lambda threads: None)
    seen: dict[str, Any] = {}
    monkeypatch.setattr(
        "tessellum.server.launch.serve_folder",
        lambda data_dir, **settings: seen.update(settings),
    )
    for limit, step in (("16G", 8 << 30), ("100M", 256 << 20)):
        options = ["serve", "--data-dir", str(folder), "--memory-limit", limit]
        assert CliRunner().invoke(cli, options).exit_code == 0
        assert seen["step_memory"] == step

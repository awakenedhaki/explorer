"""Contract tests for the HTTP API, against the data layer."""

import gzip
import json
import re
import subprocess
import sys
import time
import urllib.request
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient
from httpx import Response
from typer.testing import CliRunner

from tessellum import __version__
from tessellum.cli import app as cli
from tessellum.data.dataset import Dataset, open_dataset
from tessellum.data.store import default_output, write_store
from tessellum.server import binary, deps
from tessellum.server.app import create_app
from tessellum.server.launch import check_host, launch_url, make_token
from tessellum.server.routes.genes import search_genes
from tessellum.session import encode_mask

ROOT = Path(__file__).resolve().parents[2]
TOKEN = "test-token"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


@pytest.fixture(scope="module")
def prepared(
    small_dataset_path: Path, tmp_path_factory: pytest.TempPathFactory
) -> Path:
    folder = tmp_path_factory.mktemp("store")
    source = folder / "small.h5ad"
    source.write_bytes(small_dataset_path.read_bytes())
    with open_dataset(source) as reader:
        return write_store(reader, default_output(source))


@pytest.fixture(scope="module", params=["source", "store"])
def ds(
    request: pytest.FixtureRequest, small_dataset_path: Path, prepared: Path
) -> Iterator[Dataset]:
    dataset = open_dataset(
        small_dataset_path if request.param == "source" else prepared
    )
    yield dataset
    dataset.close()


@pytest.fixture(scope="module", params=["", "/tessellum"], ids=["root", "below"])
def client(request: pytest.FixtureRequest, ds: Dataset) -> TestClient:
    app = create_app(ds, TOKEN, base_path=request.param)
    return TestClient(app, base_url=f"http://testserver{request.param}/")


def get_array(client: TestClient, url: str) -> np.ndarray:
    response = client.get(url, headers=AUTH)
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/octet-stream"
    return binary.decode(
        response.content, response.headers["x-dtype"], response.headers["x-shape"]
    )


# Token ------------------------------------------------------------------------


def test_health_needs_no_token(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": __version__}


SOME_CELLS = encode_mask(np.array([0, 1, 2]), 10_000)
# A valid body for each route that takes one.
BODIES: dict[str, object] = {
    "/api/images/s1/stain": {
        "read": "stain",
        "corners": [[0, 0], [9, 0], [9, 9], [0, 9]],
    },
    "/api/transforms/matrix": {"name": "a.csv", "text": "1,0,0\n0,1,0"},
    "/api/transforms/fit": {
        "landmarks": [
            {"image": [0, 0], "sample": [0, 0]},
            {"image": [1, 0], "sample": [1, 0]},
        ]
    },
    "/api/summaries/composition": {"column": "cluster", "cells": [0, 1, 2]},
    "/api/summaries/expression": {"genes": ["MT-CO1"], "group_column": "cluster"},
    "/api/summaries/rank": {"a": [0, 1, 2]},
    "/api/select": {
        "space": "embedding",
        "name": "X_umap",
        "polygon": [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0]],
    },
    "/api/datasets/open": {"path": "a.h5ad"},
    "/api/export/cells": {"name": "a", "cells": SOME_CELLS},
    "/api/export/annotations": {"sets": [{"name": "a", "cells": SOME_CELLS}]},
}


def blank_session(info: dict[str, Any]) -> dict[str, object]:
    """A session with nothing chosen, for the dataset ``info`` describes."""
    return {
        "schema_version": 1,
        "dataset_checksum": info["checksum"],
        "embedding": {"name": None, "camera": None},
        "spatial": {
            "sample": None,
            "camera": None,
            "show_image": True,
            "image_opacity": 1,
        },
        "colouring": {
            "kind": None,
            "name": None,
            "layer": None,
            "colour_map": "viridis",
            "value_range": None,
            "zeros_grey": False,
            "hidden": [],
        },
        "point_size": 2,
        "opacity": 0.8,
        "selection": None,
        "sets": [],
    }


def _secured_routes() -> list[tuple[str, str]]:
    """Every route but health, as (method, url) with path parameters filled."""
    schema = json.loads((ROOT / "backend" / "openapi.json").read_text())
    fill = {
        "name": "cluster",
        "sample": "s1",
        "gene": "MT-CO1",
        "index": "0",
        "job_id": "unknown",
        "level": "0",
        "col": "0",
        "row": "0",
        "run": "none",
        "step": "none",
    }
    routes = []
    for path, operations in schema["paths"].items():
        if path in ("/api/health", "/api/ready"):
            continue
        url = re.sub(r"\{(\w+)\}", lambda m: fill[m.group(1)], path)
        url = url.replace("embeddings/cluster", "embeddings/X_umap")
        url += "?channel=0" if "/raw/" in url else ""
        routes.extend((method.upper(), url) for method in operations)
    return routes


@pytest.mark.parametrize(("method", "url"), _secured_routes())
@pytest.mark.parametrize(
    "headers",
    [{}, {"Authorization": "Bearer wrong"}, {"Authorization": TOKEN}],
    ids=["missing", "wrong", "not-bearer"],
)
def test_every_other_route_needs_the_token(
    client: TestClient, method: str, url: str, headers: dict[str, str]
) -> None:
    response = client.request(method, url, headers=headers)
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    body = BODIES.get(url)
    if method == "PUT" and url == "/api/session":
        body = blank_session(client.get("/api/dataset", headers=AUTH).json())
    # No such job or run; the small fixture has no tissue image, and the
    # server no folder of datasets.
    missing = (
        "/api/jobs/",
        "/api/images/",
        "/api/image-ranges/",
        "/api/runs/",
        "/api/datasets",
    )
    expected = 404 if url.startswith(missing) else 200
    if (method, url) == ("POST", "/api/runs"):
        body, expected = {"name": "not a name"}, 422
    assert client.request(method, url, headers=AUTH, json=body).status_code == expected


# Values equal the data layer --------------------------------------------------


def test_dataset_description(client: TestClient, ds: Dataset) -> None:
    info = client.get("/api/dataset", headers=AUTH).json()
    assert info["n_obs"] == ds.n_obs and info["n_vars"] == ds.n_vars
    assert info["checksum"] == ds.checksum()
    assert info["embeddings"] == ds.embeddings()
    assert info["samples"] == ds.samples()
    assert info["layers"] == ds.layers()
    assert [c["name"] for c in info["columns"]] == [c.name for c in ds.obs_columns()]
    assert info["prepared"] == ds.path.name.endswith(".tessellum.zarr")


def test_lod_order_is_the_same_permutation_for_source_and_store(
    client: TestClient, ds: Dataset
) -> None:
    order = get_array(client, "/api/lod")
    assert order.dtype == np.uint32
    expected = np.random.default_rng(0).permutation(ds.n_obs)
    np.testing.assert_array_equal(order, expected)


def test_obs_columns(client: TestClient, ds: Dataset) -> None:
    codes = get_array(client, "/api/obs/cluster")
    assert codes.dtype == np.int32
    np.testing.assert_array_equal(codes, ds.obs_column("cluster").codes)
    categories = client.get("/api/obs/cluster/categories", headers=AUTH).json()
    column = ds.obs_column("cluster")
    expected = [int((column.codes == i).sum()) for i in range(len(column.categories))]
    assert categories == {
        "name": "cluster",
        "categories": column.categories,
        "counts": expected,
        "missing": int((column.codes == -1).sum()),
    }
    values = get_array(client, "/api/obs/n_counts")
    assert values.dtype == np.float32
    np.testing.assert_array_equal(values, ds.obs_column("n_counts").values)


def test_embeddings_and_spatial(client: TestClient, ds: Dataset) -> None:
    for name in ds.embeddings():
        umap = get_array(client, f"/api/embeddings/{name}")
        assert umap.shape == (ds.n_obs, 2)
        np.testing.assert_array_equal(umap, ds.embedding(name))
    for sample in ds.samples():
        expected = ds.spatial(sample)
        np.testing.assert_array_equal(
            get_array(client, f"/api/spatial/{sample}"), expected.coords
        )
        indices = get_array(client, f"/api/spatial/{sample}/indices")
        assert indices.dtype == np.int32
        np.testing.assert_array_equal(indices, expected.indices)


def test_expression(client: TestClient, ds: Dataset) -> None:
    for gene in ("MT-CO1", str(ds.var_names()[0]), str(ds.var_names()[-1])):
        values = get_array(client, f"/api/expression/{gene}")
        assert values.dtype == np.float32 and values.shape == (ds.n_obs,)
        np.testing.assert_array_equal(values, ds.expression(gene))
    for layer in ds.layers():
        np.testing.assert_array_equal(
            get_array(client, f"/api/expression/MT-CO1?layer={layer}"),
            ds.expression("MT-CO1", layer),
        )


def test_cell_names(client: TestClient, ds: Dataset) -> None:
    names = ds.obs_names()
    for index in (0, 4321, ds.n_obs - 1):
        response = client.get(f"/api/cells/{index}", headers=AUTH)
        assert response.json() == {"index": index, "name": names[index]}
    assert "no cell" in _error(client.get(f"/api/cells/{ds.n_obs}", headers=AUTH), 404)


def test_gene_search(client: TestClient, ds: Dataset) -> None:
    response = client.get("/api/genes", params={"query": "mt-c"}, headers=AUTH)
    names = [g["name"] for g in response.json()["genes"]]
    assert names == ["MT-CO1", "MT-CO2", "MT-CO3", "MT-CYB"]
    ids = ds.gene_ids()
    assert ids is not None
    symbols = list(ds.var_names())
    for gene in response.json()["genes"]:
        assert gene["gene_id"] == ids[symbols.index(gene["name"])]
    many = client.get("/api/genes", params={"query": "gene"}, headers=AUTH).json()
    assert len(many["genes"]) == 20
    assert client.get("/api/genes", headers=AUTH).json()["genes"] == []


def test_gene_search_matches_identifiers(client: TestClient, ds: Dataset) -> None:
    ids = ds.gene_ids()
    assert ids is not None
    wanted = str(ids[123])
    response = client.get("/api/genes", params={"query": wanted.lower()}, headers=AUTH)
    assert response.json()["genes"][0] == {
        "name": str(ds.var_names()[123]),
        "gene_id": wanted,
    }


def test_search_puts_prefixes_first() -> None:
    names = ["ABCD", "XABC", "abce", "ZZZ"]
    assert search_genes(names, "abc") == [0, 2, 1]
    assert search_genes(names, "abc", limit=1) == [0]


def test_search_ranks_identifier_prefixes_with_symbol_prefixes() -> None:
    names = ["XABC", "ZZZ", "QQQ"]
    ids = ["ENS1", "ABC9", "ENSABC"]
    assert search_genes(names, "abc", ids) == [1, 0, 2]
    assert search_genes(names, "ens", ids) == [0, 2]
    assert search_genes(names, "abc", None) == [0]


# Errors -----------------------------------------------------------------------


def _error(response: Response, status: int) -> str:
    assert response.status_code == status
    detail: str = response.json()["detail"]
    return detail


def test_errors_name_the_file_and_the_problem(client: TestClient, ds: Dataset) -> None:
    detail = _error(client.get("/api/expression/NOPE", headers=AUTH), 404)
    assert ds.path.name in detail and "no gene 'NOPE'" in detail
    detail = _error(client.get("/api/expression/MT-CO1?layer=nope", headers=AUTH), 404)
    assert "no layer 'nope'" in detail
    assert "no cell column" in _error(client.get("/api/obs/nope", headers=AUTH), 404)
    assert "no embedding" in _error(
        client.get("/api/embeddings/nope", headers=AUTH), 404
    )
    detail = _error(client.get("/api/obs/n_counts/categories", headers=AUTH), 422)
    assert "continuous" in detail


# Binary encoding, cache and disconnects ---------------------------------------


class _Request:
    def __init__(self, accept: str = "", gone: bool = False) -> None:
        self.headers = {"accept-encoding": accept}
        self._gone = gone

    async def is_disconnected(self) -> bool:
        return self._gone


def test_gzip_only_when_accepted_and_large() -> None:
    big = np.arange(300_000, dtype=np.float32)  # 1.2 MB
    zipped = binary.array_response(big, _Request("gzip, br"))  # type: ignore[arg-type]
    assert zipped.headers["content-encoding"] == "gzip"
    np.testing.assert_array_equal(
        binary.decode(gzip.decompress(zipped.body), "float32", "300000"), big
    )
    plain = binary.array_response(big, _Request(""))  # type: ignore[arg-type]
    assert "content-encoding" not in plain.headers
    small = binary.array_response(big[:10], _Request("gzip"))  # type: ignore[arg-type]
    assert "content-encoding" not in small.headers
    assert small.headers["x-shape"] == "10"


def test_binary_is_little_endian_with_shape() -> None:
    array = np.arange(6, dtype=">i4").reshape(3, 2).astype(np.int32)
    response = binary.array_response(array)
    assert response.headers["x-dtype"] == "int32"
    assert response.headers["x-shape"] == "3,2"
    assert response.body == np.arange(6, dtype="<i4").tobytes()
    with pytest.raises(TypeError):
        binary.array_response(np.zeros(2, np.float64))


def test_expression_cache_keeps_the_last_32(ds: Dataset) -> None:
    calls: list[str] = []

    class Counting:
        def expression(self, gene: str, layer: str | None = None) -> np.ndarray:
            calls.append(gene)
            return ds.expression(gene, layer)

    cache = deps.ExpressionCache()
    names = [str(g) for g in ds.var_names()[:33]]
    for name in names:
        cache.get(Counting(), name, None)  # type: ignore[arg-type]
    cache.get(Counting(), names[-1], None)  # type: ignore[arg-type]
    assert len(calls) == 33  # cached
    cache.get(Counting(), names[0], None)  # type: ignore[arg-type]
    assert len(calls) == 34  # evicted, read again


def test_reads_for_gone_clients_are_abandoned() -> None:
    import asyncio

    with pytest.raises(deps.ClientGoneError):
        asyncio.run(deps.read(_Request(gone=True), lambda: 1))  # type: ignore[arg-type]
    assert asyncio.run(deps.read(_Request(), lambda: 1)) == 1  # type: ignore[arg-type]


# Schema and launch ------------------------------------------------------------


def test_committed_schema_is_current() -> None:
    sys.path.insert(0, str(ROOT / "backend" / "scripts"))
    try:
        from export_openapi import SCHEMA_PATH, render
    finally:
        sys.path.pop(0)
    assert SCHEMA_PATH.read_text(encoding="utf-8") == render(), (
        "backend/openapi.json is stale; run backend/scripts/export_openapi.py"
    )


def test_only_loopback_is_allowed() -> None:
    check_host("127.0.0.1")
    for host in ("0.0.0.0", "::", "192.168.1.5", "localhost"):
        with pytest.raises(ValueError, match="refusing to bind"):
            check_host(host)
    assert make_token() != make_token() and len(make_token()) >= 40
    assert launch_url(8799, "abc") == "http://127.0.0.1:8799/?token=abc"


def test_launch_with_a_missing_path_is_a_plain_error(tmp_path: Path) -> None:
    result = CliRunner().invoke(
        cli, ["launch", str(tmp_path / "none.h5ad"), "--no-browser"]
    )
    assert result.exit_code == 1 and result.output.startswith("error: ")


def test_launch_serves_on_loopback_with_its_token(small_dataset_path: Path) -> None:
    process = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "tessellum",
            "launch",
            str(small_dataset_path),
            "--no-browser",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    try:
        assert process.stdout is not None
        line = process.stdout.readline()
        match = re.match(r"Open: (http://127\.0\.0\.1:(\d+))/\?token=(\S+)", line)
        assert match, line
        base, token = match.group(1), match.group(3)
        deadline = time.monotonic() + 30
        while True:
            try:
                urllib.request.urlopen(f"{base}/api/health", timeout=1)
                break
            except OSError:
                assert time.monotonic() < deadline, "server did not start"
                time.sleep(0.2)
        request = urllib.request.Request(
            f"{base}/api/dataset", headers={"Authorization": f"Bearer {token}"}
        )
        with urllib.request.urlopen(request, timeout=10) as response:
            assert json.load(response)["n_obs"] == 10_000
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(f"{base}/api/dataset", timeout=10)
        assert refused.value.code == 401
    finally:
        process.terminate()
        process.wait(timeout=10)


# The built interface ------------------------------------------------------------


@pytest.fixture
def static_dir(tmp_path: Path) -> Path:
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<html>app</html>")
    (tmp_path / "assets" / "app.js").write_text("console.log(1)")
    (tmp_path.parent / "secret.txt").write_text("outside")
    return tmp_path


def test_interface_is_served_with_index_fallback(ds: Dataset, static_dir: Path) -> None:
    client = TestClient(create_app(ds, TOKEN, static_dir))
    assert client.get("/").text == "<html>app</html>"
    assert client.get("/assets/app.js").text == "console.log(1)"
    deep = client.get("/some/app/route")
    assert deep.status_code == 200 and deep.text == "<html>app</html>"
    assert "secret" not in client.get("/../secret.txt").text
    assert "secret" not in client.get("/assets/%2e%2e/%2e%2e/secret.txt").text


def test_the_interface_may_load_only_its_own_files(
    ds: Dataset, static_dir: Path
) -> None:
    client = TestClient(create_app(ds, TOKEN, static_dir))
    for path in ("/", "/some/route", "/index.html"):
        policy = client.get(path).headers["Content-Security-Policy"].split("; ")
        assert "default-src 'self'" in policy
        assert not any("unsafe" in rule or "http" in rule for rule in policy)


def test_unknown_api_paths_are_json_404s(ds: Dataset, static_dir: Path) -> None:
    client = TestClient(create_app(ds, TOKEN, static_dir))
    response = client.get("/api/nope", headers=AUTH)
    assert response.status_code == 404
    assert response.json() == {"detail": "no API route /api/nope"}


def test_missing_build_explains_how_to_build(ds: Dataset, tmp_path: Path) -> None:
    response = TestClient(create_app(ds, TOKEN, tmp_path / "none")).get("/")
    assert response.status_code == 404
    assert "npm --prefix frontend run build" in response.json()["detail"]


def test_dev_mode_needs_a_token(
    small_dataset_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("TESSELLUM_DEV_TOKEN", raising=False)
    result = CliRunner().invoke(cli, ["launch", str(small_dataset_path), "--dev"])
    assert result.exit_code == 1 and "TESSELLUM_DEV_TOKEN" in result.output

"""Tests of the workflow routes, against a run of the small fixture."""

import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient

from tessellum.data.dataset import open_dataset
from tessellum.server.app import create_app

AUTH = {"Authorization": "Bearer secret"}


@pytest.fixture
def client(
    small_dataset_path: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> Iterator[TestClient]:
    monkeypatch.setenv("TESSELLUM_TEST_STEPS", "1")
    dataset = open_dataset(small_dataset_path)
    app = create_app(dataset, "secret", workspace=tmp_path)
    with TestClient(app, headers=AUTH) as client:
        assert client.post("/api/runs", json={"name": "first"}).status_code == 200
        yield client
    dataset.close()


def start(client: TestClient, **params: Any) -> str:
    response = client.post("/api/runs/first/steps/noop", json={"params": params})
    assert response.status_code == 200, response.text
    return str(response.json()["id"])


def wait(client: TestClient, job: str, *states: str) -> dict[str, Any]:
    end = time.monotonic() + 60
    while True:
        status: dict[str, Any] = client.get(f"/api/jobs/{job}").json()
        if status["state"] in states:
            return status
        assert time.monotonic() < end, status
        time.sleep(0.05)


def noop_state(client: TestClient) -> dict[str, Any]:
    steps = client.get("/api/runs/first").json()["steps"]
    return {step["name"]: step for step in steps}["noop"]


def test_the_step_list_describes_the_form(client: TestClient) -> None:
    steps = {step["name"]: step for step in client.get("/api/workflow/steps").json()}
    assert list(steps) == [
        "noop",
        "sample_metadata",
        "regions",
        "qc",
        "normalise",
        "features",
        "pca",
        "neighbours",
        "umap_a",
        "umap_b",
        "clustering",
        "markers",
        "labels_manual",
        "de",
    ]
    assert steps["noop"]["depends_on"] == []
    assert steps["noop"]["random"]
    assert not steps["sample_metadata"]["random"]
    for step in steps.values():
        schema = step["parameters"]
        models = schema.get("$defs", {})
        models.pop("CellSet", None)  # filled in from a saved selection
        models.pop("DrawnRegion", None)  # filled in by drawing
        for model in (schema, *models.values()):
            for name, field in model["properties"].items():
                assert field["description"], name
                assert "default" in field, name


def test_runs_are_created_and_listed(client: TestClient, tmp_path: Path) -> None:
    client.post("/api/runs", json={"name": "second"})
    runs = client.get("/api/runs").json()
    assert [run["name"] for run in runs] == ["first", "second"]
    assert Path(runs[0]["path"]).parent == tmp_path / "small"
    again = client.post("/api/runs", json={"name": "first"})
    assert again.status_code == 409
    assert "already an analysis" in again.json()["detail"]
    assert client.post("/api/runs", json={"name": "../up"}).status_code == 422
    assert client.get("/api/runs/none").status_code == 404


def test_a_step_runs_and_its_outputs_show(client: TestClient) -> None:
    before = client.get("/api/dataset").json()
    assert noop_state(client)["status"] == "not run"
    assert client.get("/api/runs/first/steps/noop/record").status_code == 404
    assert client.get("/api/runs/first/steps/noop/diagnostics").status_code == 404

    wait(client, start(client, groups=3), "done")
    state = noop_state(client)
    assert (state["status"], state["outputs"]) == ("done", "done")
    assert state["changed_inputs"] == []
    assert [flag["code"] for flag in state["flags"]] == ["noop"]
    record = client.get("/api/runs/first/steps/noop/record").json()
    assert record["parameters"] == {"seconds": 0.0, "groups": 3}
    diagnostic = client.get("/api/runs/first/steps/noop/diagnostics").json()
    assert sum(diagnostic["data"]["cells"]) == before["n_obs"]
    levels = {check["code"]: check["level"] for check in diagnostic["checks"]}
    assert levels == {"noop": "info", "groups": "none"}

    view = client.get("/api/dataset?run=first").json()
    added = {c["name"] for c in view["columns"]} - {
        c["name"] for c in before["columns"]
    }
    assert added == {"noop_group", "noop_value"}
    assert view["embeddings"] == [*before["embeddings"], "X_noop"]
    assert view["embedding_steps"] == {"X_noop": "noop"}
    assert before["embedding_steps"] == {}
    steps = {c["name"]: c["step"] for c in view["columns"]}
    assert steps["noop_group"] == "noop"
    assert steps["cluster"] is None
    assert view["prepared"] == before["prepared"]
    assert client.get("/api/dataset").json() == before


def test_every_view_can_use_the_outputs(client: TestClient) -> None:
    wait(client, start(client), "done")
    codes = client.get("/api/obs/noop_group?run=first")
    counts = client.get("/api/obs/noop_group/categories?run=first").json()["counts"]
    assert np.bincount(np.frombuffer(codes.content, "<i4")).tolist() == counts
    assert client.get("/api/obs/noop_group").status_code == 404

    coords = client.get("/api/embeddings/X_noop?run=first")
    assert len(coords.content) == sum(counts) * 2 * 4
    square = [[-1, -1], [2, -1], [2, 2], [-1, 2]]
    lasso = {"space": "embedding", "name": "X_noop", "polygon": square}
    selected = client.post("/api/select?run=first", json=lasso)
    assert selected.status_code == 200, selected.text

    body = {"column": "noop_group", "cells": [0, 1, 2]}
    shares = client.post("/api/summaries/composition?run=first", json=body)
    assert shares.status_code == 200
    genes = [client.get("/api/genes?query=GENE").json()["genes"][0]["name"]]
    body = {"genes": genes, "group_column": "noop_group"}
    dots = client.post("/api/summaries/expression?run=first", json=body)
    assert dots.status_code == 200, dots.text


def test_cancel_and_rerun(client: TestClient) -> None:
    job = start(client, seconds=20)
    running = wait(client, job, "running")
    assert running["message"]
    assert noop_state(client)["status"] == "running"
    busy = client.post("/api/runs/first/steps/noop", json={})
    assert busy.status_code == 409
    assert client.get("/api/health").status_code == 200

    begin = time.monotonic()
    client.delete(f"/api/jobs/{job}")
    wait(client, job, "cancelled")
    assert time.monotonic() - begin < 2
    assert noop_state(client)["status"] == "not run"
    wait(client, start(client), "done")
    assert noop_state(client)["status"] == "done"


def test_bad_requests_are_explained(client: TestClient) -> None:
    url = "/api/runs/first/steps/noop"
    response = client.post(url, json={"params": {"groups": 9, "secnds": 1}})
    assert response.status_code == 422
    assert "groups: Input should be 2, 3 or 4" in response.json()["detail"]
    assert "secnds: Extra inputs" in response.json()["detail"]
    missing = client.post("/api/runs/first/steps/nothing", json={})
    assert missing.status_code == 404


def test_tables_are_kept_and_never_replaced(client: TestClient, tmp_path: Path) -> None:
    url, table = "/api/runs/first/tables", {"name": "samples.csv", "text": "a,b\r\n1,2"}
    info = {"name": "samples.csv", "columns": ["a", "b"]}
    assert client.get(url).json() == []
    assert client.post(url, json=table).json() == info
    assert client.get(url).json() == [info]
    saved = tmp_path / "small" / "first.analysis.zarr" / "tables" / "samples.csv"
    assert saved.read_bytes() == b"a,b\r\n1,2"
    assert client.post(url, json=table).status_code == 200
    assert client.post(url, json={**table, "text": "a\n1"}).status_code == 409
    for name in ("../samples.csv", "samples.xlsx"):
        assert client.post(url, json={**table, "name": name}).status_code == 422


def test_a_step_is_marked_as_reviewed_until_it_runs_again(client: TestClient) -> None:
    review = "/api/runs/first/steps/noop/review"
    assert client.put(review).status_code == 404
    wait(client, start(client), "done")
    record = client.get("/api/runs/first/steps/noop/record").content
    assert noop_state(client)["reviewed"] is None

    saved = client.put(review)
    assert saved.status_code == 200
    state = noop_state(client)
    assert state["reviewed"] == saved.json()["reviewed"]
    assert (state["status"], len(state["flags"])) == ("done", 1)
    assert client.get("/api/runs/first/steps/noop/record").content == record

    assert client.delete(review).status_code == 204
    assert noop_state(client)["reviewed"] is None
    client.put(review)
    wait(client, start(client), "done")
    assert noop_state(client)["reviewed"] is None

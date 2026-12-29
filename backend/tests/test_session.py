"""Sessions and CSV exports: round trips, refusals, and an untouched source."""

import base64
import hashlib
import io
import json
import zlib
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from hypothesis import given
from hypothesis import strategies as st
from pydantic import ValidationError

from tessellum import __version__
from tessellum.data.dataset import open_dataset
from tessellum.export import annotations_csv, cell_ids_csv
from tessellum.server.app import create_app
from tessellum.session import (
    CellSet,
    ChecksumMismatchError,
    Layout,
    Session,
    check_session,
    data_dir,
    decode_mask,
    encode_mask,
    load_session,
    save_session,
    session_path,
)

TOKEN = "test-token"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
N = 21  # not a multiple of 8, so the last byte is padded


# Bitmasks ---------------------------------------------------------------------


@given(st.lists(st.booleans(), min_size=1, max_size=300))
def test_bitmask_round_trip(values: list[bool]) -> None:
    mask = np.array(values)
    decoded = decode_mask(encode_mask(np.flatnonzero(mask), len(mask)), len(mask))
    assert decoded.dtype == bool
    np.testing.assert_array_equal(decoded, mask)


def test_bitmask_is_zlib_compressed_packbits() -> None:
    raw = zlib.decompress(base64.b64decode(encode_mask(np.array([0, 9]), 10)))
    assert raw == np.packbits([1, 0, 0, 0, 0, 0, 0, 0, 0, 1]).tobytes()


@pytest.mark.parametrize(
    "encoded",
    [
        "not base64!",
        base64.b64encode(b"not zlib").decode(),
        encode_mask(np.array([0]), 80),  # too long
        encode_mask(np.array([0]), 8),  # too short
        base64.b64encode(zlib.compress(bytes(10_000_000))).decode(),
    ],
)
def test_bitmask_refusals(encoded: str) -> None:
    with pytest.raises(ValueError, match="not a set of cells"):
        decode_mask(encoded, N)


# Session files ----------------------------------------------------------------

finite = st.floats(allow_nan=False, allow_infinity=False)
fraction = st.floats(0, 1)
names = st.text(st.characters(codec="utf-8"), min_size=1, max_size=20)
masks = st.lists(st.integers(0, N - 1), unique=True).map(
    lambda cells: encode_mask(np.array(cells, dtype=int), N)
)
cameras = st.none() | st.fixed_dictionaries(
    {"target": st.tuples(finite, finite, finite), "zoom": finite}
)
displays = st.fixed_dictionaries(
    {
        "channels": st.dictionaries(
            names,
            st.fixed_dictionaries(
                {},
                optional={
                    "visible": st.booleans(),
                    "colour": st.just("#0080FF"),
                    "range": st.none() | st.tuples(finite, finite),
                    "gamma": st.floats(0.1, 5),
                },
            ),
            max_size=3,
        ),
        "solo": st.none() | names,
        "per_sample": st.booleans(),
        "opacity": st.none() | fraction,
        "image_type": st.sampled_from(["fluorescence", "h&e", "h-dab", "other"]),
        "view": st.sampled_from(["original", "stain-1", "stain-3", "residual"]),
        "stains": st.dictionaries(
            names,
            st.fixed_dictionaries(
                {"gamma": st.floats(0.1, 5), "vector": st.just((0.6, 0.7, 0))}
            ),
            max_size=2,
        ),
        "other": st.lists(names, max_size=3),
        "background": st.none() | st.tuples(*[st.floats(1, 255)] * 3),
    }
)
pixels = st.integers(0, 10_000)
layouts = st.fixed_dictionaries(
    {},
    optional={
        "left_tab": st.sampled_from(["project", "workflow", "sets"]),
        "right_tab": st.sampled_from(["step", "view"]),
        "centre": st.sampled_from(["plots", "both", "map"]),
        "step": st.none() | names,
        "left_width": pixels,
        "right_width": pixels,
        "code_height": pixels,
        "left_open": st.booleans(),
        "right_open": st.booleans(),
        "code_open": st.booleans(),
        "theme": st.sampled_from(["system", "light", "dark"]),
    },
)
sessions = st.builds(
    Session.model_validate,
    st.fixed_dictionaries(
        {
            "schema_version": st.just(1),
            "dataset_checksum": st.text("0123456789abcdef", min_size=64, max_size=64),
            "embedding": st.fixed_dictionaries(
                {"name": st.none() | names, "camera": cameras}
            ),
            "spatial": st.fixed_dictionaries(
                {
                    "sample": st.none() | names,
                    "camera": cameras,
                    "show_image": st.booleans(),
                    "image_opacity": fraction,
                    "image": st.none()
                    | st.fixed_dictionaries({"name": names, "added": st.booleans()}),
                    "images": st.dictionaries(names, displays, max_size=3),
                    "cells": st.sampled_from(["colour", "neutral", "hidden"]),
                }
            ),
            "colouring": st.fixed_dictionaries(
                {
                    "kind": st.sampled_from([None, "categorical", "continuous"]),
                    "name": st.none() | names,
                    "layer": st.none() | names,
                    "colour_map": st.sampled_from(["viridis", "cividis", "magma"]),
                    "value_range": st.none() | st.tuples(finite, finite),
                    "zeros_grey": st.booleans(),
                    "hidden": st.lists(names, max_size=4),
                }
            ),
            "point_size": st.floats(0.5, 10),
            "opacity": fraction,
            "selection": st.none() | masks,
            "sets": st.lists(
                st.fixed_dictionaries({"name": names, "cells": masks}), max_size=4
            ),
        },
        # Sessions saved before the window had a layout have none.
        optional={"layout": layouts},
    ),
)


@given(sessions)
def test_session_round_trip(session: Session) -> None:
    before = datetime.now(UTC)
    saved = save_session(session)
    assert load_session(session.dataset_checksum, N) == saved
    assert saved.app_version == __version__
    assert saved.saved_at is not None and saved.saved_at >= before
    unstamped = saved.model_copy(update={"app_version": None, "saved_at": None})
    assert unstamped == session


@pytest.fixture
def session() -> Session:
    return Session.model_validate(
        {
            "schema_version": 1,
            "dataset_checksum": "a" * 64,
            "embedding": {"name": "X_umap", "camera": {"target": [1, 2, 0], "zoom": 3}},
            "spatial": {
                "sample": "s1",
                "camera": None,
                "show_image": True,
                "image_opacity": 0.5,
            },
            "colouring": {
                "kind": "categorical",
                "name": "cluster",
                "layer": None,
                "colour_map": "viridis",
                "value_range": None,
                "zeros_grey": False,
                "hidden": ["c3"],
            },
            "point_size": 2,
            "opacity": 0.8,
            "selection": None,
            "sets": [{"name": "a", "cells": encode_mask(np.array([1, 5]), N)}],
        }
    )


def test_another_datasets_session_is_refused_with_both_checksums(
    session: Session,
) -> None:
    with pytest.raises(ChecksumMismatchError, match=f"{'a' * 64}.*{'b' * 64}"):
        check_session(session, "b" * 64, N)


def test_sets_that_do_not_fit_are_refused(session: Session) -> None:
    check_session(session, "a" * 64, N)
    with pytest.raises(ValueError, match="80 cells"):
        check_session(session, "a" * 64, 80)


def test_unreadable_session_names_the_file(session: Session) -> None:
    path = session_path("c" * 64)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("{")
    with pytest.raises(ValueError, match=path.name):
        load_session("c" * 64, N)
    newer = session.model_dump(mode="json") | {"schema_version": 2}
    path.write_text(json.dumps(newer))
    with pytest.raises(ValueError, match="schema_version"):
        load_session("c" * 64, N)


def test_saving_leaves_no_partial_files(session: Session) -> None:
    save_session(session)
    save_session(session)
    assert not list(session_path("a" * 64).parent.glob("*.tmp"))


def test_data_dir_defaults_to_the_user_data_directory(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("TESSELLUM_WORKSPACE")
    assert data_dir().name == "tessellum"
    assert Path.home() in data_dir().parents


# CSV --------------------------------------------------------------------------


def test_csv_quotes_awkward_names() -> None:
    names = np.array(['a,"1"', "b", "ç"])
    mask = np.array([True, False, True])
    ids = pd.read_csv(io.StringIO(cell_ids_csv(names, mask)))
    assert ids["cell_id"].tolist() == ['a,"1"', "ç"]
    table = pd.read_csv(io.StringIO(annotations_csv(names, {"x, y": mask})))
    assert table["cell_id"].tolist() == names.tolist()
    assert table["x, y"].dtype == bool
    np.testing.assert_array_equal(table["x, y"], mask)


def test_a_set_cannot_replace_the_identifier_column() -> None:
    with pytest.raises(ValueError, match="cell_id"):
        annotations_csv(np.array(["a"]), {"cell_id": np.array([True])})


# Routes, and S7 ---------------------------------------------------------------


def test_scripted_session_leaves_the_source_unchanged(
    small_dataset_path: Path, tmp_path: Path, session: Session
) -> None:
    source = tmp_path / "small.h5ad"
    source.write_bytes(small_dataset_path.read_bytes())
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    ds = open_dataset(source)
    checksum = ds.checksum()
    client = TestClient(create_app(ds, TOKEN), headers=AUTH)

    assert client.get("/api/session").json() is None
    box = {"space": "embedding", "name": "X_umap"}
    corners = [[-99, -99], [0, -99], [0, 99], [-99, 99]]
    found = client.post("/api/select", json={**box, "polygon": corners})
    cells = np.frombuffer(found.content, np.uint32)
    assert 0 < len(cells) < ds.n_obs
    left = CellSet(name="left", cells=encode_mask(cells, ds.n_obs))
    few = CellSet(name="few", cells=encode_mask(np.array([3, 7]), ds.n_obs))
    body = session.model_copy(
        update={"dataset_checksum": checksum, "sets": [left, few]}
    ).model_dump(mode="json")

    refused = client.put("/api/session", json={**body, "dataset_checksum": "b" * 64})
    assert refused.status_code == 409
    assert "b" * 64 in refused.json()["detail"]
    assert checksum in refused.json()["detail"]
    assert client.get("/api/session").json() is None

    saved = client.put("/api/session", json=body)
    assert saved.status_code == 200, saved.text
    assert client.get("/api/session").json() == saved.json()

    names = ds.obs_names()
    csv = client.post("/api/export/cells", json=left.model_dump())
    assert csv.headers["content-type"].startswith("text/csv")
    ids = pd.read_csv(io.StringIO(csv.text))["cell_id"]
    np.testing.assert_array_equal(ids, names[cells])
    sets = [left.model_dump(), few.model_dump()]
    csv = client.post("/api/export/annotations", json={"sets": sets})
    table = pd.read_csv(io.StringIO(csv.text))
    assert table.columns.tolist() == ["cell_id", "left", "few"]
    np.testing.assert_array_equal(table["cell_id"], names)
    np.testing.assert_array_equal(np.flatnonzero(table["left"]), cells)
    assert np.flatnonzero(table["few"]).tolist() == [3, 7]
    twice = client.post("/api/export/annotations", json={"sets": [sets[0], sets[0]]})
    assert twice.status_code == 422 and "rename" in twice.json()["detail"]

    assert ds.checksum() == checksum
    ds.close()
    assert hashlib.sha256(source.read_bytes()).hexdigest() == digest
    assert [p.name for p in tmp_path.iterdir()] == ["small.h5ad"]


def test_a_session_from_before_the_image_settings_still_opens(session: Session) -> None:
    # The fixture has none of them.
    assert session.spatial.image is None
    assert session.spatial.images == {}
    assert session.spatial.cells == "colour"


def test_a_session_from_before_the_layout_opens_with_the_first_one(
    session: Session,
) -> None:
    assert "layout" not in session.model_fields_set
    assert session.layout == Layout()


@pytest.mark.parametrize(
    "layout",
    [{"left_tab": "view"}, {"left_width": -1}, {"theme": "blue"}, {"width": 100}],
)
def test_a_layout_that_the_window_does_not_have_is_refused(
    session: Session, layout: dict[str, object]
) -> None:
    with pytest.raises(ValidationError):
        Session.model_validate({**session.model_dump(), "layout": layout})


@pytest.mark.parametrize(
    "channel", [{"colour": "red"}, {"gamma": 0}, {"gamma": 6}, {"range": [0, np.inf]}]
)
def test_channel_settings_that_cannot_be_drawn_are_refused(
    session: Session, channel: dict[str, object]
) -> None:
    raw = session.model_dump()
    raw["spatial"]["images"] = {"stains": {"channels": {"DAPI": channel}}}
    with pytest.raises(ValidationError):
        Session.model_validate(raw)

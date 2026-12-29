"""Tests of files of landmarks: writing, opening, and what is refused."""

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import tifffile
from fastapi.testclient import TestClient
from hypothesis import given
from hypothesis import strategies as st

from tessellum.data.dataset import open_dataset
from tessellum.server.app import create_app
from tessellum.workflow import api
from tessellum.workflow import landmark_files as lf
from tessellum.workflow import transforms as tf

IMAGE = lf.ImageIdentity(name="he", file="slide.tif", width=700, height=600)
DATASET = lf.DatasetIdentity(checksum="abc", sample="s1", microns_per_unit=0.5)
PAIRS = [
    tf.Landmark(image=(10.1, 20), sample=(1 / 3, -5)),
    tf.Landmark(image=(690, 30), sample=(900.25, 12)),
    tf.Landmark(image=(300, 599), sample=(410, 777)),
]
ORIGIN = tf.FromLandmarks(landmarks=PAIRS, model="affine")

places = st.floats(allow_nan=False, allow_infinity=False, width=64)
origins = st.builds(
    tf.FromLandmarks,
    model=st.sampled_from(["similarity", "affine"]),
    mirrored=st.booleans(),
    landmarks=st.lists(
        st.builds(
            tf.Landmark,
            image=st.tuples(st.floats(0, 700), st.floats(0, 600)),
            sample=st.tuples(places, places),
        ),
        min_size=1,
        max_size=8,
    ),
)


def matrix(origin: tf.FromLandmarks) -> Any:
    try:
        return tf.fit(origin).matrix.tolist()
    except ValueError as error:
        return str(error)


@given(origins)
def test_a_file_gives_back_exactly_what_was_written(origin: tf.FromLandmarks) -> None:
    with np.errstate(all="ignore"):  # places as far as numbers go
        file = lf.read_file(lf.write_json(origin, IMAGE, DATASET), "a.json")
        assert isinstance(file, lf.LandmarkFile)
        again = tf.FromLandmarks(
            model=file.model, mirrored=file.mirrored, landmarks=file.landmarks
        )
        assert again == origin
        assert matrix(again) == matrix(origin)
    assert lf.read_file(lf.write_csv(origin, IMAGE), "a.csv") == origin.landmarks


def test_what_a_file_holds() -> None:
    found = json.loads(lf.write_json(ORIGIN, IMAGE, DATASET))
    assert found["format"] == "tessellum-landmarks" and found["version"] == 1
    assert found["image"] == IMAGE.model_dump()
    assert found["dataset"] == DATASET.model_dump()
    assert found["result"]["matrix"] == tf.fit(ORIGIN).matrix.tolist()
    assert lf.write_csv(ORIGIN, IMAGE).splitlines()[:2] == [
        "pair,image_x,image_y,sample_x,sample_y",
        "1,10.1,20.0,0.3333333333333333,-5.0",
    ]
    # One pair fixes nothing yet, but can be shared.
    one = tf.FromLandmarks(landmarks=PAIRS[:1])
    assert json.loads(lf.write_json(one, IMAGE, DATASET))["result"] is None


def test_a_spreadsheets_csv_is_read() -> None:
    text = "\ufeffsample_x,sample_y,note,image_x,image_y\r\n1,2,left,3,4\r\n\r\n"
    expected = [tf.Landmark(image=(3, 4), sample=(1, 2))]
    assert lf.read_file(text, "a.CSV") == expected


def changed(**parts: Any) -> str:
    return json.dumps(json.loads(lf.write_json(ORIGIN, IMAGE, DATASET)) | parts)


def without(part: str) -> str:
    found = json.loads(lf.write_json(ORIGIN, IMAGE, DATASET))
    del found[part]
    return json.dumps(found)


HEAD = "image_x,image_y,sample_x,sample_y\n"


@pytest.mark.parametrize(
    ("name", "text", "message"),
    [
        ("a.json", "{", "a.json: not a JSON file"),
        ("a.json", "[[1, 0, 0]]", "not a file of landmarks"),
        ("a.json", changed(version=2), "has version 2, .* opens version 1"),
        ("a.json", without("model"), "model: field required"),
        ("a.json", without("image"), "image: field required"),
        ("a.json", changed(landmarks=[]), "no pairs"),
        (
            "a.json",
            changed(landmarks=[{"image": [1, "2"], "sample": [3, 4]}]),
            "landmarks, 1, image, 2: .*valid number",
        ),
        (
            "a.json",
            changed(landmarks=[{"image": [1, 2], "sample": [float("nan"), 4]}]),
            "pair 1 is not a place",
        ),
        ("a.csv", "1,2,3,4\n", "a.csv: it needs the columns image_x"),
        ("a.csv", "", "needs the columns"),
        ("a.csv", HEAD, "no pairs"),
        ("a.csv", HEAD + "1,2,3,4\n1,2,x,4\n", "pair 2 does not have four numbers"),
        ("a.csv", HEAD + "1,2,3\n", "pair 1 does not have four numbers"),
        ("a.csv", HEAD + "1,2,inf,4\n", "pair 1 is not a place"),
    ],
)
def test_other_files_are_refused(name: str, text: str, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        lf.read_file(text, name)


def test_a_file_is_checked_against_the_image_and_dataset() -> None:
    file = lf.read_file(lf.write_json(ORIGIN, IMAGE, DATASET), "a.json")
    assert lf.check_file(file, IMAGE, DATASET) == []

    wider = IMAGE.model_copy(update={"width": 1700})
    with pytest.raises(ValueError, match=r"700 by 600 pixels, and he has 1,700 by 600"):
        lf.check_file(file, wider, DATASET)

    other = DATASET.model_copy(update={"checksum": "xyz"})
    [note] = lf.check_file(file, IMAGE, other)
    assert note.kind == "warning" and "another dataset" in note.text

    elsewhere = DATASET.model_copy(update={"sample": "s2"})
    [note] = lf.check_file(file, IMAGE, elsewhere)
    assert note.kind == "info" and "s1" in note.text and "s2" in note.text

    [note] = lf.check_file(PAIRS, IMAGE, DATASET)
    assert note.kind == "warning" and "CSV" in note.text


def test_landmarks_outside_the_image_are_refused() -> None:
    small = IMAGE.model_copy(update={"height": 599 - 1})
    with pytest.raises(ValueError, match="pair 3 lies outside the image"):
        lf.check_file(PAIRS, small, DATASET)
    # Also when they are written, by the user who can move them.
    for write in (
        lambda: lf.write_json(ORIGIN, small, DATASET),
        lambda: lf.write_csv(ORIGIN, small),
    ):
        with pytest.raises(ValueError, match="pair 3 lies outside the image"):
            write()


def test_a_second_run_repeats_a_placement_from_the_file(
    fixture_dir: Path, tmp_path: Path
) -> None:
    path = fixture_dir / "tma.h5ad"
    secret = tmp_path / "private folder"
    secret.mkdir()
    pixels = np.random.default_rng(0).integers(0, 255, (600, 700, 3), np.uint8)
    tifffile.imwrite(secret / "slide.tif", pixels, photometric="rgb")
    runs = [api.create_run(path, name, workspace=tmp_path) for name in ("one", "two")]
    for run in runs:
        api.add_image(run, secret / "slide.tif", "he")
    first = api.place_image(runs[0], "he", "s1", ORIGIN)

    app = create_app(open_dataset(path), token="t", workspace=tmp_path)
    with TestClient(app, headers={"Authorization": "Bearer t"}) as client:
        body = {"sample": "s1", "origin": ORIGIN.model_dump()}
        url = "/api/runs/{}/images/he/landmarks/{}"
        files = {}
        for form in ("json", "csv"):
            got = client.post(url.format("one", "file"), json=body | {"form": form})
            files[form] = got.json()
            assert files[form]["name"] == f"he-landmarks.{form}"
            assert "private" not in got.text and str(tmp_path) not in got.text
        opened = client.post(
            url.format("two", "open"), json=files["json"] | {"sample": "s1"}
        ).json()
        assert opened["notes"] == [] and opened["model"] == "affine"
        assert runs[1].transforms() == []  # nothing is saved by opening
        origin = {key: opened[key] for key in ("model", "mirrored", "landmarks")}
        saved = client.put(
            "/api/runs/two/transforms/he",
            json={"sample": "s1", "origin": origin | {"kind": "landmarks"}},
        ).json()
        assert saved["matrix"] == first.matrix
        opened = client.post(
            url.format("two", "open"), json=files["csv"] | {"sample": "s1"}
        ).json()
        assert opened["model"] is None and len(opened["notes"]) == 1
        for wrong in ({"sample": "none"}, {"sample": "s1", "text": "{"}):
            got = client.post(url.format("two", "open"), json=files["json"] | wrong)
            assert got.status_code == (404 if "text" not in wrong else 422)

    # And from a script.
    for form, options in (("json", {}), ("csv", {"model": "affine"})):
        (tmp_path / f"a.{form}").write_text(files[form]["text"])
        assert api.read_landmarks(tmp_path / f"a.{form}", **options) == ORIGIN

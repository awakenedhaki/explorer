"""Tests of transforms, fitting them, images, and regions drawn on an image."""

import json
import time
from pathlib import Path
from typing import Any

import anndata as ad
import numpy as np
import pytest
import tifffile
from fastapi.testclient import TestClient
from hypothesis import given
from hypothesis import strategies as st

from tessellum.data.dataset import open_dataset
from tessellum.data.images import halve, rgb8_tile, to_source
from tessellum.server.app import create_app
from tessellum.workflow import api
from tessellum.workflow import transforms as tf
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.run_images import add_image, open_image, run_images

# The form of Xenium Explorer's alignment file. Like the one 10x publishes for
# a breast tumour, it turns the image over: that slide was scanned mirrored.
XENIUM = "1.7125,0.0083,-10397.2\n0.0083,-1.7125,37211.5\n0,0,1\n"


def similarity(
    degrees: float, scale: float, shift: tuple[float, float], mirrored: bool = False
) -> np.ndarray:
    angle = np.deg2rad(degrees)
    cos, sin = scale * np.cos(angle), scale * np.sin(angle)
    flip = -1 if mirrored else 1
    return np.array(
        [[cos, -sin * flip, shift[0]], [sin, cos * flip, shift[1]], [0, 0, 1]]
    )


def pairs(image: np.ndarray, sample: np.ndarray) -> list[tf.Landmark]:
    both = zip(image.tolist(), sample.tolist(), strict=True)
    return [tf.Landmark(image=tuple(a), sample=tuple(b)) for a, b in both]


# Matrices ---------------------------------------------------------------------

number = st.floats(-1e4, 1e4)
matrices = st.builds(
    lambda angle, sx, sy, shear, x, y, flip: (
        similarity(angle, 1, (x, y))
        @ np.array([[sx, shear * sy, 0], [0, flip * sy, 0], [0, 0, 1]])
    ),
    st.floats(0, 360),
    st.floats(0.1, 10),
    st.floats(0.1, 10),
    st.floats(-2, 2),
    number,
    number,
    st.sampled_from([1, -1]),
)
points = st.lists(st.tuples(number, number), min_size=1, max_size=5).map(np.array)


@given(matrices, points)
def test_a_transform_and_its_inverse_lead_back(
    matrix: np.ndarray, xy: np.ndarray
) -> None:
    back = tf.apply(tf.invert(matrix), tf.apply(matrix, xy))
    np.testing.assert_allclose(back, xy, atol=1e-3)


@given(matrices, matrices, points)
def test_composing_is_applying_one_then_the_other(
    first: np.ndarray, second: np.ndarray, xy: np.ndarray
) -> None:
    expected = tf.apply(second, tf.apply(first, xy))
    found = tf.apply(tf.compose(first, second), xy)
    np.testing.assert_allclose(found, expected, rtol=1e-6, atol=1e-3)


@given(matrices, matrices)
def test_an_inverse_of_two_is_the_inverses_in_reverse(
    first: np.ndarray, second: np.ndarray
) -> None:
    whole = tf.invert(tf.compose(first, second))
    parts = tf.compose(tf.invert(second), tf.invert(first))
    np.testing.assert_allclose(whole, parts, rtol=1e-6, atol=1e-6)


# Reading files ----------------------------------------------------------------


def test_xenium_explorers_file_is_read_as_it_is_meant() -> None:
    matrix = tf.read_matrix(XENIUM, "he_imagealignment.csv")
    origin = tf.FromMatrix(file="he.csv", matrix=matrix, pixel_size=0.2125)
    found = tf.derive(origin)
    # H&E pixels to the instrument's pixels, then to micrometres.
    u, v = 10_000, 8_000
    x = (1.7125 * u + 0.0083 * v - 10397.2) * 0.2125
    y = (0.0083 * u - 1.7125 * v + 37211.5) * 0.2125
    np.testing.assert_allclose(tf.apply(found, np.array([[u, v]])), [[x, y]])
    assert tf.is_mirrored(found)


def test_a_file_that_leads_the_other_way_gives_the_same_when_inverted() -> None:
    matrix = np.array(tf.read_matrix(XENIUM, "a.csv"))
    other = tf.FromMatrix(
        file="b.csv", matrix=tf.invert(matrix).tolist(), inverted=True, pixel_size=0.5
    )
    expected = tf.derive(
        tf.FromMatrix(file="a", matrix=matrix.tolist(), pixel_size=0.5)
    )
    np.testing.assert_allclose(tf.derive(other), expected, rtol=1e-9)


@pytest.mark.parametrize(
    ("name", "text"),
    [
        ("a.json", "[[1, 2, 3], [4, 6, 5], [0, 0, 1]]"),
        ("a.json", "[[1, 2, 3], [4, 6, 5]]"),
        ("a.csv", "\ufeff1,2,3\r\n4,6,5\r\n\r\n"),
        ("a.csv", "1,4,0\n2,6,0\n3,5,1\n"),  # written for row vectors
    ],
)
def test_forms_of_a_matrix(name: str, text: str) -> None:
    assert tf.read_matrix(text, name) == [[1, 2, 3], [4, 6, 5], [0, 0, 1]]


@pytest.mark.parametrize(
    ("name", "text", "message"),
    [
        ("a.json", "{", "2 or 3 rows of 3 numbers"),
        ("a.json", '{"a": 1}', "2 or 3 rows of 3 numbers"),
        ("a.csv", "x,y,z\n1,2,3\n", "2 or 3 rows of 3 numbers"),
        ("a.csv", "1,2\n3,4\n", "2 or 3 rows of 3 numbers"),
        ("a.csv", "1,2,3\n4,nan,6\n", "2 or 3 rows of 3 numbers"),
        ("a.csv", "", "2 or 3 rows of 3 numbers"),
        ("a.csv", "1,2,3\n4,5,6\n7,8,9\n", "last row"),
        ("a.csv", "1,2,3\n2,4,6\n", "flattens"),
    ],
)
def test_other_files_are_refused(name: str, text: str, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        tf.read_matrix(text, name)


# Fitting ----------------------------------------------------------------------


@pytest.mark.parametrize("seed", range(20))
@pytest.mark.parametrize("model", ["similarity", "affine"])
def test_a_known_transform_is_recovered_within_a_pixel(
    seed: int, model: tf.Model
) -> None:
    rng = np.random.default_rng(seed)
    size = np.array([4000.0, 3000.0])
    scale = rng.uniform(0.2, 2)
    truth = similarity(rng.uniform(0, 360), scale, (500, -200), bool(seed % 2))
    # Landmarks as people place them: apart, and out to the edges.
    cells = np.array([(c, r) for r in range(3) for c in range(4)])[rng.permutation(12)]
    image = (cells[:10] + rng.uniform(0.1, 0.9, (10, 2))) / [4, 3] * size
    noisy = image + rng.normal(0, 0.3, image.shape)
    found = tf.fit(
        tf.FromLandmarks(
            model=model,
            mirrored=bool(seed % 2),
            landmarks=pairs(noisy, tf.apply(truth, image)),
        )
    )
    # A transform without a shift that bends is worst at a corner.
    corners = np.array([[0, 0], [1, 0], [0, 1], [1, 1]]) * size
    off = tf.apply(found.matrix, corners) - tf.apply(truth, corners)
    assert np.linalg.norm(off, axis=1).max() / scale < 1
    assert not found.try_mirrored and not found.exact
    assert 0.1 * scale < found.rms < 0.8 * scale


def test_a_misplaced_landmark_is_found() -> None:
    image = np.array(
        [[0, 0], [100, 0], [100, 100], [0, 100], [50, 40], [20, 70]], float
    )
    sample = tf.apply(similarity(30, 2, (5, 5)), image)
    sample[1] += [40, 0]
    for model in ("similarity", "affine"):
        found = tf.fit(tf.FromLandmarks(model=model, landmarks=pairs(image, sample)))
        assert found.leave_one_out[1] == pytest.approx(40)
        assert found.suspect == 1
        assert found.residuals[1] < 40  # which the fit itself hides
        expected = np.sqrt(np.mean(np.square(found.residuals)))
        assert found.rms == pytest.approx(expected)


def test_landmarks_that_agree_or_are_too_few_raise_no_suspicion() -> None:
    rng = np.random.default_rng(0)
    suspected = 0
    for _ in range(200):
        image = rng.uniform(0, 1000, (8, 2))
        landmarks = pairs(image, image + rng.normal(0, 1, (8, 2)))
        suspected += tf.fit(tf.FromLandmarks(landmarks=landmarks)).suspect is not None
    assert suspected == 0
    # Without one of 4, the other 3 can agree by chance.
    landmarks[0] = tf.Landmark(image=(0, 0), sample=(500, 0))
    assert tf.fit(tf.FromLandmarks(landmarks=landmarks[:5])).suspect == 0
    assert tf.fit(tf.FromLandmarks(landmarks=landmarks[:4])).suspect is None


def test_leaving_one_out_equals_fitting_the_others() -> None:
    rng = np.random.default_rng(1)
    image, sample = rng.uniform(0, 100, (6, 2)), rng.uniform(0, 100, (6, 2))
    for model in ("similarity", "affine"):
        found = tf.fit(tf.FromLandmarks(model=model, landmarks=pairs(image, sample)))
        for i, error in enumerate(found.leave_one_out):
            keep = np.arange(6) != i
            others = pairs(image[keep], sample[keep])
            matrix = tf.fit(tf.FromLandmarks(model=model, landmarks=others)).matrix
            off = tf.apply(matrix, image[i : i + 1]) - sample[i]
            assert error == pytest.approx(np.linalg.norm(off))


def test_a_mirrored_image_is_noticed() -> None:
    image = np.array([[0, 0], [100, 0], [100, 60], [20, 90]], float)
    landmarks = pairs(image, tf.apply(similarity(10, 1, (0, 0), True), image))
    plain = tf.fit(tf.FromLandmarks(landmarks=landmarks))
    assert plain.try_mirrored and plain.rms > 10
    turned = tf.fit(tf.FromLandmarks(landmarks=landmarks, mirrored=True))
    assert not turned.try_mirrored and turned.rms == pytest.approx(0, abs=1e-9)
    # Two landmarks fit either way, so they cannot tell.
    two = tf.fit(tf.FromLandmarks(landmarks=landmarks[:2]))
    assert two.exact and not two.try_mirrored and two.leave_one_out == [None, None]


@pytest.mark.parametrize(
    ("model", "image", "message"),
    [
        ("similarity", [[1, 1]], "at least 2 landmarks; there are 1"),
        ("similarity", [[1, 1], [1, 1]], "all in one place in the image"),
        ("affine", [[0, 0], [1, 1]], "at least 3 landmarks; there are 2"),
        ("affine", [[0, 0], [1, 1], [2, 2]], "one line in the image"),
    ],
)
def test_landmarks_that_fix_nothing_are_refused(
    model: tf.Model, image: list[list[float]], message: str
) -> None:
    sample = np.random.default_rng(0).uniform(0, 9, (len(image), 2))
    landmarks = pairs(np.array(image, float), sample)
    with pytest.raises(ValueError, match=message):
        tf.fit(tf.FromLandmarks(model=model, landmarks=landmarks))


# Images -----------------------------------------------------------------------


@pytest.fixture
def run(fixture_dir: Path, tmp_path: Path) -> AnalysisRun:
    return api.create_run(fixture_dir / "tma.h5ad", "first", workspace=tmp_path / "w")


def picture(height: int, width: int) -> np.ndarray:
    y, x = np.mgrid[:height, :width]
    return np.stack([x % 256, y % 256, (x + y) % 256], axis=2).astype(np.uint8)


@pytest.mark.parametrize(
    "options",
    [
        {},
        {"tile": (256, 256), "compression": "lzw"},
        {"rowsperstrip": 64, "compression": "zlib"},
        {"bigtiff": True, "byteorder": ">"},
    ],
)
def test_an_image_is_copied_as_it_is(
    run: AnalysisRun, tmp_path: Path, options: dict[str, Any]
) -> None:
    pixels = picture(2100, 1301)
    tifffile.imwrite(tmp_path / "he.tif", pixels, photometric="rgb", **options)
    before = (tmp_path / "he.tif").read_bytes()
    seen: list[float] = []
    add_image(run, tmp_path / "he.tif", "he", lambda f, _: seen.append(f))
    image = open_image(run, "he")
    sizes = [(lv.height, lv.width, lv.scale[0]) for lv in image.levels]
    assert sizes == [(2100, 1301, 1), (1050, 651, 2), (525, 326, 4), (263, 163, 8)]
    everything = (slice(None), slice(None))
    assert (image.levels[0].read(*everything) == pixels).all()
    block = pixels[:2, :2].reshape(4, 3).mean(axis=0)
    assert (image.levels[1].read(*everything)[0, 0] == np.rint(block)).all()
    assert seen == sorted(seen) and seen[-1] == pytest.approx(1)
    assert (tmp_path / "he.tif").read_bytes() == before


def test_planes_first_ome_and_more_bits(run: AnalysisRun, tmp_path: Path) -> None:
    pixels = picture(300, 200)
    planes = {"axes": "CYX"}
    tifffile.imwrite(
        tmp_path / "a.ome.tif",
        pixels.transpose(2, 0, 1),
        photometric="minisblack",
        metadata=planes,
    )
    add_image(run, tmp_path / "a.ome.tif", "a")
    whole = open_image(run, "a").levels[0].read(slice(None), slice(None))
    assert (whole == pixels).all()
    deep = (np.arange(300 * 200).reshape(300, 200) % 60000).astype(np.uint16)
    stack = np.stack([deep, deep[::-1]])
    tifffile.imwrite(
        tmp_path / "b.ome.tif", stack, photometric="minisblack", metadata=planes
    )
    add_image(run, tmp_path / "b.ome.tif", "b")
    both = open_image(run, "b").levels[0].read(slice(None), slice(None))
    assert both.dtype == np.uint16 and (both == stack.transpose(1, 2, 0)).all()


@pytest.mark.parametrize(
    ("names", "n", "dtype", "colour"),
    [
        (["DAPI", "Boundary", "RNA", "Protein"], 4, np.uint16, False),
        (["DAPI", "Boundary", "RNA"], 3, np.uint8, False),
        (["405", "488", "561", "640"], 4, np.uint16, False),
        (["488", "561", "640"], 3, np.uint8, False),
        (None, 4, np.uint16, False),
        (None, 4, np.uint8, False),
        (None, 3, np.uint16, False),
        (["Channel 0", "Channel 1", "Channel 2"], 3, np.uint8, True),
        (["Red", "Green", "Blue"], 3, np.uint8, True),
    ],
)
def test_channels_are_not_drawn_as_colours(
    run: AnalysisRun,
    tmp_path: Path,
    names: list[str] | None,
    n: int,
    dtype: Any,
    colour: bool,
) -> None:
    ramp = np.arange(300 * 200).reshape(300, 200) % 200
    planes = np.stack([ramp[:: (-1) ** k] + 10 * k for k in range(n)]).astype(dtype)
    about: dict[str, Any] = {"axes": "CYX"}
    if names is not None:
        about["Channel"] = {"Name": names}
    file = tmp_path / "c.ome.tif"
    tifffile.imwrite(file, planes, photometric="minisblack", metadata=about)
    add_image(run, file, "c")
    image = open_image(run, "c")
    kept = image.levels[0].read(slice(None), slice(None))
    assert (kept == planes.transpose(1, 2, 0)).all()
    assert image.kind == ("colour" if colour else "channels")
    drawn = rgb8_tile(image, 0, 0, 0)
    if colour:
        assert (drawn == kept[:256]).all()
    else:
        assert (drawn[..., 0] == drawn[..., 1]).all()
        assert (drawn[..., 0] == drawn[..., 2]).all()
        expected = names or [f"Channel {k + 1}" for k in range(n)]
        assert [channel.name for channel in image.channels] == expected


@pytest.mark.parametrize("dtype", [np.uint8, np.uint16, np.float32])
@pytest.mark.parametrize("n", [1, 3, 4, 6])
def test_an_added_image_keeps_every_channel(
    run: AnalysisRun, tmp_path: Path, n: int, dtype: Any
) -> None:
    rng = np.random.default_rng(3)
    planes = rng.random((n, 1100, 1030)) * 200
    planes[0] /= 50  # faint beside the others
    planes = planes.astype(dtype)
    about = {"axes": "CYX", "Channel": {"Name": [f"stain {k}" for k in range(n)]}}
    file = tmp_path / "c.ome.tif"
    tifffile.imwrite(file, planes, photometric="minisblack", metadata=about)
    info = add_image(run, file, "c")
    image = open_image(run, "c")
    levels = [lv.read(slice(None), slice(None)) for lv in image.levels]
    steps = [scale for scale, _ in image.scaling or [(0.0, 0.0)] * n]
    values = to_source(levels[0], image.scaling)
    off = np.abs(values - planes.transpose(1, 2, 0)).max(axis=(0, 1))
    assert (off <= np.multiply(steps, 0.501)).all()
    assert (levels[1] == halve(levels[0])).all()
    assert run_images(run) == [info]
    assert len(info.channels) == n
    coarsest = to_source(levels[-1], image.scaling)
    for k, channel in enumerate(info.channels):
        found = coarsest[..., k]
        assert channel.histogram == np.histogram(found, 256)[0].tolist()
        signal = found[found > found.min()]
        assert channel.auto == pytest.approx(np.percentile(signal, [0.5, 99.5]))


def test_an_image_in_one_file_per_channel(run: AnalysisRun, tmp_path: Path) -> None:
    """As Xenium writes its stains: each file describes all of them."""
    planes = (np.arange(4 * 90 * 80) % 5000).reshape(4, 90, 80).astype(np.uint16)
    files = write_set(tmp_path, planes, axis="C")
    add_image(run, files[2], "stains")
    image = open_image(run, "stains")
    assert [channel.name for channel in image.channels] == ["s0", "s1", "s2", "s3"]
    kept = image.levels[0].read(slice(None), slice(None))
    assert (kept == planes.transpose(1, 2, 0)).all()
    files[0].unlink()
    with pytest.raises(ValueError, match="in one folder"):
        add_image(run, files[2], "partial")


def write_set(
    folder: Path, planes: np.ndarray, axis: str = "", named: bool = True, **options: Any
) -> list[Path]:
    """Write one plane per file, each describing them all.

    They are the channels ("C") or depths ("Z") of one image, or an image each.
    """
    n, height, width = planes.shape
    files = [folder / f"part_{k}.ome.tif" for k in range(n)]
    data = [
        f'<TiffData First{axis or "C"}="{k if axis else 0}" PlaneCount="1">'
        f'<UUID FileName="{file.name}">urn:uuid:{k}</UUID></TiffData>'
        for k, file in enumerate(files)
    ]
    channels = [f'<Channel ID="Channel:{k}" Name="s{k}"/>' for k in range(n)]
    sizes = {"Z": 1, "C": 1, "T": 1} | ({axis: n} if axis else {})
    parts = (
        ["".join(channels[: sizes["C"]] + data)]
        if axis
        else [c + d for c, d in zip(channels, data, strict=True)]
    )
    images = "".join(
        f'<Image ID="Image:{i}"{f""" Name="image {i}" """ if named else ""}>'
        f'<Pixels ID="Pixels:{i}" DimensionOrder="XYZCT" Type="{planes.dtype}" '
        f'SizeX="{width}" SizeY="{height}" SizeZ="{sizes["Z"]}" SizeC="{sizes["C"]}" '
        f'SizeT="1">{part}</Pixels></Image>'
        for i, part in enumerate(parts)
    )
    for k, file in enumerate(files):
        text = (
            '<OME xmlns="http://www.openmicroscopy.org/Schemas/OME/2016-06" '
            f'UUID="urn:uuid:{k}">{images}</OME>'
        )
        # A different length before the pixels of each file.
        more = {"software": "x" * (1 + 200 * k), "metadata": None, "ome": False}
        tifffile.imwrite(file, planes[k], description=text, **more, **options)
    return files


@pytest.mark.parametrize("compression", [None, "zlib"])
@pytest.mark.parametrize("named", [True, False])
def test_the_image_in_the_chosen_file_is_taken(
    run: AnalysisRun, tmp_path: Path, compression: str | None, named: bool
) -> None:
    planes = np.random.default_rng(0).integers(0, 5000, (2, 90, 80), np.uint16)
    files = write_set(tmp_path, planes, named=named, compression=compression)

    def check(file: int, channel: str) -> None:
        name = f"a{len(run_images(run))}"
        add_image(run, files[file], name)
        image = open_image(run, name)
        assert [c.name for c in image.channels] == [channel]
        kept = image.levels[0].read(slice(None), slice(None))
        assert (kept[:, :, 0] == planes[file]).all()

    check(0, "s0")
    check(1, "s1")
    files[0].unlink()
    # Without names, which of the images it is cannot be known any more.
    check(1, "s1" if named else "Channel 1")


def test_only_the_files_that_are_read_must_be_there(
    run: AnalysisRun, tmp_path: Path
) -> None:
    planes = np.arange(3 * 90 * 80).reshape(3, 90, 80).astype(np.uint16)
    files = write_set(tmp_path, planes, axis="Z")
    files[2].unlink()
    add_image(run, files[0], "first")
    kept = open_image(run, "first").levels[0].read(slice(None), slice(None))
    assert (kept[:, :, 0] == planes[0]).all()
    files[0].unlink()
    with pytest.raises(ValueError, match="in one folder"):
        add_image(run, files[1], "second")


def test_an_image_with_missing_planes_is_refused(
    run: AnalysisRun, tmp_path: Path
) -> None:
    channels = "".join(f'<Channel ID="Channel:{k}"/>' for k in range(4))
    text = (
        '<OME xmlns="http://www.openmicroscopy.org/Schemas/OME/2016-06">'
        '<Image ID="Image:0"><Pixels ID="Pixels:0" DimensionOrder="XYZCT" '
        'Type="uint16" SizeX="80" SizeY="90" SizeZ="1" SizeC="4" SizeT="1">'
        f"{channels}<TiffData/></Pixels></Image></OME>"
    )
    file = tmp_path / "a.ome.tif"
    with tifffile.TiffWriter(file, ome=False) as tiff:
        for k in range(3):
            tiff.write(
                np.zeros((90, 80), np.uint16),
                description=text if k == 0 else None,
                metadata=None,
                contiguous=False,
            )
    with pytest.raises(ValueError, match="more channels than it holds"):
        add_image(run, file, "a")


@pytest.mark.parametrize("compression", [None, "zlib"])
def test_a_file_that_is_cut_short_is_refused(
    run: AnalysisRun, tmp_path: Path, compression: str | None
) -> None:
    planes = np.random.default_rng(0).integers(0, 5000, (3, 90, 80), np.uint16)
    files = write_set(tmp_path, planes, axis="C", compression=compression)
    add_image(run, files[0], "whole")
    files[1].write_bytes(files[1].read_bytes()[:-1000])
    with pytest.raises(ValueError, match=f"{files[1].name}: is cut short"):
        add_image(run, files[0], "cut")


@pytest.mark.parametrize("kind", ["imagej", "ome", "tiled", "bigtiff"])
def test_no_channel_is_lost_wherever_a_file_is_cut(
    run: AnalysisRun, tmp_path: Path, kind: str
) -> None:
    """The later pages may be described after the pixels, and be cut off."""
    planes = np.random.default_rng(0).integers(1, 5000, (3, 90, 80), np.uint16)
    options: dict[str, Any] = {
        "imagej": {"imagej": True},
        "ome": {"ome": True},
        "tiled": {"ome": True, "tile": (32, 32)},
        "bigtiff": {"ome": True, "bigtiff": True},
    }[kind]
    file = tmp_path / "a.tif"
    axes = {"axes": "CYX"}
    tifffile.imwrite(file, planes, photometric="minisblack", metadata=axes, **options)
    add_image(run, file, "whole")
    whole = file.read_bytes()
    for left in (0.99, 0.95, 0.7, 0.4, 0.1):
        file.write_bytes(whole[: int(left * len(whole))])
        with pytest.raises(ValueError, match=r"cut short|does not say|not a TIFF"):
            add_image(run, file, "cut")
    assert [image.name for image in run_images(run)] == ["whole"]


def test_images_that_would_lose_channels_are_refused(
    run: AnalysisRun, tmp_path: Path
) -> None:
    grey = np.zeros((4, 60, 50), np.uint16)
    colour = np.zeros((2, 60, 50, 3), np.uint8)
    file = tmp_path / "a.tif"

    def refused(message: str) -> None:
        with pytest.raises(ValueError, match=message):
            add_image(run, file, "a")
        assert run_images(run) == []

    tifffile.imwrite(file, grey, photometric="minisblack")
    refused("has 4 pages, and does not say")
    for pages, photometric in ((grey, "minisblack"), (colour, "rgb")):
        with tifffile.TiffWriter(file) as tiff:  # as other programs write pages
            for page in pages:
                tiff.write(
                    page, photometric=photometric, metadata=None, contiguous=False
                )
        refused(f"has {len(pages)} pages, and does not say")
    axes = {"axes": "CYXS"}
    tifffile.imwrite(file, colour, photometric="rgb", metadata=axes, ome=True)
    refused("has 2 channels that are colour images")
    text = (
        '<OME xmlns="http://www.openmicroscopy.org/Schemas/OME/2016-06">'
        '<BinaryOnly MetadataFile="set.companion.ome" UUID="urn:uuid:1"/></OME>'
    )
    tifffile.imwrite(file, grey[0], description=text, metadata=None)
    refused("described in set.companion.ome")


@pytest.mark.parametrize("axes", ["ZYX", "TYX", "ZCYX"])
@pytest.mark.parametrize("ome", [True, False])
def test_the_first_depth_or_time_is_taken(
    run: AnalysisRun, tmp_path: Path, axes: str, ome: bool
) -> None:
    planes = np.arange(3 * 2 * 60 * 50).reshape(3, 2, 60, 50).astype(np.uint16)
    planes = planes if "C" in axes else planes[:, 0]
    file = tmp_path / "a.tif"
    options: dict[str, Any] = {"ome": True} if ome else {"imagej": True}
    tifffile.imwrite(
        file, planes, photometric="minisblack", metadata={"axes": axes}, **options
    )
    add_image(run, file, "a")
    kept = open_image(run, "a").levels[0].read(slice(None), slice(None))
    first = planes[0] if "C" in axes else planes[:1]
    assert (kept == first.transpose(1, 2, 0)).all()


def test_an_image_added_by_version_020_still_opens(
    run: AnalysisRun, tmp_path: Path
) -> None:
    tifffile.imwrite(tmp_path / "he.tif", picture(300, 200), photometric="rgb")
    add_image(run, tmp_path / "he.tif", "he")
    file = run.path / "images" / "he" / "image.json"
    about = json.loads(file.read_text("utf-8"))
    for key in ("kind", "channels", "scaling"):
        del about[key]
    file.write_text(json.dumps(about | {"cutoffs": [3.0, 900.0]}), "utf-8")
    [info] = run_images(run)
    assert info.kind == "colour" and info.cutoffs == [3.0, 900.0]
    assert [channel.name for channel in info.channels] == ["Red", "Green", "Blue"]
    assert (rgb8_tile(open_image(run, "he"), 0, 0, 0) == picture(256, 200)).all()


def test_a_jpeg_slide_keeps_its_colours_and_loses_its_transparency(
    run: AnalysisRun, tmp_path: Path
) -> None:
    y, x = np.mgrid[:600, :500]
    smooth = np.stack([x // 2, y // 3, 200 - y // 5], axis=2).astype(np.uint8)
    options: dict[str, Any] = {"tile": (256, 256), "compression": "jpeg"}
    tifffile.imwrite(tmp_path / "j.tif", smooth, photometric="rgb", **options)
    add_image(run, tmp_path / "j.tif", "j")
    found = open_image(run, "j").levels[0].read(slice(None), slice(None))
    assert (found == tifffile.imread(tmp_path / "j.tif")).all()
    assert np.median(np.abs(found.astype(int) - smooth)) <= 2
    clear = np.dstack([smooth, np.full((600, 500), 255, np.uint8)])
    tifffile.imwrite(
        tmp_path / "a.tif", clear, photometric="rgb", extrasamples=["unassalpha"]
    )
    add_image(run, tmp_path / "a.tif", "a")
    found = open_image(run, "a").levels[0].read(slice(None), slice(None))
    assert (found == smooth).all()


def test_images_that_cannot_be_added(run: AnalysisRun, tmp_path: Path) -> None:
    (tmp_path / "bad.tif").write_text("hello, not an image")
    with pytest.raises(ValueError, match="not a TIFF"):
        api.add_image(run, tmp_path / "bad.tif", "bad")
    with pytest.raises(FileNotFoundError):
        api.add_image(run, tmp_path / "none.tif", "none")
    tifffile.imwrite(tmp_path / "he.tif", picture(9, 9), photometric="rgb")
    with pytest.raises(ValueError, match="call their own"):
        api.add_image(run, tmp_path / "he.tif", "hires")
    api.add_image(run, tmp_path / "he.tif", "he")
    with pytest.raises(FileExistsError):
        api.add_image(run, tmp_path / "he.tif", "he")

    def stop(fraction: float, message: str) -> None:
        raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        api.add_image(run, tmp_path / "he.tif", "again", progress=stop)
    assert [p.name for p in (run.path / "images").iterdir()] == ["he"]


# Regions drawn on an image ----------------------------------------------------


def on_image(fixture_dir: Path, matrix: np.ndarray) -> str:
    """The core outlines as they would be drawn on an image placed by a matrix."""
    found = json.loads((fixture_dir / "tma_cores.geojson").read_text())
    back = tf.invert(matrix)
    for feature in found["features"]:
        rings = feature["geometry"]["coordinates"]
        rings[:] = [tf.apply(back, np.array(ring)).tolist() for ring in rings]
    return json.dumps(found)


def test_regions_drawn_on_an_aligned_image(
    run: AnalysisRun, fixture_dir: Path, tmp_path: Path
) -> None:
    truth = similarity(37, 0.4, (-300, 200), mirrored=True)
    (tmp_path / "cores.geojson").write_text(on_image(fixture_dir, truth))
    name = api.add_regions(run, tmp_path / "cores.geojson")
    file = api.RegionFile(file=name, coordinate_system="image:he")
    params = api.RegionsParams(files=[file])
    with pytest.raises(ValueError, match="no transform from 'image:he'"):
        api.regions(run, params)

    image = np.array([[0, 0], [9000, 0], [9000, 7000], [500, 6000]], float)
    landmarks = pairs(image, tf.apply(truth, image))
    origin = api.FromLandmarks(landmarks=landmarks, mirrored=True)
    api.place_image(run, "he", "s1", origin)
    record = api.regions(run, params)
    column = run.column("regions", "region_id")
    assert column.codes is not None
    source = ad.read_h5ad(fixture_dir / "tma.h5ad").uns["fixture"]["core_id"]
    assert (np.array(column.categories)[column.codes] == source).all()
    assert record.flags == [] and list(record.inputs) == ["transform:he"]
    [used] = run.data("regions", "transforms")
    np.testing.assert_allclose(used["matrix"], truth, atol=1e-6)
    assert used["landmarks"] == 4 and used["mirrored"]

    # The same again changes nothing; another transform makes the step stale.
    api.place_image(run, "he", "s1", origin)
    assert run.status("regions") == "done"
    fewest = api.FromLandmarks(landmarks=landmarks[:2], mirrored=True)
    api.place_image(run, "he", "s1", fewest)
    assert run.status("regions") == "stale"
    assert run.changed_inputs("regions") == ["transform:he"]
    flags = api.regions(run, params).flags
    assert [flag.code for flag in flags] == ["alignment_unmeasured"]


def test_images_and_transforms_over_the_api(fixture_dir: Path, tmp_path: Path) -> None:
    path = fixture_dir / "tma.h5ad"
    api.create_run(path, "first", workspace=tmp_path)
    tifffile.imwrite(tmp_path / "he.tif", picture(600, 700), photometric="rgb")
    app = create_app(open_dataset(path), token="t", workspace=tmp_path)
    with TestClient(app, headers={"Authorization": "Bearer t"}) as client:
        url = "/api/runs/first"
        relative = client.post(f"{url}/images", json={"path": "he.tif", "name": "he"})
        assert relative.status_code == 422
        job = client.post(
            f"{url}/images", json={"path": str(tmp_path / "he.tif"), "name": "he"}
        ).json()
        end = time.monotonic() + 20
        while job["state"] in ("queued", "running"):
            assert time.monotonic() < end
            time.sleep(0.02)
            job = client.get(f"/api/jobs/{job['id']}").json()
        assert job["state"] == "done", job
        [image] = client.get(f"{url}/images").json()
        assert image["levels"] == [[600, 700], [300, 350]] and image["tile_size"] == 256
        tile = client.get(f"{url}/images/he/tiles/0/2/2")
        assert tile.headers["content-type"] == "image/jpeg"
        assert client.get(f"{url}/images/he/tiles/0/9/9").status_code == 404
        green = client.get(f"{url}/images/he/raw/0/2/2", params={"channel": 1})
        assert green.headers["x-dtype"] == "uint8"
        assert green.headers["x-shape"] == "88,188"
        assert green.content == picture(600, 700)[512:, 512:, 1].tobytes()
        assert client.get(f"{url}/images/none/tiles/0/0/0").status_code == 404

        body = {"name": "he.csv", "text": XENIUM}
        origin = client.post("/api/transforms/matrix", json=body).json()
        saved = client.put(
            f"{url}/transforms/he", json={"sample": "s1", "origin": origin}
        )
        assert saved.status_code == 200, saved.text
        assert client.get(f"{url}/transforms").json() == [saved.json()]
        assert saved.json()["matrix"] == origin["matrix"]
        other = client.put(
            f"{url}/transforms/he", json={"sample": "s9", "origin": origin}
        )
        assert other.status_code == 404

        landmarks = [
            {"image": [0, 0], "sample": [5, 5]},
            {"image": [1, 0], "sample": [7, 5]},
        ]
        fitted = client.post("/api/transforms/fit", json={"landmarks": landmarks})
        assert fitted.json()["matrix"] == [[2, 0, 5], [0, 2, 5], [0, 0, 1]]
        few = client.post("/api/transforms/fit", json={"landmarks": landmarks[:1]})
        assert few.status_code == 422

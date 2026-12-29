"""Stain separation, against scikit-image and known amounts."""

from dataclasses import replace

import numpy as np
import pytest
from skimage.color import separate_stains

from tessellum.data.images import (
    SampleImage,
    describe_channels,
    pyramid,
    region_reader,
)
from tessellum.data.stains import (
    MAX_BOX,
    VECTORS,
    background_of,
    box_pixels,
    separate,
    stain_matrix,
    vector_of,
)

HEMATOXYLIN, EOSIN, DAB = VECTORS.values()
SETS = {
    "h&e": (HEMATOXYLIN, EOSIN),
    "h-dab": (HEMATOXYLIN, DAB),
    "three": (HEMATOXYLIN, EOSIN, DAB),
}
each_set = pytest.mark.parametrize("vectors", SETS.values(), ids=SETS)


@each_set
def test_equals_scikit_image(vectors) -> None:
    pixels = np.random.default_rng(0).integers(1, 256, (50, 60, 3))
    amounts = separate(pixels, vectors)
    # Its unit is another base of the logarithm, and it has no negative amounts.
    expected = separate_stains(pixels / 255, np.linalg.inv(stain_matrix(vectors)))
    factor = np.log(10) / -np.log(1e-6)
    np.testing.assert_allclose(np.maximum(amounts, 0) * factor, expected, atol=1e-9)
    assert (amounts < 0).any()


@each_set
def test_known_amounts_come_back_from_8_bits(vectors) -> None:
    grid = np.linspace(0, 0.8, 41)
    known = np.stack(np.meshgrid(grid, grid, [0.0]), axis=-1).reshape(-1, 3)
    pixels = np.rint(255 * 10 ** -(known @ stain_matrix(vectors)))
    np.testing.assert_allclose(separate(pixels, vectors), known, atol=0.03)


@each_set
def test_black_and_background_are_finite(vectors) -> None:
    background = (240.0, 235.0, 245.0)
    amounts = separate(np.array([(0, 0, 0), background]), vectors, background)
    assert np.isfinite(amounts).all()
    np.testing.assert_allclose(amounts[1], 0, atol=1e-12)


def test_the_residual_is_at_right_angles_to_both_stains() -> None:
    matrix = stain_matrix((HEMATOXYLIN, EOSIN))
    np.testing.assert_allclose(np.linalg.norm(matrix, axis=1), 1)
    np.testing.assert_allclose(matrix[:2] @ matrix[2], 0, atol=1e-12)


# A slide of another scanner: other stains, and a background that is not white.
SCANNER = ((0.55, 0.75, 0.35), (0.2, 0.9, 0.4))
PAPER = (241.0, 236.0, 228.0)


@pytest.fixture(scope="module")
def slide() -> SampleImage:
    """Clean areas of the first stain at rows 100 to 300, and of the second below."""
    amounts = np.zeros((1200, 1300, 3))
    amounts[100:300, 100:400, 0] = 0.6
    amounts[500:700, 100:400, 1] = 0.5
    amounts += np.random.default_rng(0).normal(0, 0.02, amounts.shape)
    light = np.array(PAPER) * 10 ** -(amounts @ stain_matrix(SCANNER))
    pixels = np.clip(np.rint(light), 0, 255).astype(np.uint8)
    levels = pyramid(1200, 1300, region_reader(pixels))
    channels = describe_channels(pixels, ["r", "g", "b"], None)
    return SampleImage(levels, np.eye(3), "slide", channels, "colour")


def box(left: float, top: float, right: float, bottom: float) -> list[list[float]]:
    return [[left, top], [right, top], [right, bottom], [left, bottom]]


def turned(centre: tuple[float, float], half: float, angle: float) -> np.ndarray:
    turn = np.array([[np.cos(angle), -np.sin(angle)], [np.sin(angle), np.cos(angle)]])
    return np.array(box(-half, -half, half, half)) @ turn.T + centre


def test_boxes_recover_the_background_and_both_stains(slide: SampleImage) -> None:
    background = background_of(box_pixels(slide, box(600, 100, 900, 400)))
    np.testing.assert_allclose(background, PAPER, atol=1)
    for true, corners in zip(
        SCANNER, (box(120, 120, 380, 280), turned((250, 600), 60, 0.4)), strict=True
    ):
        vector = np.array(vector_of(box_pixels(slide, corners), background))
        assert np.linalg.norm(vector) == pytest.approx(1, abs=1e-3)
        cosine = vector @ true / np.linalg.norm(true)
        assert np.degrees(np.arccos(min(cosine, 1))) < 2


def test_a_turned_box_takes_only_the_pixels_inside_it(slide: SampleImage) -> None:
    pixels = box_pixels(slide, turned((250, 200), 50, np.pi / 4))
    assert len(pixels) == pytest.approx(100 * 100, rel=0.02)
    # A box over the edge of the image keeps the part that is on it.
    assert len(box_pixels(slide, box(-10, -10, 5, 4))) == 5 * 4


def test_boxes_that_show_no_stain_are_refused(slide: SampleImage) -> None:
    with pytest.raises(ValueError, match=r"almost no colour.*0\.15"):
        vector_of(box_pixels(slide, box(600, 100, 900, 400)), PAPER)
    with pytest.raises(ValueError, match=r"1,001 by 20 pixels.*smaller"):
        box_pixels(slide, box(0, 0, MAX_BOX + 1, 20))
    with pytest.raises(ValueError, match="no pixel"):
        box_pixels(slide, box(5000, 0, 5010, 10))
    with pytest.raises(ValueError, match="colour images only"):
        box_pixels(replace(slide, kind="channels"), box(0, 0, 10, 10))

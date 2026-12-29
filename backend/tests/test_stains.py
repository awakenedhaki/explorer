"""Stain separation, against scikit-image and known amounts."""

import numpy as np
import pytest
from skimage.color import separate_stains

from tessellum.data.stains import VECTORS, separate, stain_matrix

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

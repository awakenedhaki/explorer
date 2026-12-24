"""What a sample's positions are, how big to draw them, and in what units."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

import numpy as np
from scipy.spatial import cKDTree

SpatialKind = Literal["spots", "bins", "cells"]

VISIUM_SPOT_UM = 55.0
"""Diameter of a Visium spot, in micrometres."""

NEIGHBOUR_SAMPLE = 10_000
NEIGHBOUR_SEED = 0


@dataclass(frozen=True)
class SpatialInfo:
    """How to draw one sample.

    Attributes:
        kind: ``spots`` (Visium), ``bins`` (Visium HD) or ``cells``.
        bounds: ``(x_min, y_min, x_max, y_max)`` of the positions.
        microns_per_unit: Micrometres per coordinate unit; None when unknown.
        radius: Suggested point radius, in coordinate units.
    """

    kind: SpatialKind
    bounds: tuple[float, float, float, float]
    microns_per_unit: float | None
    radius: float


def neighbour_distance(coords: np.ndarray) -> float:
    """Median distance from a point to its nearest neighbour.

    Uses up to ``NEIGHBOUR_SAMPLE`` points, chosen with a fixed seed, as
    queries against all points.

    Args:
        coords: Positions, shape ``(n, 2)``.

    Returns:
        The median distance; 1.0 when there are fewer than 2 distinct points.
    """
    if len(coords) < 2:
        return 1.0
    tree = cKDTree(coords)
    queries = coords
    if len(coords) > NEIGHBOUR_SAMPLE:
        rng = np.random.default_rng(NEIGHBOUR_SEED)
        queries = coords[rng.choice(len(coords), NEIGHBOUR_SAMPLE, replace=False)]
    distances, _ = tree.query(queries, k=2)
    nearest = distances[:, 1]
    nearest = nearest[nearest > 0]
    return float(np.median(nearest)) if len(nearest) else 1.0


def spatial_info(coords: np.ndarray, scalefactors: dict[str, float]) -> SpatialInfo:
    """Describe one sample from its positions and 10x scale factors.

    - ``bin_size_um`` marks Visium HD bins. Their radius is half the bin
      pitch, measured as the nearest-neighbour distance.
    - Otherwise ``spot_diameter_fullres`` marks Visium spots, whose radius is
      half that diameter.
    - Anything else is cells, with radius half the median nearest-neighbour
      distance.

    Micrometres per unit come from ``microns_per_pixel`` when present; for
    spots, from the 55 µm spot diameter; for bins, from ``bin_size_um`` over
    the pitch. Otherwise the units are unknown.

    Args:
        coords: Positions, shape ``(n, 2)``, in the sample's coordinates.
        scalefactors: The sample's scale factors; may be empty.

    Returns:
        The sample's description.
    """
    if len(coords):
        low, high = coords.min(axis=0), coords.max(axis=0)
        bounds = (float(low[0]), float(low[1]), float(high[0]), float(high[1]))
    else:
        bounds = (0.0, 0.0, 1.0, 1.0)
    microns = scalefactors.get("microns_per_pixel")
    diameter = scalefactors.get("spot_diameter_fullres")
    kind: SpatialKind
    if "bin_size_um" in scalefactors:
        kind = "bins"
        pitch = neighbour_distance(coords)
        radius = pitch / 2
        if microns is None:
            microns = scalefactors["bin_size_um"] / pitch
    elif diameter is not None and diameter > 0:
        kind = "spots"
        radius = diameter / 2
        if microns is None:
            microns = VISIUM_SPOT_UM / diameter
    else:
        kind = "cells"
        radius = neighbour_distance(coords) / 2
    return SpatialInfo(kind, bounds, microns, radius)

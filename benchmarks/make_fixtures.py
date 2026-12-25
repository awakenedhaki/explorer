"""Generate the synthetic fixtures every test and benchmark relies on.

All fixtures come from one expression model, so they share the same
structure:

- Counts are negative binomial, with 8 clusters that each have their own
  marker genes, stored as row-compressed sparse ``float32``.
- 6 samples in 2 conditions (``s1``-``s3`` control, ``s4``-``s6`` treated).
  In cluster ``c2`` of treated samples, a fixed set of genes is planted up
  and another down; ``uns["fixture"]`` lists them.
- 13 mitochondrial and 20 ribosomal genes, and 3% low-quality cells (low
  counts, high mitochondrial fraction), for quality-control steps.
- ``X_umap`` places each cluster as a disc of radius 3 around its own centre,
  10 units from its neighbours, so a lasso around one disc holds exactly one
  cluster. ``X_pca`` has 20 components.
- A layer ``normalised`` of non-integer values (counts divided by each cell's
  size factor), for the refusal test on non-count input.

Fixtures written to ``benchmarks/fixtures/``:

=====================  ====================================================
``small.h5ad``         10,000 cells x 2,000 genes, with spatial centroids
``spots.h5ad``         Visium-like spots on a hexagonal grid, 2 samples, with
                       tissue images that carry a bright dot at every spot
``bins.h5ad``          Visium HD-like 16 um bins, 2 samples
``cells.h5ad``         imaging-like cell centroids, 2 samples
``l_shape.h5ad``       an asymmetric L of spots, for orientation tests
``tma.h5ad``           a tissue microarray: 12 circular cores of cells, plus
``tma_cores.geojson``  the core outlines and
``tma_core_map.csv``   a table of patient, tissue and condition per core
=====================  ====================================================

These are committed, with their content checksums in ``CHECKSUMS.json``.
The ``medium`` (100,000 cells), ``half`` (500,000), ``large`` (1 million) and
``xlarge`` (5 million) sizes of ``small.h5ad`` (the last three about 8 GB,
16 GB and 80 GB on disk) are generated on demand and never
committed.

Reproducibility: every random draw comes from ``numpy.random.default_rng``
seeded per purpose and per block of 1,000 cells, so content does not depend
on the number of worker processes. Stored floating-point values are built
from uniform draws with exact arithmetic only (no ``exp``, ``log`` or
trigonometry), so they do not change between operating systems. Checksums
cover the content of a file, not its bytes, so compression and HDF5 layout do
not affect them.

Usage::

    uv run python benchmarks/make_fixtures.py            # committed fixtures
    uv run python benchmarks/make_fixtures.py --check    # verify checksums
    uv run python benchmarks/make_fixtures.py --size large --workers 4
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import multiprocessing
import os
import sys
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import anndata as ad
import h5py
import numpy as np
import pandas as pd
import scipy.sparse as sp

GENERATOR_VERSION = 1
FIXTURE_DIR = Path(__file__).resolve().parent / "fixtures"
CHECKSUM_FILE = FIXTURE_DIR / "CHECKSUMS.json"

SIZES: dict[str, tuple[int, int]] = {
    "small": (10_000, 2_000),
    "medium": (100_000, 20_000),
    "half": (500_000, 20_000),
    "large": (1_000_000, 20_000),
    "xlarge": (5_000_000, 20_000),
}
SPATIAL_KINDS = ("spots", "bins", "cells")

BLOCK = 1_000  # cells per random stream; fixed so content is independent of workers
N_CLUSTERS = 8
CLUSTER_WEIGHTS = np.array([0.20, 0.15, 0.15, 0.12, 0.12, 0.10, 0.08, 0.08])
N_SAMPLES = 6  # s1-s3 control, s4-s6 treated
DISPERSION = 3.0  # negative binomial size parameter
MARKERS_PER_CLUSTER = 25
MARKER_LOG_FOLD = 2.5
DE_CLUSTER = 2
DE_GENES_EACH_WAY = 30
DE_FOLD = 3.0  # stored; its log is used only inside the model
DE_LOG_FOLD = math.log(DE_FOLD)
LOW_QUALITY_FRACTION = 0.03
UMAP_CENTRES = np.array(
    [[-10, -10], [0, -10], [10, -10], [-10, 0], [10, 0], [-10, 10], [0, 10], [10, 10]],
    dtype=np.float64,
)
UMAP_RADIUS = 3.0
N_PCS = 20
MITO_GENES = [
    "MT-ND1",
    "MT-ND2",
    "MT-CO1",
    "MT-CO2",
    "MT-ATP8",
    "MT-ATP6",
    "MT-CO3",
    "MT-ND3",
    "MT-ND4L",
    "MT-ND4",
    "MT-ND5",
    "MT-ND6",
    "MT-CYB",
]
RIBO_GENES = [f"RPL{i}" for i in range(3, 13)] + [f"RPS{i}" for i in range(2, 12)]

# Purposes for seeding independent random streams.
_GENES, _CELLS, _LAYOUT, _COUNTS = 0, 1, 2, 3


@dataclass(frozen=True)
class GeneModel:
    """Per-gene parameters of the expression model.

    Attributes:
        names: Gene symbols.
        ids: Stable gene identifiers.
        log_mean: Natural-log mean expression per cluster, shape
            ``(N_CLUSTERS, n_vars)``.
        sample_effect: Log-scale offset per sample, shape
            ``(n_samples, n_vars)``.
        mito: Indices of mitochondrial genes.
        de_up: Indices of genes planted up in treated cells of ``DE_CLUSTER``.
        de_down: Indices of genes planted down there.
        markers: Marker gene indices per cluster, shape
            ``(N_CLUSTERS, n_markers)``.
    """

    names: np.ndarray
    ids: np.ndarray
    log_mean: np.ndarray
    sample_effect: np.ndarray
    mito: np.ndarray
    de_up: np.ndarray
    de_down: np.ndarray
    markers: np.ndarray


@dataclass(frozen=True)
class Cells:
    """Per-cell parameters of the expression model.

    Attributes:
        cluster: Cluster index per cell.
        sample: Sample index per cell.
        treated: Whether the cell's sample is treated.
        size_factor: Library-size multiplier per cell.
        low_quality: Whether the cell is planted as low quality.
    """

    cluster: np.ndarray
    sample: np.ndarray
    treated: np.ndarray
    size_factor: np.ndarray
    low_quality: np.ndarray

    def __len__(self) -> int:
        """Return the number of cells."""
        return len(self.cluster)


def _rng(seed: int, *stream: int) -> np.random.Generator:
    return np.random.default_rng([seed, *stream])


def make_gene_model(n_vars: int, n_samples: int, seed: int) -> GeneModel:
    """Draw the per-gene parameters.

    Mitochondrial and ribosomal genes are included when there are at least
    200 genes. Marker and planted genes are scaled down for small gene counts.

    Args:
        n_vars: Number of genes.
        n_samples: Number of samples.
        seed: Random seed.

    Returns:
        The gene model.
    """
    rng = _rng(seed, _GENES)
    special = MITO_GENES + RIBO_GENES if n_vars >= 200 else []
    n_plain = n_vars - len(special)
    width = len(str(n_plain))
    names = np.array([f"GENE{i:0{width}d}" for i in range(n_plain)] + special)
    ids = np.array([f"ENSFIX{i:011d}" for i in range(n_vars)])

    log_mean = np.tile(rng.normal(-4.0, 2.4, n_vars), (N_CLUSTERS, 1))
    mito = np.arange(n_plain, n_plain + len(MITO_GENES)) if special else np.array([])
    ribo = np.arange(n_plain + len(MITO_GENES), n_vars) if special else np.array([])
    log_mean[:, mito.astype(int)] = rng.normal(0.8, 0.4, len(mito))
    log_mean[:, ribo.astype(int)] = rng.normal(1.2, 0.4, len(ribo))

    n_markers = min(MARKERS_PER_CLUSTER, n_plain // (2 * N_CLUSTERS))
    n_de = min(DE_GENES_EACH_WAY, n_plain // 8)
    order = rng.permutation(n_plain)
    markers = order[: N_CLUSTERS * n_markers].reshape(N_CLUSTERS, n_markers)
    for cluster in range(N_CLUSTERS):
        log_mean[cluster, markers[cluster]] += MARKER_LOG_FOLD
    start = N_CLUSTERS * n_markers
    de_up = np.sort(order[start : start + n_de])
    de_down = np.sort(order[start + n_de : start + 2 * n_de])

    sample_effect = rng.normal(0.0, 0.15, (n_samples, n_vars))
    return GeneModel(
        names=names,
        ids=ids,
        log_mean=log_mean,
        sample_effect=sample_effect,
        mito=mito.astype(np.int64),
        de_up=de_up,
        de_down=de_down,
        markers=np.sort(markers, axis=1),
    )


def make_cells(
    n_obs: int,
    seed: int,
    *,
    n_samples: int = N_SAMPLES,
    cluster: np.ndarray | None = None,
    sample: np.ndarray | None = None,
) -> Cells:
    """Draw the per-cell parameters.

    Args:
        n_obs: Number of cells.
        seed: Random seed.
        n_samples: Number of samples; the first half are control.
        cluster: Cluster per cell, when the layout decides it.
        sample: Sample per cell, when the layout decides it.

    Returns:
        The cell parameters.
    """
    rng = _rng(seed, _CELLS)
    if cluster is None:
        cluster = rng.choice(N_CLUSTERS, size=n_obs, p=CLUSTER_WEIGHTS)
    if sample is None:
        sample = rng.integers(0, n_samples, size=n_obs)
    size_factor = rng.lognormal(0.0, 0.35, n_obs)
    low_quality = rng.random(n_obs) < LOW_QUALITY_FRACTION
    size_factor[low_quality] *= 0.3
    return Cells(
        cluster=np.asarray(cluster, dtype=np.int32),
        sample=np.asarray(sample, dtype=np.int32),
        treated=np.asarray(sample) >= n_samples - n_samples // 2,
        size_factor=size_factor,
        low_quality=low_quality,
    )


def counts_block(
    model: GeneModel, cells: Cells, block: int, seed: int
) -> sp.csr_matrix:
    """Draw the counts of one block of ``BLOCK`` cells.

    Args:
        model: The gene model.
        cells: Parameters of every cell.
        block: Block index; cells ``block * BLOCK`` onwards.
        seed: Random seed.

    Returns:
        Integer counts as a ``float32`` CSR matrix with sorted indices.
    """
    rows = slice(block * BLOCK, min((block + 1) * BLOCK, len(cells)))
    cluster = cells.cluster[rows]
    log_mu = model.log_mean[cluster] + model.sample_effect[cells.sample[rows]]
    planted = (cluster == DE_CLUSTER) & cells.treated[rows]
    log_mu[np.ix_(planted, model.de_up)] += DE_LOG_FOLD
    log_mu[np.ix_(planted, model.de_down)] -= DE_LOG_FOLD
    mu = np.exp(log_mu) * cells.size_factor[rows, None]
    mu[np.ix_(cells.low_quality[rows], model.mito)] *= 6.0
    rng = _rng(seed, _COUNTS, block)
    counts = rng.poisson(rng.gamma(DISPERSION, mu / DISPERSION))
    matrix = sp.csr_matrix(counts.astype(np.float32))
    matrix.sort_indices()
    return matrix


def _n_blocks(n_obs: int) -> int:
    return (n_obs + BLOCK - 1) // BLOCK


def normalise_block(block: sp.csr_matrix, factors: np.ndarray) -> sp.csr_matrix:
    """Divide each row of a counts block by its size factor.

    Args:
        block: Counts, CSR.
        factors: One size factor per row.

    Returns:
        The non-integer ``normalised`` layer for these rows, ``float32``.
    """
    out = block.copy()
    row_of_value = np.repeat(np.arange(block.shape[0]), np.diff(block.indptr))
    out.data = (block.data.astype(np.float64) / factors[row_of_value]).astype(
        np.float32
    )
    return out


def _uniform_disc(rng: np.random.Generator, n: int) -> np.ndarray:
    """Uniform points in the unit disc, by rejection from the square."""
    out = np.empty((n, 2))
    filled = 0
    while filled < n:
        cand = rng.random((2 * (n - filled) + 16, 2)) * 2.0 - 1.0
        cand = cand[(cand**2).sum(axis=1) <= 1.0][: n - filled]
        out[filled : filled + len(cand)] = cand
        filled += len(cand)
    return out


def make_embeddings(cells: Cells, seed: int) -> dict[str, np.ndarray]:
    """Place cells in ``X_umap`` and ``X_pca`` by cluster.

    Args:
        cells: Cell parameters.
        seed: Random seed.

    Returns:
        ``X_umap`` (n, 2) and ``X_pca`` (n, 20), both ``float32``.
    """
    rng = _rng(seed, _LAYOUT, 0)
    umap = UMAP_CENTRES[cells.cluster] + UMAP_RADIUS * _uniform_disc(rng, len(cells))
    centroids = rng.uniform(-5.0, 5.0, (N_CLUSTERS, N_PCS))
    noise = rng.uniform(-1.0, 1.0, (len(cells), N_PCS))
    return {
        "X_umap": umap.astype(np.float32),
        "X_pca": (centroids[cells.cluster] + noise).astype(np.float32),
    }


def _sample_names(n_samples: int) -> list[str]:
    return [f"s{i + 1}" for i in range(n_samples)]


def _obs(
    cells: Cells, n_samples: int, prefix: str, extra: dict[str, Any] | None = None
) -> pd.DataFrame:
    samples = _sample_names(n_samples)
    width = len(str(len(cells)))
    obs = pd.DataFrame(
        {
            "sample": pd.Categorical.from_codes(cells.sample, samples),
            "condition": pd.Categorical.from_codes(
                cells.treated.astype(np.int8), ["control", "treated"]
            ),
            "cluster": pd.Categorical.from_codes(
                cells.cluster, [f"c{i}" for i in range(N_CLUSTERS)]
            ),
        },
        index=pd.Index([f"{prefix}{i:0{width}d}" for i in range(len(cells))]),
    )
    for key, value in (extra or {}).items():
        obs[key] = value
    return obs


def _fixture_uns(model: GeneModel, cells: Cells, seed: int, **extra: Any) -> dict:
    return {
        "generator_version": GENERATOR_VERSION,
        "seed": seed,
        "de_cluster": f"c{DE_CLUSTER}",
        "de_genes_up": model.names[model.de_up],
        "de_genes_down": model.names[model.de_down],
        "de_fold_change": DE_FOLD,
        "low_quality_cells": np.flatnonzero(cells.low_quality),
        **extra,
    }


@dataclass
class Fixture:
    """Everything needed to write one AnnData fixture, apart from its counts.

    Attributes:
        model: The gene model.
        cells: The cell parameters.
        seed: Random seed for the counts.
        obs: Cell table, without ``n_counts``, which comes from the counts.
        obsm: Embeddings and spatial coordinates.
        uns: Unstructured metadata.
    """

    model: GeneModel
    cells: Cells
    seed: int
    obs: pd.DataFrame
    obsm: dict[str, np.ndarray]
    uns: dict[str, Any]

    @property
    def var(self) -> pd.DataFrame:
        """Gene table with ``gene_ids``."""
        return pd.DataFrame(
            {"gene_ids": self.model.ids}, index=pd.Index(self.model.names)
        )

    def blocks(self) -> Iterator[sp.csr_matrix]:
        """Yield counts block by block."""
        for block in range(_n_blocks(len(self.cells))):
            yield counts_block(self.model, self.cells, block, self.seed)


def single_cell_fixture(n_obs: int, n_vars: int, seed: int) -> Fixture:
    """Describe the main fixture: clusters, samples, embeddings and centroids.

    Spatial centroids place each sample as its own section of 2,000 x 1,000 um
    in which cluster ``k`` fills the ``k``-th 500 um square of a 4 x 2 grid.

    Args:
        n_obs: Number of cells.
        n_vars: Number of genes.
        seed: Random seed.

    Returns:
        The fixture description.
    """
    model = make_gene_model(n_vars, N_SAMPLES, seed)
    cells = make_cells(n_obs, seed)
    obsm = make_embeddings(cells, seed)
    rng = _rng(seed, _LAYOUT, 1)
    corner = np.stack([cells.cluster % 4, cells.cluster // 4], axis=1) * 500.0
    obsm["spatial"] = (corner + 500.0 * rng.random((n_obs, 2))).astype(np.float32)
    uns = {"fixture": _fixture_uns(model, cells, seed, kind="cells")}
    return Fixture(model, cells, seed, _obs(cells, N_SAMPLES, "cell"), obsm, uns)


def _grid_positions(kind: str, n: int, rng: np.random.Generator) -> np.ndarray:
    """Positions of ``n`` spots, bins or cells of one sample, in um."""
    ncol = math.ceil(math.sqrt(n))
    row, col = np.divmod(np.arange(n), ncol)
    if kind == "spots":  # hexagonal-like: 100 um apart, odd rows shifted by 50
        return np.stack([100.0 + col * 100.0 + (row % 2) * 50.0, 100.0 + row * 88.0], 1)
    if kind == "bins":  # 16 um bins, given by their centres
        return np.stack([col * 16.0 + 8.0, row * 16.0 + 8.0], 1)
    side = ncol * 14.0  # cells: about 200 um^2 each
    return rng.random((n, 2)) * side


def _domain(xy: np.ndarray) -> np.ndarray:
    """Cluster by position: a 4 x 2 grid over the sample's bounding box."""
    low, high = xy.min(axis=0), xy.max(axis=0)
    rel = (xy - low) / np.maximum(high - low, 1e-9)
    col = np.minimum((rel[:, 0] * 4).astype(int), 3)
    row = np.minimum((rel[:, 1] * 2).astype(int), 1)
    return row * 4 + col


def _dot_image(
    pixels: np.ndarray, shape: tuple[int, int]
) -> np.ndarray:  # pixels as (col, row)
    image = np.empty((*shape, 3), dtype=np.uint8)
    image[:] = (60, 40, 70)
    for dr in (-1, 0, 1):
        for dc in (-1, 0, 1):
            image[pixels[:, 1] + dr, pixels[:, 0] + dc] = 255
    return image


def _spot_images(xy: np.ndarray, rotate: bool) -> tuple[np.ndarray, np.ndarray]:
    """A tissue image with a bright 3 x 3 dot centred on every spot.

    The affine maps ``(x, y, 1)`` in um to the ``(col, row)`` pixel index of
    the dot's centre. It scales by 0.5, and for ``rotate`` turns by 90 degrees.
    """
    if rotate:
        shift = 0.5 * (xy[:, 1].max() + 100.0)
        affine = np.array([[0.0, -0.5, shift], [0.5, 0.0, 0.0]])
    else:
        affine = np.array([[0.5, 0.0, 0.0], [0.0, 0.5, 0.0]])
    pixels = (xy @ affine[:, :2].T + affine[:, 2]).astype(np.int64)
    if not np.array_equal(pixels, xy @ affine[:, :2].T + affine[:, 2]):
        raise AssertionError("spot centres must land on whole pixels")
    shape = (int(pixels[:, 1].max()) + 50, int(pixels[:, 0].max()) + 50)
    return _dot_image(pixels, shape), affine


def spatial_fixture(
    n_obs: int,
    n_samples: int,
    kind: str,
    seed: int,
    *,
    n_vars: int = 200,
    images: bool = False,
) -> Fixture:
    """Describe a spatial fixture of spots, bins or cells.

    Each sample is its own section. Cluster follows position (a 4 x 2 grid of
    domains), so expression is spatially coherent. ``uns["spatial"]`` follows
    the scanpy layout, with one ``scalefactors`` entry per sample.

    Args:
        n_obs: Total number of spots, bins or cells.
        n_samples: Number of sections; the first half are control.
        kind: ``"spots"``, ``"bins"`` or ``"cells"``.
        seed: Random seed.
        n_vars: Number of genes.
        images: For spots only, add a tissue image per sample with a dot at
            every spot. The first sample's image is scaled by 0.5 (matching
            ``tissue_hires_scalef``); the second is also rotated 90 degrees,
            which only ``image_affine`` describes.

    Returns:
        The fixture description.

    Raises:
        ValueError: For an unknown ``kind``, or images on a kind other than
            spots.
    """
    if kind not in SPATIAL_KINDS:
        raise ValueError(f"kind must be one of {SPATIAL_KINDS}, not {kind!r}")
    if images and kind != "spots":
        raise ValueError("tissue images are generated for spots only")
    rng = _rng(seed, _LAYOUT, 1)
    per_sample = np.diff(np.linspace(0, n_obs, n_samples + 1).astype(int))
    xy, cluster, sample, grid = [], [], [], []
    for index, n in enumerate(per_sample):
        positions = _grid_positions(kind, int(n), rng)
        xy.append(positions)
        cluster.append(_domain(positions))
        sample.append(np.full(n, index))
        ncol = math.ceil(math.sqrt(n))
        row, col = np.divmod(np.arange(n), ncol)
        grid.append(np.stack([row, 2 * col + row % 2 if kind == "spots" else col], 1))
    coords = np.concatenate(xy)
    cells = make_cells(
        n_obs,
        seed,
        n_samples=n_samples,
        cluster=np.concatenate(cluster),
        sample=np.concatenate(sample),
    )
    model = make_gene_model(n_vars, n_samples, seed)
    obsm = make_embeddings(cells, seed)
    obsm["spatial"] = coords.astype(np.float32)
    extra = {}
    if kind in ("spots", "bins"):
        rows_cols = np.concatenate(grid)
        extra = {"array_row": rows_cols[:, 0], "array_col": rows_cols[:, 1]}
    spatial: dict[str, Any] = {}
    for index, name in enumerate(_sample_names(n_samples)):
        scale: dict[str, float] = {}
        if kind == "spots":
            scale = {"spot_diameter_fullres": 55.0}
        elif kind == "bins":
            scale = {"bin_size_um": 16.0}
        entry: dict[str, Any] = {"scalefactors": scale}
        if images:
            image, affine = _spot_images(xy[index], rotate=index % 2 == 1)
            entry["images"] = {"hires": image}
            entry["image_affine"] = affine
            if index % 2 == 0:
                scale["tissue_hires_scalef"] = 0.5
        spatial[name] = entry
    uns = {"spatial": spatial, "fixture": _fixture_uns(model, cells, seed, kind=kind)}
    obs = _obs(cells, n_samples, kind.rstrip("s"), extra)
    return Fixture(model, cells, seed, obs, obsm, uns)


def l_shape_fixture(seed: int) -> Fixture:
    """Describe 13 spots in an asymmetric L, for orientation tests.

    A bar of 10 spots runs from y = 100 to y = 1000 um at x = 100; a foot of
    3 spots runs right from it at y = 1000. Drawn the right way up (y pointing
    down, as in a tissue image) the foot is at the bottom, pointing right.

    Args:
        seed: Random seed.

    Returns:
        The fixture description.
    """
    bar = [(100.0, 100.0 * (i + 1)) for i in range(10)]
    foot = [(100.0 * (i + 2), 1000.0) for i in range(3)]
    xy = np.array(bar + foot)
    cluster = np.array([0] * len(bar) + [1] * len(foot))
    cells = make_cells(len(xy), seed, n_samples=1, cluster=cluster, sample=cluster * 0)
    model = make_gene_model(20, 1, seed)
    obsm = make_embeddings(cells, seed) | {"spatial": xy.astype(np.float32)}
    obs = _obs(cells, 1, "L")
    uns = {
        "spatial": {"s1": {"scalefactors": {"spot_diameter_fullres": 55.0}}},
        "fixture": _fixture_uns(
            model,
            cells,
            seed,
            kind="spots",
            largest_y=obs.index[xy[:, 1] == xy[:, 1].max()].to_numpy(),
            smallest_y=obs.index[xy[:, 1] == xy[:, 1].min()].to_numpy(),
        ),
    }
    return Fixture(model, cells, seed, obs, obsm, uns)


TMA_ROWS, TMA_COLS = 3, 4
TMA_PITCH, TMA_RADIUS = 1200.0, 400.0
TMA_VERTICES = 64


def _tma_cores() -> list[tuple[str, float, float]]:
    return [
        (f"{'ABC'[r]}{c + 1}", 600.0 + c * TMA_PITCH, 600.0 + r * TMA_PITCH)
        for r in range(TMA_ROWS)
        for c in range(TMA_COLS)
    ]


def tma_fixture(cells_per_core: int, seed: int) -> Fixture:
    """Describe a tissue microarray: a grid of circular cores of cells.

    Cells sit within 90% of the core radius, so every cell lies inside its
    core's 64-sided outline. The true core per cell is ``uns["fixture"]
    ["core_id"]``.

    Args:
        cells_per_core: Cells in each core.
        seed: Random seed.

    Returns:
        The fixture description.
    """
    cores = _tma_cores()
    rng = _rng(seed, _LAYOUT, 1)
    centres = np.repeat(np.array([[x, y] for _, x, y in cores]), cells_per_core, 0)
    xy = centres + 0.9 * TMA_RADIUS * _uniform_disc(rng, len(centres))
    core_id = np.repeat(np.array([name for name, _, _ in cores]), cells_per_core)
    cells = make_cells(len(xy), seed, n_samples=1, sample=np.zeros(len(xy), int))
    model = make_gene_model(200, 1, seed)
    obsm = make_embeddings(cells, seed) | {"spatial": xy.astype(np.float32)}
    uns = {
        "spatial": {"s1": {"scalefactors": {}}},
        "fixture": _fixture_uns(model, cells, seed, kind="cells", core_id=core_id),
    }
    return Fixture(model, cells, seed, _obs(cells, 1, "tma"), obsm, uns)


def tma_geojson() -> dict[str, Any]:
    """Return the core outlines as a QuPath-style GeoJSON FeatureCollection.

    Returns:
        A FeatureCollection with one 64-sided Polygon per core, ``id`` set to
        the core ID, coordinates in um rounded to 3 decimals.
    """
    angles = [2.0 * math.pi * k / TMA_VERTICES for k in range(TMA_VERTICES)]
    features = []
    for name, cx, cy in _tma_cores():
        ring = [
            [
                round(cx + TMA_RADIUS * math.cos(a), 3),
                round(cy + TMA_RADIUS * math.sin(a), 3),
            ]
            for a in angles
        ]
        features.append(
            {
                "type": "Feature",
                "id": name,
                "geometry": {"type": "Polygon", "coordinates": [[*ring, ring[0]]]},
                "properties": {"objectType": "annotation", "name": name},
            }
        )
    return {"type": "FeatureCollection", "features": features}


def tma_core_map() -> list[dict[str, str]]:
    """Return the core map: patient, tissue type and condition per core.

    Returns:
        One row per core. Patients P1-P6 each have a tumour and a normal core;
        P1-P3 are control and P4-P6 treated.
    """
    rows = []
    for index, (name, _, _) in enumerate(_tma_cores()):
        patient = index // 2 + 1
        rows.append(
            {
                "core_id": name,
                "patient": f"P{patient}",
                "tissue_type": "tumour" if index % 2 == 0 else "normal",
                "condition": "control" if patient <= 3 else "treated",
            }
        )
    return rows


# ---------------------------------------------------------------------------
# Building in memory and writing to disk


def make_single_cell(n_obs: int, n_vars: int, seed: int) -> ad.AnnData:
    """Build the main fixture in memory.

    Args:
        n_obs: Number of cells.
        n_vars: Number of genes.
        seed: Random seed.

    Returns:
        AnnData with counts, the ``normalised`` layer, metadata, embeddings
        and spatial centroids.
    """
    return to_anndata(single_cell_fixture(n_obs, n_vars, seed))


def make_spatial(
    n_obs: int, n_samples: int, kind: str, seed: int, **options: Any
) -> ad.AnnData:
    """Build a spatial fixture in memory.

    Args:
        n_obs: Total number of spots, bins or cells.
        n_samples: Number of sections.
        kind: ``"spots"``, ``"bins"`` or ``"cells"``.
        seed: Random seed.
        **options: ``n_vars`` and ``images``, as in ``spatial_fixture``.

    Returns:
        AnnData with counts, metadata, embeddings and spatial coordinates.
    """
    return to_anndata(spatial_fixture(n_obs, n_samples, kind, seed, **options))


def to_anndata(fixture: Fixture, *, layers: bool = True) -> ad.AnnData:
    """Build a fixture in memory.

    Args:
        fixture: The fixture description.
        layers: Whether to add the ``normalised`` layer.

    Returns:
        The AnnData object, identical in content to what ``write_h5ad`` writes.
    """
    counts = sp.vstack(list(fixture.blocks()), format="csr")
    n_counts = np.asarray(counts.sum(axis=1)).ravel()
    obs = fixture.obs.copy()
    obs["n_counts"] = n_counts.astype(np.float32)
    adata = ad.AnnData(
        X=counts, obs=obs, var=fixture.var, obsm=fixture.obsm, uns=fixture.uns
    )
    if layers:
        adata.layers["normalised"] = normalise_block(
            counts, n_counts / np.median(n_counts)
        )
    return adata


class _CsrWriter:
    """Append CSR row blocks to an AnnData sparse group in an HDF5 file."""

    def __init__(self, group: h5py.Group, n_vars: int, compression: str | None) -> None:
        kwargs: dict[str, Any] = {"maxshape": (None,), "chunks": (1 << 18,)}
        if compression:
            kwargs["compression"] = compression
        self.group = group
        self.n_vars = n_vars
        self.data = group.create_dataset("data", (0,), np.float32, **kwargs)
        self.indices = group.create_dataset("indices", (0,), np.int32, **kwargs)
        self.indptr: list[np.ndarray] = [np.zeros(1, np.int64)]
        self.n_rows = 0

    def append(self, block: sp.csr_matrix) -> None:
        start = self.data.shape[0]
        end = start + block.nnz
        self.data.resize((end,))
        self.indices.resize((end,))
        self.data[start:end] = block.data
        self.indices[start:end] = block.indices
        self.indptr.append(block.indptr[1:].astype(np.int64) + start)
        self.n_rows += block.shape[0]

    def close(self) -> None:
        self.group.create_dataset("indptr", data=np.concatenate(self.indptr))
        self.group.attrs["encoding-type"] = "csr_matrix"
        self.group.attrs["encoding-version"] = "0.1.0"
        self.group.attrs["shape"] = np.array([self.n_rows, self.n_vars])


_WORKER_FIXTURE: Fixture | None = None


def _init_worker(fixture: Fixture) -> None:
    global _WORKER_FIXTURE
    _WORKER_FIXTURE = fixture


def _worker_block(block: int) -> sp.csr_matrix:
    assert _WORKER_FIXTURE is not None
    f = _WORKER_FIXTURE
    return counts_block(f.model, f.cells, block, f.seed)


def _iter_blocks(fixture: Fixture, workers: int) -> Iterator[sp.csr_matrix]:
    if workers <= 1:
        yield from fixture.blocks()
        return
    ctx = multiprocessing.get_context("spawn")
    with ctx.Pool(workers, _init_worker, (fixture,)) as pool:
        yield from pool.imap(_worker_block, range(_n_blocks(len(fixture.cells))))


def write_h5ad(
    fixture: Fixture,
    path: Path,
    *,
    layers: bool = True,
    compression: str | None = "gzip",
    workers: int = 1,
) -> None:
    """Write a fixture to ``.h5ad``, streaming counts so memory stays bounded.

    Args:
        fixture: The fixture description.
        path: Output file; replaced if it exists.
        layers: Whether to add the ``normalised`` layer. This draws the counts
            twice.
        compression: HDF5 compression for the matrices, or ``None``.
        workers: Processes drawing counts in parallel. Content is the same for
            any number.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    n_vars = len(fixture.model.names)
    n_counts = []
    with h5py.File(tmp, "w") as f:
        f.attrs["encoding-type"] = "anndata"
        f.attrs["encoding-version"] = "0.1.0"
        writer = _CsrWriter(f.create_group("X"), n_vars, compression)
        for block in _iter_blocks(fixture, workers):
            writer.append(block)
            n_counts.append(np.asarray(block.sum(axis=1)).ravel())
        writer.close()
        totals = np.concatenate(n_counts)
        obs = fixture.obs.copy()
        obs["n_counts"] = totals.astype(np.float32)
        ad.io.write_elem(f, "layers", {})
        if layers:
            factors = totals / np.median(totals)
            norm = _CsrWriter(
                f["layers"].create_group("normalised"), n_vars, compression
            )
            for index, block in enumerate(_iter_blocks(fixture, workers)):
                rows = slice(index * BLOCK, index * BLOCK + block.shape[0])
                norm.append(normalise_block(block, factors[rows]))
            norm.close()
        dataset_kwargs = {"compression": compression} if compression else {}
        ad.io.write_elem(f, "obs", obs, dataset_kwargs=dataset_kwargs)
        ad.io.write_elem(f, "var", fixture.var, dataset_kwargs=dataset_kwargs)
        ad.io.write_elem(f, "obsm", fixture.obsm, dataset_kwargs=dataset_kwargs)
        ad.io.write_elem(f, "uns", fixture.uns, dataset_kwargs=dataset_kwargs)
        for key in ("varm", "obsp", "varp"):
            ad.io.write_elem(f, key, {})
    os.replace(tmp, path)


# ---------------------------------------------------------------------------
# Checksums


def _hash_value(h: Any, value: Any) -> None:
    if isinstance(value, np.ndarray):
        h.update(f"{value.dtype.str}{value.shape}".encode())
        h.update(json.dumps(value.tolist()).encode())
    elif isinstance(value, bytes):
        h.update(value)
    else:
        h.update(repr(value).encode())


def content_checksum(path: Path) -> str:
    """Return a SHA-256 over the content of a fixture file.

    For HDF5 files, the hash walks groups in sorted order and covers names,
    attributes, dtypes, shapes and values, read in chunks. It ignores
    compression, chunking and other storage details, so it is stable across
    platforms and HDF5 builds. Other files are hashed byte for byte.

    Args:
        path: Fixture file.

    Returns:
        Hex digest.
    """
    h = hashlib.sha256()
    if path.suffix != ".h5ad":
        h.update(path.read_bytes())
        return h.hexdigest()

    def visit(name: str, obj: h5py.Group | h5py.Dataset) -> None:
        h.update(f"\0{name}\0{type(obj).__name__}".encode())
        for key in sorted(obj.attrs):
            h.update(key.encode())
            _hash_value(h, obj.attrs[key])
        if isinstance(obj, h5py.Group):
            for key in sorted(obj):
                visit(f"{name}/{key}", obj[key])
            return
        if h5py.check_string_dtype(obj.dtype) is not None:
            values = obj.asstr()[()]
            h.update(json.dumps(np.asarray(values).tolist()).encode())
            return
        h.update(f"{obj.dtype.newbyteorder('<').str}{obj.shape}".encode())
        if obj.shape == ():
            _hash_value(h, np.asarray(obj[()]))
            return
        step = max(1, (1 << 24) // max(1, int(np.prod(obj.shape[1:]))))
        for start in range(0, obj.shape[0], step):
            chunk = np.ascontiguousarray(obj[start : start + step])
            h.update(chunk.astype(chunk.dtype.newbyteorder("<"), copy=False).tobytes())

    with h5py.File(path, "r") as f:
        visit("", f)
    return h.hexdigest()


# ---------------------------------------------------------------------------
# Committed fixtures


def write_committed(out_dir: Path) -> dict[str, str]:
    """Write every committed fixture and return their checksums.

    Args:
        out_dir: Directory to write into.

    Returns:
        Content checksum per file name.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    n_obs, n_vars = SIZES["small"]
    write_h5ad(single_cell_fixture(n_obs, n_vars, seed=0), out_dir / "small.h5ad")
    write_h5ad(
        spatial_fixture(1_000, 2, "spots", seed=1, images=True), out_dir / "spots.h5ad"
    )
    write_h5ad(spatial_fixture(4_000, 2, "bins", seed=2), out_dir / "bins.h5ad")
    write_h5ad(spatial_fixture(4_000, 2, "cells", seed=3), out_dir / "cells.h5ad")
    write_h5ad(l_shape_fixture(seed=4), out_dir / "l_shape.h5ad")
    write_h5ad(tma_fixture(250, seed=5), out_dir / "tma.h5ad")
    with open(out_dir / "tma_cores.geojson", "w", encoding="utf-8", newline="\n") as f:
        json.dump(tma_geojson(), f, indent=1)
        f.write("\n")
    with open(out_dir / "tma_core_map.csv", "w", encoding="utf-8", newline="") as f:
        table = tma_core_map()
        writer = csv.DictWriter(f, fieldnames=list(table[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(table)
    return {name: content_checksum(out_dir / name) for name in sorted(COMMITTED)}


COMMITTED = (
    "small.h5ad",
    "spots.h5ad",
    "bins.h5ad",
    "cells.h5ad",
    "l_shape.h5ad",
    "tma.h5ad",
    "tma_cores.geojson",
    "tma_core_map.csv",
)


def check_committed(directory: Path = FIXTURE_DIR) -> list[str]:
    """Compare committed fixtures with ``CHECKSUMS.json``.

    Args:
        directory: Directory holding the fixtures and ``CHECKSUMS.json``.

    Returns:
        Names whose checksum differs or that are missing; empty when all match.
    """
    expected = json.loads((directory / "CHECKSUMS.json").read_text())["files"]
    return [
        name
        for name in COMMITTED
        if not (directory / name).exists()
        or content_checksum(directory / name) != expected.get(name)
    ]


def write_size(size: str, out_dir: Path, workers: int) -> Path:
    """Write the main fixture at one of the named sizes.

    The ``normalised`` layer is added up to the medium size only; above that
    it would double the file for no test that needs it.

    Args:
        size: A key of ``SIZES``.
        out_dir: Directory to write into.
        workers: Processes drawing counts in parallel.

    Returns:
        Path of the written file.
    """
    n_obs, n_vars = SIZES[size]
    path = out_dir / f"{size}.h5ad"
    write_h5ad(
        single_cell_fixture(n_obs, n_vars, seed=0),
        path,
        layers=n_obs <= SIZES["medium"][0],
        compression="gzip" if size == "small" else None,
        workers=workers,
    )
    return path


def main(argv: list[str] | None = None) -> int:
    """Run the command line.

    Args:
        argv: Arguments, without the program name.

    Returns:
        Exit status.
    """
    parser = argparse.ArgumentParser(
        description="Generate the synthetic test fixtures."
    )
    parser.add_argument("--size", choices=sorted(SIZES), help="write one size only")
    parser.add_argument("--check", action="store_true", help="verify checksums")
    parser.add_argument("--out-dir", type=Path, default=FIXTURE_DIR)
    parser.add_argument("--workers", type=int, default=min(4, os.cpu_count() or 1))
    args = parser.parse_args(argv)

    if args.check:
        bad = check_committed(args.out_dir)
        print("all fixtures match CHECKSUMS.json" if not bad else f"differ: {bad}")
        return 1 if bad else 0
    if args.size:
        path = write_size(args.size, args.out_dir, args.workers)
        print(f"wrote {path} ({path.stat().st_size / 1e9:.2f} GB)")
        return 0
    checksums = write_committed(args.out_dir)
    record = {"generator_version": GENERATOR_VERSION, "files": checksums}
    (args.out_dir / "CHECKSUMS.json").write_text(json.dumps(record, indent=2) + "\n")
    print(f"wrote {len(checksums)} fixtures to {args.out_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

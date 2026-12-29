"""Make colour images, and what the interface must draw of their stains.

Usage: python stains.py <store to write> <cases.json> <folder for the results>

Writes ``<case>.f32`` for each case: red, green and blue from 0 to 255 for
every pixel, from the amounts of ``tessellum.data.stains``.
"""

import json
import sys
from pathlib import Path

import anndata as ad
import geopandas as gpd
import numpy as np
import pandas as pd
import spatialdata as sd
import tifffile
from spatialdata.models import Image2DModel, ShapesModel, TableModel
from spatialdata.transformations import Affine

from tessellum.data.dataset import open_dataset
from tessellum.data.stains import VECTORS, WHITE, separate, stain_matrix
from tessellum.data.store import write_store

HEIGHT, WIDTH, CELLS = 620, 700, 50
STAINS = {"h&e": ("Hematoxylin", "Eosin"), "h-dab": ("Hematoxylin", "DAB")}
# Turned by 0.3 radians, 2 units per pixel.
TURN = 2 * np.array([[np.cos(0.3), -np.sin(0.3)], [np.sin(0.3), np.cos(0.3)]])

out, cases, folder = (Path(arg) for arg in sys.argv[1:4])
rng = np.random.default_rng(0)
# Any colour, black too. The other image has fractions, which are kept in 16 bits.
slide = rng.integers(0, 256, (HEIGHT, WIDTH, 3), dtype=np.uint8)
fractions = rng.random((HEIGHT, WIDTH, 3), dtype=np.float32)
# Clean areas of two stains that are not the usual ones, on paper that is not white.
SCANNER = ((0.55, 0.75, 0.35), (0.2, 0.9, 0.4))
amounts = np.zeros((HEIGHT, WIDTH, 3))
amounts[100:300, 100:300, 0] = 0.6
amounts[100:300, 400:600, 1] = 0.5
amounts += rng.normal(0, 0.02, amounts.shape)
light = np.array([241, 236, 228]) * 10 ** -(amounts @ stain_matrix(SCANNER))
patches = np.clip(np.rint(light), 0, 255).astype(np.uint8)
images = {"slide": slide, "fractions": fractions, "patches": patches}
matrix = np.vstack([np.column_stack([TURN, [40, -30]]), [0, 0, 1]])
placed = {"global": Affine(matrix, input_axes=("x", "y"), output_axes=("x", "y"))}

xy = rng.random((CELLS, 2)) * [WIDTH, HEIGHT] @ TURN.T + [40, -30]
table = ad.AnnData(np.ones((CELLS, 2), np.float32))
table.obs["region"] = pd.Categorical(["s1"] * CELLS)
table.obs["spot"] = np.arange(CELLS)
circles = gpd.GeoDataFrame(
    {"radius": np.full(CELLS, 2.0)}, geometry=gpd.points_from_xy(*xy.T)
)
sd.SpatialData(
    images={
        name: Image2DModel.parse(
            np.moveaxis(pixels, 2, 0),
            dims=("c", "y", "x"),
            c_coords=["r", "g", "b"],
            transformations=placed,
        )
        for name, pixels in images.items()
    },
    shapes={"s1": ShapesModel.parse(circles)},
    tables={
        "table": TableModel.parse(
            table, region="s1", region_key="region", instance_key="spot"
        )
    },
).write(folder / "source.zarr")
with open_dataset(folder / "source.zarr") as reader:
    write_store(reader, out)

# The same slide as a file, to add to a run.
tifffile.imwrite(folder / "slide.tif", slide, photometric="rgb")

for name, case in json.loads(cases.read_text()).items():
    pixels = slide if case["image"] == "slide" else fractions * 255.0
    vectors = case.get("vectors") or [VECTORS[name] for name in STAINS[case["type"]]]
    views = ["stain-1", "stain-2", "stain-3" if len(vectors) == 3 else "residual"]
    amounts = separate(pixels, vectors, case.get("background", WHITE))
    amount = amounts[..., views.index(case["view"])]
    if case["view"] == "residual":
        amount = np.abs(amount)
    low, high = case["range"]
    t = np.clip((amount - low) / (high - low), 0, 1) ** case["gamma"]
    colour = np.array([int(case["colour"][k : k + 2], 16) for k in (1, 3, 5)]) / 255
    drawn = 1 - t[..., None] * (1 - colour)
    (drawn * 255).astype("<f4").tofile(folder / f"{name}.f32")

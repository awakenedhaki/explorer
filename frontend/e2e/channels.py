"""Make an image with four channels, and what the interface must draw of it.

Usage: python channels.py <store to write> <settings.json> <folder for the results>
           [<height> <width> <cells>]

Writes ``<image>.f32`` for each image: red, green and blue from 0 to 255 for
every pixel, by the formula of the specification, from the source's values.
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
from tessellum.data.store import write_store

NAMES = ["DAPI", "Boundary", "Interior RNA", "Interior protein"]
# Turned by 0.3 radians, 2 units per pixel.
TURN = 2 * np.array([[np.cos(0.3), -np.sin(0.3)], [np.sin(0.3), np.cos(0.3)]])

out, settings, folder = (Path(arg) for arg in sys.argv[1:4])
# By default, the last tiles are of odd sizes.
HEIGHT, WIDTH, CELLS = (int(arg) for arg in sys.argv[4:] or (620, 700, 50))
rng = np.random.default_rng(0)
stains = rng.integers(0, 60000, (4, HEIGHT, WIDTH), dtype=np.uint16)
decimals = (stains / 60000 * [[[1.0]], [[50.0]], [[3000.0]], [[0.01]]]).astype("float32")
images = {"stains": stains, "decimals": decimals}
matrix = np.vstack([np.column_stack([TURN, [40, -30]]), [0, 0, 1]])
placed = {"global": Affine(matrix, input_axes=("x", "y"), output_axes=("x", "y"))}

xy = rng.random((CELLS, 2)) * [WIDTH, HEIGHT] @ TURN.T + [40, -30]
table = ad.AnnData(np.ones((CELLS, 2), np.float32))
table.obs["region"] = pd.Categorical(["s1"] * CELLS)
table.obs["spot"] = np.arange(CELLS)
circles = gpd.GeoDataFrame({"radius": np.full(CELLS, 2.0)}, geometry=gpd.points_from_xy(*xy.T))
sd.SpatialData(
    images={
        name: Image2DModel.parse(
            pixels, dims=("c", "y", "x"), c_coords=NAMES, transformations=placed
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

# The same stains as a file, to add to a run.
tifffile.imwrite(
    folder / "stains.ome.tif",
    stains,
    photometric="minisblack",
    metadata={"axes": "CYX", "Channel": {"Name": NAMES}},
)

for name, pixels in images.items():
    total = np.zeros((HEIGHT, WIDTH, 3))
    for channel, style in json.loads(settings.read_text())[name].items():
        low, high = style["range"]
        values = pixels[NAMES.index(channel)].astype(float)
        t = np.clip((values - low) / (high - low), 0, 1) ** style["gamma"]
        colour = [int(style["colour"][k : k + 2], 16) / 255 for k in (1, 3, 5)]
        total += t[..., None] * colour
    (np.clip(total, 0, 1) * 255).astype("<f4").tofile(folder / f"{name}.f32")

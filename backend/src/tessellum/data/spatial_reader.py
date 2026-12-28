"""Lazy, read-only reader for SpatialData ``.zarr`` stores.

The annotating table is the cell table: it is read with ``AnnDataReader``, so
every value and the expression matrix behave exactly as for AnnData. Samples
are the table's regions. Coordinates come from the shapes (centroids) or
points each table row annotates, with the transform to the ``global``
coordinate system applied.
"""

from __future__ import annotations

import logging
from functools import cached_property
from pathlib import Path
from typing import Any

import numpy as np
import zarr

from tessellum.data.anndata_reader import AnnDataReader, _attr
from tessellum.data.dataset import SpatialCoords
from tessellum.data.images import (
    ALL,
    COARSEST,
    ImageLevel,
    Kind,
    Read,
    SampleImage,
    Scaling,
    bands,
    describe_channels,
    is_colour,
    name_channels,
    pyramid,
    scaling_for,
    to_stored,
)

logger = logging.getLogger(__name__)

GLOBAL = "global"


class SpatialDataReader(AnnDataReader):
    """Read the cell table and coordinates of a SpatialData store."""

    def __init__(self, path: Path, *, table: str | None = None):
        """Open a SpatialData store read-only.

        Args:
            path: The store folder.
            table: The table to use when the store has several.

        Raises:
            ValueError: If the store has no table, or several and none chosen.
        """
        store: Any = zarr.open_group(path, mode="r")
        tables = sorted(store["tables"].keys()) if "tables" in store else []
        if not tables:
            raise ValueError(f"{path}: SpatialData store without a table")
        if table is None:
            if len(tables) > 1 and "table" not in tables:
                raise ValueError(f"{path}: several tables {tables}; choose one")
            table = "table" if "table" in tables else tables[0]
        if table not in tables:
            raise ValueError(f"{path}: no table {table!r}; has {tables}")
        group = store["tables"][table]
        super().__init__(group, path)
        self.table = table
        region = _attr(group, "region")
        self._regions = [region] if isinstance(region, str) else list(region or [])
        self._region_key = _attr(group, "region_key")
        self._instance_key = _attr(group, "instance_key")

    def samples(self) -> list[str]:
        """Return the regions the table annotates.

        Returns:
            Region names; empty when the table annotates none.
        """
        return list(self._regions)

    def spatial(self, sample: str) -> SpatialCoords:
        """Return the global coordinates of the cells annotating one region.

        Shapes give their centroids (the centre, for circles); points give
        their position. For a region that is neither, such as a labels image,
        the table's own ``obsm["spatial"]`` is used as stored, with a warning,
        because no transform can be applied to it.

        Args:
            sample: A region name from ``samples``.

        Returns:
            Coordinates and the table rows they belong to.

        Raises:
            KeyError: If the region is unknown.
            ValueError: If table rows name instances missing from the region.
        """
        if sample not in self._regions:
            raise KeyError(f"{self.path}: no region {sample!r}")
        rows = self._rows_of(sample)
        element = self._elements.get(sample)
        if element is None:
            logger.warning(
                "%s: region %r is not shapes or points; using obsm['spatial'] "
                "as stored, without a transform",
                self.path,
                sample,
            )
            if self._spatial_xy is None:
                raise ValueError(f"{self.path}: no coordinates for region {sample!r}")
            return SpatialCoords(self._spatial_xy[rows], rows)
        instances = self._instances()[rows]
        xy = _element_xy(element)
        found = xy.index.get_indexer(instances)
        if (found < 0).any():
            missing = instances[found < 0][:5].tolist()
            raise ValueError(
                f"{self.path}: table rows name instances {missing} that region "
                f"{sample!r} does not contain"
            )
        local = xy.to_numpy(dtype=np.float64)[found]
        affine = _global_affine(element, self.path, sample)
        coords = local @ affine[:2, :2].T + affine[:2, 2]
        return SpatialCoords(coords.astype(np.float32), rows)

    def image(self, sample: str) -> SampleImage | None:
        """Return the tissue image for a region, reusing its multiscale levels.

        The image is ``<region>_hires_image``, ``<region>_full_image`` or
        ``<region>_lowres_image`` (as spatialdata-io names Visium images), or
        the store's only image. It is placed by its transformation to the
        global coordinate system, the system cell positions are in.
        Intrinsic image coordinates are taken as pixel edges: pixel ``i``
        spans ``[i, i + 1)``.

        Args:
            sample: A region name from ``samples``.

        Returns:
            The image, or None when no image matches the region.

        Raises:
            KeyError: If the region is unknown.
        """
        if sample not in self._regions:
            raise KeyError(f"{self.path}: no region {sample!r}")
        if sample not in self._images:
            self._images[sample] = self._read_image(sample)
        return self._images[sample]

    def _read_image(self, sample: str) -> SampleImage | None:
        images = self._image_elements
        names = [f"{sample}_{kind}_image" for kind in ("hires", "full", "lowres")]
        found = [n for n in names if n in images]
        name = found[0] if found else (next(iter(images)) if len(images) == 1 else None)
        if name is None:
            return None
        element = images[name]
        if hasattr(element, "children"):  # a multiscale DataTree
            arrays = [element[key]["image"] for key in element.children]
        else:
            arrays = [element]
        arrays.sort(key=lambda a: -int(a.sizes["x"]))
        names = [str(c) for c in arrays[0].coords["c"].values]
        base = arrays[0]
        kind: Kind = "colour" if is_colour(names, base.dtype) else "channels"
        if kind == "colour":
            arrays = [a.isel(c=slice(3)) for a in arrays]  # no transparency
        source = _xarray_reader(arrays[0], None)
        n = int(arrays[0].sizes["c"])
        parts = bands(int(base.sizes["y"]), n, kind)
        scaling = scaling_for(
            base.dtype, ((c, source(rows, ALL, c)) for rows, c in parts), n, kind
        )
        levels = [
            ImageLevel(
                int(a.sizes["y"]),
                int(a.sizes["x"]),
                _xarray_reader(a, scaling),
                (base.sizes["x"] / a.sizes["x"], base.sizes["y"] / a.sizes["y"]),
            )
            for a in arrays
        ]
        if len(levels) == 1 and max(levels[0].height, levels[0].width) > COARSEST:
            logger.warning(
                "%s: image %r has one resolution; building smaller ones in memory",
                self.path,
                name,
            )
            levels = pyramid(levels[0].height, levels[0].width, levels[0].read)
        coarsest = levels[-1].read(ALL, ALL)
        channels = describe_channels(coarsest, name_channels(names, kind), scaling)
        affine = _global_affine(element, self.path, name)
        return SampleImage(levels, affine, name, channels, kind, scaling)

    @cached_property
    def _image_elements(self) -> dict[str, Any]:
        import spatialdata as sd

        selection: Any = ("images",)
        return dict(sd.read_zarr(self.path, selection=selection).images)

    def _rows_of(self, region: str) -> np.ndarray:
        if len(self._regions) == 1 and self._region_key not in self._column_infos:
            return np.arange(self.n_obs, dtype=np.int32)
        column = self.obs_column(self._region_key)
        assert column.codes is not None
        if region not in column.categories:
            return np.zeros(0, np.int32)
        code = column.categories.index(region)
        return np.flatnonzero(column.codes == code).astype(np.int32)

    def _instances(self) -> np.ndarray:
        import anndata as ad

        return np.asarray(ad.io.read_elem(self.root["obs"][self._instance_key]))

    @cached_property
    def _elements(self) -> dict[str, Any]:
        import spatialdata as sd

        # read_zarr annotates selection as a 1-tuple, but takes any element types.
        selection: Any = ("shapes", "points")
        sdata = sd.read_zarr(self.path, selection=selection)
        found = {**dict(sdata.shapes), **dict(sdata.points)}
        return {name: found[name] for name in self._regions if name in found}


def is_spatialdata(path: Path) -> bool:
    """Tell whether a folder is a SpatialData store.

    Args:
        path: A folder.

    Returns:
        True when its root carries ``spatialdata_attrs``.
    """
    try:
        group = zarr.open_group(path, mode="r")
    except Exception:  # not a Zarr store at all
        return False
    return "spatialdata_attrs" in group.attrs


def _element_xy(element: Any) -> Any:
    """Positions of a shapes or points element as a frame with x, y columns."""
    import pandas as pd

    if hasattr(element, "geometry"):
        geometry = element.geometry
        points = (
            geometry if (geometry.geom_type == "Point").all() else geometry.centroid
        )
        return pd.DataFrame({"x": points.x, "y": points.y}, index=element.index)
    return element[["x", "y"]].compute()


def _xarray_reader(array: Any, scaling: list[Scaling] | None) -> Read:
    """Read a region of a ``(c, y, x)`` image, as it is stored."""

    def read(rows: slice, cols: slice, channels: slice = ALL) -> np.ndarray:
        region = array.isel(y=rows, x=cols, c=channels).transpose("y", "x", "c")
        return to_stored(np.asarray(region.values), scaling and scaling[channels])

    return read


def _global_affine(element: Any, path: Path, region: str) -> np.ndarray:
    from spatialdata.transformations import get_transformation

    transforms: dict[str, Any] = get_transformation(element, get_all=True)  # type: ignore[assignment]
    if GLOBAL in transforms:
        transform = transforms[GLOBAL]
    elif len(transforms) == 1:
        transform = next(iter(transforms.values()))
    else:
        raise ValueError(
            f"{path}: region {region!r} has no {GLOBAL!r} coordinate system and "
            f"several others: {sorted(transforms)}"
        )
    axes = ("x", "y")
    return np.asarray(transform.to_affine_matrix(input_axes=axes, output_axes=axes))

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
        self._shared: dict[tuple[str, str], SampleImage] = {}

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
        system = _system(element, self.path, sample)
        affine = _affine(_transforms(element)[system])
        coords = local @ affine[:2, :2].T + affine[:2, 2]
        return SpatialCoords(coords.astype(np.float32), rows)

    def _find_images(self, sample: str) -> list[str]:
        """The images in the coordinate system of a region, the default first.

        The default is ``<region>_hires_image``, ``<region>_full_image`` or
        ``<region>_lowres_image`` (as spatialdata-io names Visium images), else
        the first in the store. One named after another region is left out.
        """
        if sample not in self._regions:
            raise KeyError(f"{self.path}: no region {sample!r}")
        region = self._elements.get(sample)
        system = GLOBAL if region is None else _system(region, self.path, sample)
        found = []
        for name, element in self._image_elements.items():
            owners = [r for r in self._regions if name.startswith(f"{r}_")]
            if owners and max(owners, key=len) != sample:
                continue
            if "z" in _arrays(element)[0].dims:
                logger.warning("%s: image %r is 3D, and left out", self.path, name)
            elif system not in _transforms(element):
                logger.warning(
                    "%s: image %r is not in the coordinate system %r of region %r, "
                    "and left out",
                    self.path,
                    name,
                    system,
                    sample,
                )
            else:
                found.append(name)
        usual = [f"{sample}_{kind}_image" for kind in ("hires", "full", "lowres")]
        first = [name for name in usual if name in found]
        return first + [name for name in found if name not in first]

    def _read_image(self, sample: str, name: str) -> SampleImage:
        """Read an image, reusing its multiscale levels.

        It is placed by its transformation to the coordinate system that cell
        positions are in. Intrinsic image coordinates are taken as pixel edges:
        pixel ``i`` spans ``[i, i + 1)``. Regions share the image, when they
        have the same one.
        """
        region = self._elements.get(sample)
        system = GLOBAL if region is None else _system(region, self.path, sample)
        if (name, system) not in self._shared:
            self._shared[name, system] = self._open_image(name, system)
        return self._shared[name, system]

    def _open_image(self, name: str, system: str) -> SampleImage:
        element = self._image_elements[name]
        arrays = _arrays(element)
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
        affine = _affine(_transforms(element)[system])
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


def _arrays(image: Any) -> list[Any]:
    """The resolutions of an image, finest first."""
    if hasattr(image, "children"):  # a multiscale DataTree
        found = [image[key]["image"] for key in image.children]
    else:
        found = [image]
    return sorted(found, key=lambda a: -int(a.sizes["x"]))


def _transforms(element: Any) -> dict[str, Any]:
    """The transformation of an element to each of its coordinate systems."""
    from spatialdata.transformations import get_transformation

    found: Any = get_transformation(element, get_all=True)
    return dict(found)


def _system(element: Any, path: Path, region: str) -> str:
    """The coordinate system to show a region in: the global one, or its only one."""
    systems = _transforms(element)
    if GLOBAL in systems:
        return GLOBAL
    if len(systems) == 1:
        return next(iter(systems))
    raise ValueError(
        f"{path}: region {region!r} has no {GLOBAL!r} coordinate system and "
        f"several others: {sorted(systems)}"
    )


def _affine(transform: Any) -> np.ndarray:
    axes = ("x", "y")
    return np.asarray(transform.to_affine_matrix(input_axes=axes, output_axes=axes))

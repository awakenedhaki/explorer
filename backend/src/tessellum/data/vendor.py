"""10x Visium, Visium HD and Xenium output folders, read with spatialdata-io.

These readers need the optional extra ``readers``. A vendor folder is read
into memory by ``spatialdata-io``, written once as a SpatialData store beside
the output, and then prepared like any other SpatialData store.
"""

from __future__ import annotations

from pathlib import Path

VENDORS = ("visium", "visium_hd", "xenium")


def detect_vendor(path: Path) -> str | None:
    """Recognise a 10x output folder by its characteristic files.

    Args:
        path: Any path.

    Returns:
        ``visium``, ``visium_hd`` or ``xenium``, or ``None``.
    """
    if not path.is_dir():
        return None
    if (path / "experiment.xenium").is_file():
        return "xenium"
    if (path / "binned_outputs").is_dir():
        return "visium_hd"
    if (path / "spatial").is_dir() and any(path.glob("*filtered_feature_bc_matrix.h5")):
        return "visium"
    return None


def convert_vendor(path: Path, vendor: str, out: Path) -> Path:
    """Read a vendor folder with spatialdata-io and write it as SpatialData.

    Args:
        path: The vendor output folder.
        vendor: A name from ``VENDORS``.
        out: Where to write the SpatialData store; must not exist.

    Returns:
        ``out``.

    Raises:
        RuntimeError: If the ``readers`` extra is not installed.
    """
    try:
        import spatialdata_io
    except ImportError as error:
        raise RuntimeError(
            f"{path} is a 10x {vendor} folder; reading it needs tessellum's "
            "optional extra 'readers'; see Install in the user guide"
        ) from error
    reader = getattr(spatialdata_io, vendor)
    reader(path).write(out)
    return out

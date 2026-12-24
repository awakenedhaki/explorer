"""Fast content checksum of a dataset file or folder.

Reading a 20 GB file to hash it would take minutes, so the checksum covers the
size, the modification time and a few sampled byte ranges. It changes when a
file is edited, replaced or touched, which is what sessions and prepared
stores need to detect. It is not a proof that two files are identical.
"""

from __future__ import annotations

import hashlib
import os
from pathlib import Path

SAMPLES = 8
SAMPLE_BYTES = 64 * 1024
_METADATA_FILES = {"zarr.json", ".zattrs", ".zgroup", ".zarray", ".zmetadata"}


def fast_checksum(path: str | Path) -> str:
    """Hash a file or a folder of files quickly.

    For a file: its size, modification time and ``SAMPLES`` evenly spaced byte
    ranges of ``SAMPLE_BYTES``. For a folder: the relative path, size and
    modification time of every file, plus the full content of Zarr metadata
    files.

    Args:
        path: File or folder.

    Returns:
        Hex SHA-256 digest.
    """
    path = Path(path)
    h = hashlib.sha256()
    if path.is_file():
        _hash_file(h, path)
        return h.hexdigest()
    for root, dirs, files in os.walk(path):
        dirs.sort()
        for name in sorted(files):
            file = Path(root) / name
            stat = file.stat()
            rel = file.relative_to(path).as_posix()
            h.update(f"{rel}\0{stat.st_size}\0{stat.st_mtime_ns}\0".encode())
            if name in _METADATA_FILES:
                h.update(file.read_bytes())
    return h.hexdigest()


def _hash_file(h: hashlib._Hash, path: Path) -> None:
    stat = path.stat()
    h.update(f"{stat.st_size}\0{stat.st_mtime_ns}\0".encode())
    if stat.st_size <= SAMPLES * SAMPLE_BYTES:
        h.update(path.read_bytes())
        return
    step = (stat.st_size - SAMPLE_BYTES) // (SAMPLES - 1)
    with open(path, "rb") as f:
        for i in range(SAMPLES):
            f.seek(i * step)
            h.update(f.read(SAMPLE_BYTES))

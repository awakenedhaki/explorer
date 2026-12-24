"""Repository-level checks."""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_package_licence_matches_root_licence() -> None:
    # The wheel ships backend/LICENSE; it must stay identical to the root copy.
    root = (ROOT / "LICENSE").read_bytes()
    assert (ROOT / "backend" / "LICENSE").read_bytes() == root

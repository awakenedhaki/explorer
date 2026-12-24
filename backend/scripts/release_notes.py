"""Print the changelog section for a release tag, after checking the version.

Usage::

    python backend/scripts/release_notes.py v0.1.0
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def release_notes(tag: str, root: Path = ROOT) -> str:
    """Return the changelog section for a tag.

    Args:
        tag: The release tag, ``v`` and the version.
        root: The repository.

    Returns:
        The section's text, without its heading.

    Raises:
        ValueError: If the tag is not the package's version, or the changelog
            has no section for it.
    """
    source = (root / "backend/src/tessellum/__init__.py").read_text("utf-8")
    found = re.search(r'^__version__ = "(.+)"$', source, re.MULTILINE)
    version = found.group(1) if found else None
    if tag != f"v{version}":
        raise ValueError(f"tag {tag} does not match the package version {version}")
    for section in re.split(
        r"^## ", (root / "CHANGELOG.md").read_text("utf-8"), flags=re.M
    ):
        heading, _, body = section.partition("\n")
        if heading.startswith(f"[{version}]") and body.strip():
            return body.strip()
    raise ValueError(f"CHANGELOG.md has no section for {version}")


if __name__ == "__main__":
    try:
        sys.stdout.buffer.write((release_notes(sys.argv[1]) + "\n").encode())
    except ValueError as error:
        sys.exit(f"error: {error}")

"""Write the API schema to backend/openapi.json.

The front end generates its client from this file, so it is committed, and a
test fails when it no longer matches the code. Run after changing a route::

    uv run python backend/scripts/export_openapi.py
"""

import json
from pathlib import Path

from tessellum.server.app import openapi_schema

SCHEMA_PATH = Path(__file__).resolve().parents[1] / "openapi.json"


def render() -> str:
    """Return the schema as committed: indented JSON with a final newline.

    Returns:
        The file content.
    """
    return json.dumps(openapi_schema(), indent=2, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    SCHEMA_PATH.write_text(render(), encoding="utf-8")
    print(f"wrote {SCHEMA_PATH}")

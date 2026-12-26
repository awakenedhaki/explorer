"""Fills in the guide's pages from the code and the reading notes.

A line ``{{ parameters: qc }}`` becomes a table of the step's parameters, and
``{{ notes: qc }}`` the text of ``docs/diagnostics/qc.md``. A page therefore
cannot differ from the program.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from tessellum.workflow.registry import get_step

NOTES = Path(__file__).parent / "diagnostics"


def on_page_markdown(markdown: str, **_: Any) -> str:
    """Replace every placeholder of a page. MkDocs calls this.

    Args:
        markdown: The page's text.

    Returns:
        The text with tables and notes.
    """
    markdown = re.sub(r"\{\{ parameters: (\w+) \}\}", _parameters, markdown)
    return re.sub(r"\{\{ notes: (\w+) \}\}", _notes, markdown)


def _notes(match: re.Match[str]) -> str:
    text = (NOTES / f"{match[1]}.md").read_text("utf-8")
    body = text.split("\n", 1)[1].strip()  # without the title
    return body.replace("\n## ", "\n### ").replace("## ", "### ", 1)


def _parameters(match: re.Match[str]) -> str:
    step = get_step(match[1])
    schema = step.params.model_json_schema()
    rows = _rows(schema, schema.get("$defs", {}), "")
    if step.random:
        rows.append("| Random seed | 0 | The same seed gives the same result. |")
    return "\n".join(["| Parameter | Default | |", "| --- | --- | --- |", *rows])


def _rows(schema: dict[str, Any], models: dict[str, Any], before: str) -> list[str]:
    rows = []
    for name, field in schema["properties"].items():
        title = field.get("title", "")
        if title == name.replace("_", " ").title():  # as the interface shows it
            title = name.replace("_", " ").capitalize()
        inner = _model(field, models)
        # Not the fields of what is drawn or selected in the interface.
        nested = inner is not None and field.get("widget") is None
        value = field.get("default")
        default = "" if nested and value is not None else _default(value)
        text = " ".join(field.get("description", "").split()).replace("|", "\\|")
        rows.append(f"| {before}{title} | {default} | {text} |")
        if nested and inner is not None:
            rows += _rows(inner, models, f"{before}{title}: ")
    return rows


def _model(field: dict[str, Any], models: dict[str, Any]) -> dict[str, Any] | None:
    """Return the model a field holds, by itself, as an option or in a list."""
    for part in [field, field.get("items", {}), *field.get("anyOf", [])]:
        if "$ref" in part:
            found: dict[str, Any] = models[part["$ref"].rsplit("/", 1)[1]]
            return found
    return None


def _default(value: Any) -> str:
    if value is None or value in ("", [], {}):
        return "none"
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, list):
        return ", ".join(_default(item) for item in value)
    if isinstance(value, float):
        return f"{value:g}"
    return f"`{value}`" if isinstance(value, str) else str(value)

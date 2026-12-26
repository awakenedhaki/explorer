"""Tests that the user guide describes every step as the program has it."""

import importlib.util
from pathlib import Path
from types import ModuleType

import pytest

from tessellum.workflow.registry import steps

ROOT = Path(__file__).resolve().parents[2]
PAGES = ROOT / "docs" / "guide" / "workflow"


@pytest.fixture(scope="module")
def hooks() -> ModuleType:
    spec = importlib.util.spec_from_file_location("hooks", ROOT / "docs" / "hooks.py")
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_every_step_has_a_page_with_its_parameters_and_its_note() -> None:
    text = "\n".join(page.read_text("utf-8") for page in PAGES.glob("*.md"))
    for name in set(steps()) - {"noop", "umap_b"}:  # both UMAPs share a page
        assert f"{{{{ parameters: {name} }}}}" in text
        assert f"{{{{ notes: {name.removesuffix('_a')} }}}}" in text


def test_a_page_is_filled_in_from_the_code(hooks: ModuleType) -> None:
    text = hooks.on_page_markdown("{{ parameters: qc }}\n\n{{ notes: qc }}")
    assert "{{" not in text
    assert "| Deviations allowed | 3 |" in text
    assert "| Fixed limits: Counts min | none | Fewest counts. |" in text
    assert "| Always keep | none |" in text
    assert "\n### What it cannot tell\n" in text
    assert "Random seed" not in text
    assert "| Random seed | 0 |" in hooks.on_page_markdown("{{ parameters: umap_a }}")


def test_a_misspelt_step_stops_the_build(hooks: ModuleType) -> None:
    with pytest.raises(KeyError):
        hooks.on_page_markdown("{{ parameters: nothing }}")

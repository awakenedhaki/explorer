"""Hatch build hook: a wheel or sdist must carry the built interface."""

from pathlib import Path
from typing import Any

from hatchling.builders.hooks.plugin.interface import BuildHookInterface

INDEX = Path("src/explorer/server/static/index.html")


class CustomBuildHook(BuildHookInterface):  # type: ignore[type-arg]
    """Fail release builds whose front end has not been built."""

    def initialize(self, version: str, build_data: dict[str, Any]) -> None:
        """Check for ``index.html`` before building.

        Args:
            version: Build version; ``editable`` for development installs,
                which are allowed without a built front end.
            build_data: Hatch build data (unused).

        Raises:
            RuntimeError: When releasing without the built interface.
        """
        if version == "editable":
            return
        if not (Path(self.root) / INDEX).is_file():
            raise RuntimeError(
                f"{INDEX} is missing. Build the interface first: "
                "npm --prefix frontend ci && npm --prefix frontend run build"
            )

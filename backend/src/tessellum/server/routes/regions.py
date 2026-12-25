"""Files of regions kept with a run, and the regions a run used."""

from __future__ import annotations

from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Body, Request
from pydantic import BaseModel, Field

from tessellum.server.deps import RunDep, read
from tessellum.workflow.geojson import id_properties, parse_features, read_features

router = APIRouter()


class RegionText(BaseModel):
    """A file of regions to keep with the run."""

    name: str = Field(description="File name, ending in .geojson or .json.")
    text: str


class RegionFileInfo(BaseModel):
    """A file of regions kept with the run."""

    name: str
    features: int
    properties: list[str] = Field(description="What could name the regions.")


class RegionOutline(BaseModel):
    """A region that cells were assigned to."""

    id: str
    code: int = Field(description="Its place among the regions of every sample.")
    polygons: list[list[list[list[float]]]] = Field(
        description="As in a GeoJSON MultiPolygon, in the sample's coordinates."
    )


@router.get("/runs/{run}/region-files")
async def region_files(request: Request, run: RunDep) -> list[RegionFileInfo]:
    """The files of regions kept with the run."""
    return await read(request, lambda: [_info(path) for path in run.region_files()])


@router.post("/runs/{run}/region-files")
async def upload_regions(
    request: Request, run: RunDep, body: Annotated[RegionText, Body()]
) -> RegionFileInfo:
    """Keep a copy of a GeoJSON file with the run."""

    def save() -> RegionFileInfo:
        parse_features(body.text, body.name)
        return _info(run.save_regions(body.name, body.text))

    return await read(request, save)


@router.get("/runs/{run}/regions")
async def region_outlines(
    request: Request, run: RunDep, sample: str
) -> list[RegionOutline]:
    """The regions of one sample, as the regions step used them."""

    def outlines() -> list[RegionOutline]:
        run.record("regions")
        found = run.data("regions", "outlines")
        return [
            RegionOutline(id=region["id"], code=code, polygons=found[region["id"]])
            for code, region in enumerate(run.data("regions", "regions"))
            if region["sample"] == sample
        ]

    return await read(request, outlines)


def _info(path: Path) -> RegionFileInfo:
    features = read_features(path)
    return RegionFileInfo(
        name=path.name, features=len(features), properties=id_properties(features)
    )

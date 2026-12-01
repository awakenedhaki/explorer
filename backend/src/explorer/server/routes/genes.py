"""Gene search and expression."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from pydantic import BaseModel

from explorer.server.binary import BINARY_RESPONSE, array_response
from explorer.server.deps import DatasetDep, read

router = APIRouter()
MAX_MATCHES = 20


class GeneMatches(BaseModel):
    """Gene names matching a query: prefix matches first, then substrings."""

    query: str
    genes: list[str]


def search_genes(names: list[str], query: str, limit: int = MAX_MATCHES) -> list[str]:
    """Match gene names case-insensitively, prefixes before substrings.

    Args:
        names: Gene names in dataset order.
        query: Text to look for.
        limit: Matches returned, at most.

    Returns:
        Matching names; each group in dataset order.
    """
    needle = query.strip().lower()
    if not needle:
        return []
    lowered = [n.lower() for n in names]
    prefix = [
        n for n, low in zip(names, lowered, strict=True) if low.startswith(needle)
    ]
    if len(prefix) >= limit:
        return prefix[:limit]
    inner = [
        n
        for n, low in zip(names, lowered, strict=True)
        if needle in low and not low.startswith(needle)
    ]
    return (prefix + inner)[:limit]


@router.get("/genes")
async def genes(
    request: Request,
    query: Annotated[str, Query(description="Text to match against gene names.")] = "",
) -> GeneMatches:
    """Up to 20 gene names matching ``query``."""
    names = request.app.state.gene_names
    return GeneMatches(query=query, genes=search_genes(names, query))


@router.get("/expression/{gene}", response_class=Response, responses=BINARY_RESPONSE)
async def expression(
    gene: str,
    request: Request,
    ds: DatasetDep,
    layer: Annotated[
        str | None, Query(description="Layer; the main matrix if omitted.")
    ] = None,
) -> Response:
    """One gene's values for every cell, ``float32``, shape ``(n_obs,)``."""
    cache = request.app.state.expression_cache
    return array_response(await read(request, cache.get, ds, gene, layer), request)

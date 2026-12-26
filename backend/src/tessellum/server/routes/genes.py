"""Gene search and expression."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from pydantic import BaseModel

from tessellum.server.binary import BINARY_RESPONSE, array_response
from tessellum.server.deps import OpenDep, read

router = APIRouter()
MAX_MATCHES = 20


class Gene(BaseModel):
    """A gene's symbol, which names it in other routes, and its identifier."""

    name: str
    gene_id: str | None


class GeneMatches(BaseModel):
    """Genes matching a query: prefix matches first, then substrings."""

    query: str
    genes: list[Gene]


def search_genes(
    names: list[str],
    query: str,
    ids: list[str] | None = None,
    limit: int = MAX_MATCHES,
) -> list[int]:
    """Match genes case-insensitively, by symbol or identifier.

    A gene whose symbol or identifier starts with the query comes before one
    that only contains it.

    Args:
        names: Gene symbols in dataset order.
        query: Text to look for.
        ids: Gene identifiers in dataset order, when the dataset has them.
        limit: Matches returned, at most.

    Returns:
        Indices of matching genes; each group in dataset order.
    """
    needle = query.strip().lower()
    if not needle:
        return []
    keys: list[tuple[str, ...]] = [(n.lower(),) for n in names]
    if ids is not None:
        keys = [(n, i.lower()) for (n,), i in zip(keys, ids, strict=True)]
    prefix: list[int] = []
    inner: list[int] = []
    for index, key in enumerate(keys):
        if any(k.startswith(needle) for k in key):
            prefix.append(index)
            if len(prefix) >= limit:
                return prefix
        elif any(needle in k for k in key):
            inner.append(index)
    return (prefix + inner)[:limit]


@router.get("/genes")
async def genes(
    opened: OpenDep,
    query: Annotated[
        str, Query(description="Text to match against gene symbols and identifiers.")
    ] = "",
) -> GeneMatches:
    """Up to 20 genes matching ``query``."""
    names, ids = opened.gene_names, opened.gene_ids
    found = search_genes(names, query, ids)
    return GeneMatches(
        query=query,
        genes=[
            Gene(name=names[i], gene_id=None if ids is None else ids[i]) for i in found
        ],
    )


@router.get("/expression/{gene}", response_class=Response, responses=BINARY_RESPONSE)
async def expression(
    gene: str,
    request: Request,
    opened: OpenDep,
    layer: Annotated[
        str | None, Query(description="Layer; the main matrix if omitted.")
    ] = None,
) -> Response:
    """One gene's values for every cell, ``float32``, shape ``(n_obs,)``."""
    get, ds = opened.expression.get, opened.dataset
    return array_response(await read(request, get, ds, gene, layer), request)

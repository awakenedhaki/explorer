"""Per-cell arrays as binary HTTP responses.

The body is the array's raw little-endian bytes in C order. ``X-Dtype`` names
the element type (one of ``DTYPES``) and ``X-Shape`` the dimensions,
comma-separated. Arrays over 1 MB are gzip-compressed when the client accepts it
and that makes them smaller; so are the smaller tiles of images.
"""

from __future__ import annotations

import gzip
from typing import Any

import numpy as np
from fastapi import Request, Response

MEDIA_TYPE = "application/octet-stream"
GZIP_MIN_BYTES = 1 << 20
DTYPES = ("float32", "int32", "uint32", "uint8", "uint16")

BINARY_RESPONSE: dict[int | str, dict[str, Any]] = {
    200: {
        "content": {MEDIA_TYPE: {"schema": {"type": "string", "format": "binary"}}},
        "description": "Little-endian array; see the X-Dtype and X-Shape headers.",
        "headers": {
            "X-Dtype": {"schema": {"type": "string", "enum": list(DTYPES)}},
            "X-Shape": {"schema": {"type": "string"}},
        },
    }
}
"""OpenAPI description shared by every binary route."""


def array_response(
    array: np.ndarray,
    request: Request | None = None,
    gzip_min_bytes: int = GZIP_MIN_BYTES,
) -> Response:
    """Encode an array as a binary response.

    Args:
        array: An array of one of ``DTYPES``.
        request: The request, to see whether the client accepts gzip.
        gzip_min_bytes: Arrays up to this size are sent as they are.

    Returns:
        The response, with ``X-Dtype``, ``X-Shape`` and, when compressed,
        ``Content-Encoding: gzip``.

    Raises:
        TypeError: For any other dtype.
    """
    if array.dtype.name not in DTYPES:
        raise TypeError(f"binary responses carry {DTYPES}, not {array.dtype}")
    little = np.ascontiguousarray(array, dtype=array.dtype.newbyteorder("<"))
    body = little.tobytes()
    headers = {
        "X-Dtype": array.dtype.name,
        "X-Shape": ",".join(str(n) for n in array.shape),
        "Access-Control-Expose-Headers": "X-Dtype, X-Shape",
    }
    accepts = request is not None and "gzip" in request.headers.get(
        "accept-encoding", ""
    )
    if accepts and len(body) > gzip_min_bytes:
        smaller = gzip.compress(body, compresslevel=1)
        if len(smaller) < len(body):
            body = smaller
            headers["Content-Encoding"] = "gzip"
    return Response(body, media_type=MEDIA_TYPE, headers=headers)


def decode(body: bytes, dtype: str, shape: str) -> np.ndarray:
    """Decode a binary response body; the inverse of ``array_response``.

    Args:
        body: The (already decompressed) body.
        dtype: The ``X-Dtype`` header.
        shape: The ``X-Shape`` header.

    Returns:
        The array, in native byte order.
    """
    dims = tuple(int(n) for n in shape.split(",") if n)
    return np.frombuffer(body, dtype=np.dtype(dtype).newbyteorder("<")).reshape(dims)

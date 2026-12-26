# syntax=docker/dockerfile:1
#
# The released wheel, in an image that runs without root and on a read-only
# root filesystem. From the repository's folder, with the wheel in dist/:
#
#   docker build -f container/Dockerfile --build-arg VERSION=X.Y.Z -t tessellum:X.Y.Z .

FROM ghcr.io/astral-sh/uv:0.14.0 AS uv

FROM python:3.12-slim AS builder
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1 UV_PYTHON_DOWNLOADS=never
WORKDIR /build
# The versions the tests ran with, from the lock file. Only flowio and pims
# have no wheel; both are plain Python, so no compiler is needed.
COPY pyproject.toml uv.lock ./
COPY backend/pyproject.toml backend/
RUN uv export --frozen --package tessellum --extra readers --no-dev \
        --no-emit-workspace --quiet --output-file requirements.txt \
    && uv venv --quiet /opt/venv \
    && uv pip install --no-cache --python /opt/venv --require-hashes --no-deps \
        --only-binary :all: --no-binary flowio --no-binary pims \
        -r requirements.txt
ARG VERSION
COPY dist/tessellum-${VERSION}-py3-none-any.whl ./
# "check" fails if the wheel needs something the lock file does not have.
RUN uv pip install --no-cache --python /opt/venv --no-deps ./*.whl \
    && uv pip check --python /opt/venv

FROM python:3.12-slim
# For numba's threads: its fallback breaks when two threads use it at once.
RUN apt-get update \
    && apt-get install --yes --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 1000 --no-create-home --home-dir /tmp tessellum \
    && mkdir /data /workspace /licenses \
    && chown tessellum /workspace
COPY --from=builder /opt/venv /opt/venv
COPY LICENSE /licenses/LICENSE
RUN cp /opt/venv/lib/python3.12/site-packages/tessellum/server/static/THIRD_PARTY_NOTICES.txt /licenses/
# Compiled code is kept with the workspace: making it takes minutes, and /tmp
# is empty at every start.
ENV PATH=/opt/venv/bin:$PATH \
    HOME=/tmp \
    XDG_CACHE_HOME=/tmp/cache \
    NUMBA_CACHE_DIR=/workspace/.cache/numba \
    MPLCONFIGDIR=/tmp/mpl \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TESSELLUM_HOST=0.0.0.0 \
    TESSELLUM_DATA_DIR=/data \
    TESSELLUM_WORKSPACE=/workspace \
    TESSELLUM_CACHE_DIR=/tmp/tessellum
USER 1000
WORKDIR /workspace
VOLUME /workspace
EXPOSE 8080
HEALTHCHECK --start-period=60s CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:' + os.environ.get('TESSELLUM_PORT', '8080') + '/api/health', timeout=5)"]
ENTRYPOINT ["tessellum", "serve"]
# Last, since they differ between versions.
ARG VERSION
LABEL org.opencontainers.image.title="Tessellum" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.licenses="GPL-3.0-or-later" \
      org.opencontainers.image.source="https://github.com/awakenedhaki/explorer"

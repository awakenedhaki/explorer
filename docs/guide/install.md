# Install

Tessellum needs Python 3.12 or later on Windows, macOS or Linux, and a browser
with WebGL 2, which current versions of Chrome, Edge, Firefox and Safari have.

On a Mac it needs Apple Silicon (M1 or later). Intel Macs are not supported,
because numba, which the analysis steps use, no longer has packages for them.

## From a release

Tessellum is not on PyPI, so `pip install tessellum` does not install it.

Releases are on the project's
[GitHub releases page](https://github.com/awakenedhaki/explorer/releases). With
[uv](https://docs.astral.sh/uv/), one command installs the `tessellum` command:

```sh
uv tool install https://github.com/awakenedhaki/explorer/releases/download/v0.1.0/tessellum-0.1.0-py3-none-any.whl
```

Without uv, give the same address to `pip install` in a virtual environment.

## From source

You need [uv](https://docs.astral.sh/uv/) and
[Node.js](https://nodejs.org/) 22. In a copy of the repository:

```sh
export IBM_TELEMETRY_DISABLED=true   # Carbon's packages report installs otherwise
uv sync
npm --prefix frontend ci
npm --prefix frontend run build
uv run tessellum --version
```

In PowerShell, write the first line as `$env:IBM_TELEMETRY_DISABLED = "true"`.

The other pages write commands as `tessellum …`. From a source copy, put
`uv run` in front.

## 10x output folders

Reading Visium, Visium HD and Xenium output folders directly needs an optional
extra, `readers`. AnnData and SpatialData files do not need it.

```sh
uv tool install "tessellum[readers] @ https://github.com/awakenedhaki/explorer/releases/download/v0.1.0/tessellum-0.1.0-py3-none-any.whl"
```

From source, use `uv sync --all-packages --extra readers`.

# Install

Tessellum needs Python 3.12 or later on Windows, macOS or Linux, and a browser
with WebGL 2, which current versions of Chrome, Edge, Firefox and Safari have.

!!! note
    Version 0.1.0 has not been released yet. Tessellum is not published on
    PyPI, so `pip install tessellum` does not install it.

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
uv sync --extra readers
```

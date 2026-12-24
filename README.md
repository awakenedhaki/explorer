# Explorer

A local-first explorer and guided analysis workflow for single-cell and
spatial transcriptomics data. One Python backend and one web interface, run on
your own machine. Source data is never written.

`explorer` is a placeholder for the package and command name until a name is
chosen.

![The interface: an embedding beside the tissue positions of the same cells](docs/guide/images/interface.png)

**Status:** the explorer works from source and will be released as version
0.1.0. Version 0.2.0 adds the analysis workflow.

## Quick start

Until the first release, run it from a copy of this repository. This needs
[uv](https://docs.astral.sh/uv/) and Node.js 22.

```sh
export IBM_TELEMETRY_DISABLED=true   # Carbon's packages report installs otherwise
uv sync
npm --prefix frontend ci
npm --prefix frontend run build
uv run explorer prepare my_data.h5ad           # writes my_data.explorer.zarr
uv run explorer launch my_data.explorer.zarr   # opens your browser
```

It reads AnnData (`.h5ad`, `.zarr`) and SpatialData (`.zarr`) files. The
[user guide](docs/guide/index.md) covers preparing data, the interface,
selections, sessions and export, and converting objects from R.

## Development

Requires [uv](https://docs.astral.sh/uv/).

```sh
uv sync
export IBM_TELEMETRY_DISABLED=true   # Carbon's packages report installs otherwise
npm --prefix frontend ci
npm --prefix frontend run build      # the interface, into the package
uv run explorer launch benchmarks/fixtures/small.h5ad
uv run pytest
```

For front-end work, run the backend in dev mode and Vite beside it:

```sh
EXPLORER_DEV_TOKEN=dev uv run explorer launch benchmarks/fixtures/small.h5ad --dev --port 8799
npm --prefix frontend run dev        # then open the printed address with ?token=dev
```

See [CLAUDE.md](CLAUDE.md) for conventions, [docs/phase-1-brief.md](docs/phase-1-brief.md)
for the current plan, and [docs/specs/](docs/specs/) for the step-by-step specs.
`uv run --group docs mkdocs serve` shows the user guide as it is edited.

## Licence

GPL-3.0-or-later. See [LICENSE](LICENSE). The built interface includes
`THIRD_PARTY_NOTICES.txt`, with the licences of the packages bundled into it.

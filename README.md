# Explorer

A local-first explorer and guided analysis workflow for single-cell and
spatial transcriptomics data. One Python backend and one web interface, run on
your own machine. Source data is never written.

`explorer` is a placeholder for the package and command name until a name is
chosen.

**Status:** early development. Nothing here is usable yet. Version 0.1.0 will
be the explorer; 0.2.0 adds the analysis workflow.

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

## Licence

GPL-3.0-or-later. See [LICENSE](LICENSE).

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
uv run explorer --version
uv run pytest
```

See [CLAUDE.md](CLAUDE.md) for conventions, [docs/phase-1-brief.md](docs/phase-1-brief.md)
for the current plan, and [docs/specs/](docs/specs/) for the step-by-step specs.

## Licence

GPL-3.0-or-later. See [LICENSE](LICENSE).

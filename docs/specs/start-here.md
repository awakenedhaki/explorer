# Tessellum implementation specs for Claude Code

Nov 15, 2026 · @Rodrigo

## How to use these specs

Each phase tab is a self-contained brief for Claude Code: one entry per step, one branch per step, 93 steps in all. The requirement IDs (such as P1-F7 or WF-F6) refer to the [project and software requirements](https://claude.ai/artifact/DhPMHG6UMekmF1SGqev2gK).

| Tab | Delivers | Steps |
| --- | --- | --- |
| Phase 1A | Explorer package, version 0.1.0 | P1-01 to P1-15 |
| Phase 1B | Analysis workflow in the same package, version 0.2.0 | P1B-01 to P1B-15 |
| Phase 1C (draft) | Image channels, stain views and landmark files, part of version 1.0.0 | P1C-01 to P1C-08 |
| Phase 1D (draft) | Desktop workbench, more choices and diagnostics in the workflow, and transcripts | P1D-01 to P1D-18 |
| Phase 1E | The new interface: workflow and exploration as two places | P1E-01 to P1E-26 |
| Phase 2 | Container image for server and cluster | P2-01 to P2-04 |
| Phase 3 | Electron desktop wrapper, version 1.0.0 | P3-01 to P3-07 |

Every step entry has the same four parts: **Goal**, **Build** (files, functions and behaviour), **Tests**, and **Done when**.

1. Export each tab as Markdown and commit the files under `docs/specs/` during step P1-01. Claude Code then reads them from the repository.
2. For each step, start a fresh Claude Code session and paste the prompt template at the bottom of this tab with the step ID filled in.
3. Claude Code creates the branch, implements the step, and opens a pull request that reports each **Done when** check.
4. You review, merge to `main`, and move to the next step.
5. If a step changes a requirement, the spec file in `docs/specs/` is edited in the same pull request.

## Fixed decisions

These apply to every step. Claude Code should not revisit them without asking.

| Topic | Decision |
| --- | --- |
| Licence | GPL-3.0-or-later. `LICENSE` at the root; SPDX identifier in `pyproject.toml` and `package.json` |
| Package name | `tessellum`, provisional, for the distribution, import name and command |
| Python | 3.12 or later, standard build. `uv` for environments and locking; `hatchling` as build backend |
| Backend libraries | `anndata`, `zarr`, `numpy`, `scipy`, `pandas`, `fastapi`, `uvicorn`, `typer`, `platformdirs`, `shapely` (from P1-10), `pillow` (from P1-12) |
| Added in Phase 1B | `scanpy`, `scikit-learn`, `python-igraph` (its built-in Leiden and Louvain), `numba`, `pydeseq2`, `tifffile`; `celltypist` as the optional extra `celltypist` |
| Spatial libraries | `spatialdata` in the core; `spatialdata-io` as the optional extra `readers` |
| Front end | Current Node LTS, React, TypeScript in strict mode, Vite, deck.gl, `@carbon/react`, Zustand for state |
| Tests | `pytest` and `hypothesis` for Python; Vitest for units; Playwright for end-to-end |
| Lint and format | `ruff` (lint and format, Google docstring convention), `mypy` on the backend, ESLint and Prettier on the front end |
| Versions | Take the latest stable release of each dependency at P1-01, pin through lock files, and upgrade only in a dedicated pull request |
| Wire format | Per-cell arrays as little-endian raw bytes, `application/octet-stream`, with dtype and length in response headers. JSON for metadata only |
| Continuous integration | GitHub Actions on `ubuntu-latest`, `macos-latest` and `windows-latest` |

Repository layout:

```text
backend/            Python package (src layout) and tests
  src/tessellum/
  tests/
frontend/           React interface and tests
benchmarks/         fixture generators, benchmark scripts, reports
docs/               user guide, specs/, decisions/
container/          Phase 2
desktop/            Phase 3
CLAUDE.md
LICENSE
```

## CLAUDE.md

Commit this file at the repository root in step P1-01. Claude Code reads it at the start of every session.

```markdown
# Project conventions

## What this is
A local-first explorer and guided analysis workflow for single-cell and
spatial transcriptomics data. One Python backend and one React interface,
delivered as a Python package, a container image and an Electron app.
Specs live in docs/specs/. Requirements live in docs/requirements.md.

## Working rules
- One step per branch, named as in the spec (for example p1/03-data-layer).
- Branch from an up-to-date main. Never commit to main directly.
- Implement only the step named in the prompt. Note out-of-scope ideas in
  the pull request description; do not build them.
- Open a pull request; never merge it. The maintainer merges.
- If the spec is ambiguous or seems wrong, stop and ask before coding.
- Split a step that passes about 600 hand-written changed lines and say so.

## Scientific rules (do not relax)
- Never modify a source dataset. Write only to the cache, the analysis
  store, or a path the user chose.
- Every number shown must be traceable to the source or to a recorded step.
- No p-values for cluster markers. Effect sizes only.
- Differential expression between conditions is pseudobulk by sample.
  A condition with one sample is not tested.
- Diagnostic flags advise; they never block and never claim validity.
- Every workflow parameter is visible, editable and recorded.
- Fixed seeds wherever randomness is used; record the seed.

## Python
- Python 3.12+, src layout under backend/src/tessellum.
- PEP 8 via ruff format and ruff check. Google-style docstrings on all
  public functions, with Args, Returns and Raises.
- Type hints on all function signatures; mypy must pass.
- Lean code: small functions, no speculative abstractions, no class where
  a function will do. This is analysis software, not a framework.
- Never load a full expression matrix into memory. Read lazily, by chunk.
- No network access at run time, except a download the user starts.

## Front end
- TypeScript strict mode. Function components and hooks only.
- Carbon components for all controls; deck.gl for all WebGL layers.
- The API client is generated from backend/openapi.json. Do not hand-write
  fetch calls.
- Per-cell data arrives as typed arrays. Never parse per-cell JSON.
- Keyboard access and WCAG 2.2 AA contrast for every control.

## Tests
- Tests ship in the same branch as the code they cover.
- Backend: pytest. Compare values with direct anndata or scanpy calls on
  the fixtures in benchmarks/fixtures.
- Front end: Vitest for logic, Playwright for end-to-end against a real
  backend and the small fixture.
- Interface steps attach screenshots to the pull request. Steps that touch
  speed attach benchmark numbers.

## Commands
- uv sync                      install backend dependencies
- uv run pytest                backend tests
- uv run ruff check . && uv run ruff format --check .
- uv run mypy backend/src
- npm --prefix frontend ci     install front-end dependencies
- npm --prefix frontend test   unit tests
- npm --prefix frontend run e2e
- npm --prefix frontend run build

## Pull request description
List: step ID, requirement IDs covered, each Done-when check with its
result, new dependencies with a one-line reason, and anything left open.
```

## Prompt template for each step

Paste this into a fresh Claude Code session, replacing the three values in angle brackets.

```text
Implement step <STEP ID> from docs/specs/<PHASE FILE>.md.

Before writing code:
1. Read CLAUDE.md, the step's entry in the spec, and the context section
   at the top of that spec file.
2. Check that every step this one depends on is merged to main.
3. Tell me your plan in a short list, and any question the spec leaves open.
   Wait for my reply.

Then:
4. Create the branch <BRANCH NAME> from an up-to-date main.
5. Implement only this step, with its tests.
6. Run the full test, lint and type-check commands from CLAUDE.md.
7. Open a pull request using the description format in CLAUDE.md.
   Report each Done-when check as passed or failed, with evidence.

Do not merge. Do not start the next step.
```

For steps marked high-risk, open a second fresh session after the pull request exists and ask it to review the pull request against the spec entry before you merge.

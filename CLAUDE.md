# Project conventions

## What this is
A local-first explorer and guided analysis workflow for single-cell and
spatial transcriptomics data. One Python backend and one React interface,
delivered as a Python package, a container image and an Electron app.
Specs live in docs/specs/. Requirements live in docs/requirements.md.
The Phase 1 brief, docs/phase-1-brief.md, groups the Phase 1 steps into work
packages and overrides the specs where they disagree.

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
- Carbon components for all controls; deck.gl for all WebGL layers. The two
  exceptions are the colour wheel (components/ColourWheel.tsx) and the divider
  between panels (components/Divider.tsx): Carbon has neither.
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
- uv run python benchmarks/make_fixtures.py          regenerate committed fixtures
- uv run python benchmarks/make_fixtures.py --check  verify fixture checksums
- uv run python benchmarks/make_fixtures.py --size large   1M-cell fixture (16 GB)
- uv run python benchmarks/run.py --size small       speed targets S1 to S4
- uv run python benchmarks/run.py --size medium --workflow   the workflow, S11
- uv run python benchmarks/guard.py [--update]       backend speed against the baseline
- uv run python backend/scripts/export_openapi.py    after changing a route
- npm --prefix frontend ci     install front-end dependencies (set
  IBM_TELEMETRY_DISABLED=true: Carbon reports installs otherwise)
- npm --prefix frontend run gen:api   after backend/openapi.json changes
- npm --prefix frontend run lint && npm --prefix frontend run typecheck
- npm --prefix frontend test   unit tests
- npm --prefix frontend run e2e
- npm --prefix frontend run build
- container/smoke.sh <image> [--all-steps]           check a built container image
- uv run --group docs mkdocs build --strict           user guide, with link check

## Releasing (the maintainer does this)
- Set __version__, rename the changelog's Unreleased section to
  "[x.y.z] - date", merge, then push the tag vx.y.z on main.

## Pull request description
List: step ID, requirement IDs covered, each Done-when check with its
result, new dependencies with a one-line reason, and anything left open.

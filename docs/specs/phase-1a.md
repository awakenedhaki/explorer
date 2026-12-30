# Phase 1A: explorer package

## Context for every Phase 1A step

Phase 1A builds a Python package whose `tessellum launch <path>` command starts a local server and opens a browser interface for exploring processed single-cell and spatial data. It ends with version 0.1.0, released on GitHub. It runs no analysis pipeline; that is Phase 1B.

### Targets on the reference laptop (16 GB RAM, 8 cores, integrated graphics)

- First view of a 1-million-cell prepared dataset within 10 s.
- Pan and zoom at 30 frames per second with 1 million points.
- Recolour by a gene in under 1 s at the 95th percentile.
- Backend memory under 4 GB.

### Backend modules

```text
backend/src/tessellum/
  cli.py                 Typer app: launch, prepare, info
  data/dataset.py        Dataset protocol and open_dataset(path)
  data/anndata_reader.py lazy reader for .h5ad and AnnData .zarr
  data/spatial_reader.py lazy reader for SpatialData .zarr
  data/store.py          read and write the prepared store
  data/checksum.py       fast content checksum of a dataset
  server/app.py          create_app(dataset, token) -> FastAPI
  server/binary.py       ndarray -> octet-stream response
  server/routes/         one module per endpoint group
  server/static/         built front end (copied at build time)
  summaries.py           composition, expression summaries, ranking
  session.py             session file schema, load and save
```

### The dataset interface

Every reader implements this protocol, and the server depends only on it. Arrays are `float32` or `int32`, in the dataset's cell order.

```python
class Dataset(Protocol):
    n_obs: int
    n_vars: int

    def checksum(self) -> str: ...
    def obs_names(self) -> np.ndarray: ...              # cell IDs, used in tooltips and exports
    def obs_columns(self) -> list[ColumnInfo]: ...
    def obs_column(self, name: str) -> Column: ...
    def var_names(self) -> np.ndarray: ...
    def embeddings(self) -> list[str]: ...
    def embedding(self, name: str) -> np.ndarray: ...   # (n_obs, 2)
    def samples(self) -> list[str]: ...
    def spatial(self, sample: str) -> SpatialCoords: ...
    def expression(self, gene: str, layer: str | None = None) -> np.ndarray: ...
    def image(self, sample: str) -> ImagePyramid | None: ...
```

`Column` holds either `float32` values or `int32` codes with a list of categories. `SpatialCoords` holds the `(n, 2)` coordinates and the cell indices they belong to.

### The prepared store

`tessellum prepare` writes this Zarr directory. Expression is stored column-compressed so one gene is one contiguous read.

```text
<name>.tessellum.zarr/
  manifest.json      schema version, source path and checksum, package version
  obs/_index         cell IDs
  obs/<key>          values, or codes plus categories
  var/names
  var/gene_ids       when present in the source
  X/indptr           int64, length n_vars + 1
  X/indices          uint32 cell indices, chunked
  X/data             float32 values, chunked
  coords/<key>       float32 (n_obs, 2) per embedding
  spatial/<key>/     coords and cell indices
  lod/order          uint32 seeded permutation of cells for subsampling
  images/<sample>/   multiscale pyramid (added in P1-12)
```

Columns, embeddings and samples are stored under numbered keys, because their names may hold characters Zarr paths cannot; `manifest.json` maps each name to its key (P1-04).

### HTTP interface

All routes sit under `/api` and require the header `Authorization: Bearer <token>`. `launch` opens `http://127.0.0.1:<port>/?token=<token>`; the front end removes it from the address bar. On `localhost`, `127.0.0.1` or `[::1]`, and not under a path prefix, it keeps it in the tab's `sessionStorage`, so that a reload works, and drops it when a request is refused; elsewhere it keeps it in memory only (P1E-01).

| Route | Returns |
| --- | --- |
| `GET /api/health` | Status and package version (no token needed) |
| `GET /api/dataset` | Counts, columns, embeddings, samples, layers, checksum |
| `GET /api/obs/{name}` | Binary column; categories, with cell counts per category and missing, in `GET /api/obs/{name}/categories` |
| `GET /api/embeddings/{name}` | Binary `float32` coordinates |
| `GET /api/spatial/{sample}` | Binary `float32` coordinates; cell indices in `GET /api/spatial/{sample}/indices` (one array per response, P1-05) |
| `GET /api/lod` | Every cell in a seeded random order, for overviews (P1-14) |
| `GET /api/cells/{index}` | One cell's name, for tooltips (P1-07) |
| `GET /api/genes?query=` | Up to 20 matching genes, each `{name, gene_id}` |
| `GET /api/expression/{gene}` | Binary `float32` vector |
| `POST /api/summaries/composition` | Counts per category for a selection |
| `POST /api/summaries/expression` | Per-group statistics for a gene list |
| `POST /api/summaries/rank` | Exploratory ranking between two selections |
| `GET /api/images/{sample}/{level}/{x}/{y}` | One image tile |
| `GET` and `PUT /api/session` | The session file |
| `POST /api/export/cells` and `/annotations` | Selection sets as CSV (P1-13) |

Selections travel in request bodies as `uint32` index arrays.

### Front-end modules

```text
frontend/src/
  api/          client generated from backend/openapi.json
  state/        Zustand stores: dataset, colouring, selection, session
  views/        EmbeddingView.tsx, SpatialView.tsx, SummaryPanel.tsx
  components/   Carbon-based controls: ColumnPicker, GeneSearch, Legend
  lib/          colour scales, lasso geometry, typed-array helpers
```

## Steps P1-01 to P1-05: foundations

### P1-01 Repository scaffold

Branch `p1/01-repo-scaffold`. Depends on nothing.

**Goal.** An empty but fully wired repository in which every later step only adds code.

**Build.**

- The folder layout from the Start here tab, `LICENSE` (GPL-3.0-or-later), `README.md`, `CHANGELOG.md`, `CLAUDE.md`.
- `backend/pyproject.toml`: `hatchling`, src layout, console script `tessellum = tessellum.cli:app`, dependency groups `dev` and extras `readers`.
- `ruff` configured for PEP 8, import sorting and the Google docstring convention; `mypy` in strict mode for `backend/src`.
- `tessellum/__init__.py` with `__version__`, and `cli.py` with a Typer app whose only command is `--version`.
- `.github/workflows/test.yml`: matrix of three operating systems and Python 3.12 and 3.13 (pull requests leave out macOS with 3.13, because GitHub has few Macs; `main` and releases test it); runs lint, type check and `pytest`.
- `.pre-commit-config.yaml` running `ruff`.
- `docs/specs/` holding the exported spec tabs, and `docs/requirements.md`.

**Tests.** One test that `tessellum --version` prints the package version.

**Done when.** The workflow passes on all three operating systems, and `uv sync && uv run tessellum --version` works from a clean clone.

### P1-02 Fixtures and benchmark harness

Branch `p1/02-fixtures-benchmarks`. Depends on P1-01.

**Goal.** Reproducible test data at two sizes, and a harness that measures the four speed targets.

**Build.**

- `benchmarks/make_fixtures.py` with `make_single_cell(n_obs, n_vars, seed)` and `make_spatial(n_obs, n_samples, kind, seed)`, where `kind` is `spots`, `bins` or `cells`.
- Counts drawn from a negative binomial with cluster structure, stored sparse. Metadata: `sample`, `condition`, `cluster` (categorical), `n_counts` (continuous). Embeddings `X_umap` and `X_pca`. Spatial coordinates per sample.
- Every fixture feature a later step needs is built here, so no later branch reopens the generator (Phase 1 brief, WP1): clusters as separated discs in `X_umap` (P1-10); 6 samples in 2 conditions with planted differences in one cluster (P1B-11); an asymmetric L of spots (P1-09); spot images with a bright dot at every spot, one of them rotated (P1-12); a tissue microarray with its GeoJSON and core map (P1B-12); a non-integer `normalised` layer (P1B-04); mitochondrial and ribosomal genes and planted low-quality cells (P1B-04, P1B-05); Visium-like spots, Visium HD-like bins and imaging-like cells.
- Sizes `medium` (100 thousand cells, for P1B-15) and `xlarge` (5 million, for P1-14) are also generated on demand.
- Sizes: `small` (10 thousand cells, 2 thousand genes) committed to the repository; `large` (1 million cells, 20 thousand genes) generated on demand and never committed.
- `benchmarks/run.py` with one function per target S1 to S4. Each returns a number and writes a row to `benchmarks/reports/<date>.json`. Front-end timings are stubs until P1-07.
- A pytest fixture `small_dataset_path` in `backend/tests/conftest.py`.

**Tests.** Generating twice with the same seed gives identical checksums. The small fixture opens with `anndata.read_h5ad`.

**Done when.** Fixtures are reproducible by checksum, and `uv run python benchmarks/run.py --size small` completes and writes a report.

### P1-03 Data layer (high-risk)

Branch `p1/03-data-layer`. Depends on P1-02. Covers P1-F1, P1-F2.

**Goal.** Lazy, read-only access to AnnData and SpatialData through the `Dataset` protocol.

**Build.**

- `data/dataset.py`: the protocol (plus `gene_ids()`, `layers()` and `close()`, added in P1-03 and P1-04), the dataclasses `ColumnInfo`, `Column`, `SpatialCoords`, and `open_dataset(path)` that picks a reader from the path and its contents.
- `data/anndata_reader.py`: open `.h5ad` in backed mode and AnnData `.zarr` lazily. `expression(gene)` reads one column: directly for CSC and dense, and through a row-chunked scan for CSR, with a logged warning that `prepare` will make it fast.
- `data/spatial_reader.py`: open a SpatialData store, take the annotating table as the cell table, and derive coordinates from shape centroids or points, with transforms to the global coordinate system applied.
- Categorical columns become `int32` codes; missing values become `-1` for codes and `NaN` for floats. Strings with more than 1,000 distinct values are reported as unsupported for colouring.
- `data/checksum.py`: hash of file size, modification time and sampled byte ranges, so it is fast on large files.
- Open files read-only. No method writes.

**Tests.** For every protocol method, compare with a direct `anndata` read on the small fixture, for `.h5ad` (CSR and CSC) and `.zarr`. Property test with `hypothesis` on random genes. Memory test: peak resident memory when opening the large fixture and reading 20 genes stays under 4 GB (marked slow).

**Done when.** All values equal direct reads; the memory test passes; no code path loads the full matrix.

### P1-04 Prepare and info commands (high-risk)

Branch `p1/04-prepare-command`. Depends on P1-03. Covers P1-F3, P1-F4, P1-F6.

**Goal.** Convert any supported input into the prepared store, and describe a dataset from the command line.

**Build.**

- `data/store.py`: `write_store(dataset, out_path, layer=None, chunk_mb=64)` and `class PreparedStore` implementing `Dataset`.
- Conversion to column-compressed form in bounded memory: one pass to count entries per gene, then one pass per block of genes (up to about 2 GB of values) that gathers that block's `indices` and `data` in cell order and writes them contiguously. Filling the whole matrix by row chunk would scatter writes across every Zarr chunk; spilling to temporary files would need about three times the source's size in free disk. Column-compressed sources are copied directly.
- `lod/order`: a permutation from `numpy.random.default_rng(0)`.
- `manifest.json` with schema version 1, source path, source checksum, package version and creation time.
- `tessellum prepare <input> [--out PATH] [--layer NAME]`. Default output sits next to the input with the suffix `.tessellum.zarr`. Refuse to overwrite without `--force`. Refuse an output path inside the input.
- With the `readers` extra: accept a 10x Visium, Visium HD or Xenium output folder, read it with `spatialdata-io`, then write the store.
- `tessellum info <path>`: counts, columns with type, embeddings, samples, layers, and whether the path is a prepared store.
- `open_dataset` returns a `PreparedStore` when the manifest is present.

**Tests.** Round trip on the small fixture: every protocol method on the store equals the source reader. Source checksum is unchanged after `prepare`. Overwrite and nested-path refusals. One recorded miniature fixture per vendor format, skipped when the extra is absent.

**Done when.** Round-trip values are equal, the source is untouched, and preparing the large fixture stays under 8 GB of memory.

### P1-05 Server and launch command

Branch `p1/05-api-server`. Depends on P1-04. Covers P1-F5, P1-N2, P1-N3, P1-N8, P1-N9.

**Goal.** The HTTP interface over a dataset, and the command that starts it.

**Build.**

- `server/app.py`: `create_app(dataset, token)`; a dependency that checks the bearer token on every `/api` route except health.
- `server/binary.py`: `array_response(arr)` returning little-endian bytes with headers `X-Dtype`, `X-Shape`; gzip only when the client accepts it and the array exceeds 1 MB.
- Routes for health, dataset, obs, categories, embeddings, spatial, genes and expression, as in the context table. Summary, image and session routes arrive in later steps.
- Blocking reads run in a thread pool through `run_in_threadpool`; a request whose client disconnects is abandoned.
- A small in-memory least-recently-used cache of the last 32 expression vectors.
- `tessellum launch <path> [--port N] [--no-browser]`: pick a free port, create a token with `secrets.token_urlsafe`, bind `127.0.0.1`, open the browser.
- `scripts/export_openapi.py` writing `backend/openapi.json`; a test fails if the committed file is stale.
- Errors return JSON with `detail` naming the file and the problem.

**Tests.** Contract tests with FastAPI's test client: status codes, headers, and decoded arrays equal to the data layer. Requests without or with a wrong token get 401. The server refuses to bind a non-loopback address in this phase.

**Done when.** Contract tests pass, the schema is committed, and benchmark S3's backend part (expression read) is recorded.

## Steps P1-06 to P1-10: interface and views

### P1-06 Front-end scaffold

Branch `p1/06-frontend-scaffold`. Depends on P1-05. Covers P1-N7, P1-N13.

**Goal.** The React app shell, served by `tessellum launch` and talking to the backend only through a generated client.

**Build.**

- `frontend/` from Vite's React and TypeScript template, strict mode, ESLint and Prettier.
- `@carbon/react` with the `g10` theme, switching to `g100` when the system prefers dark.
- Layout: a header with dataset name and cell count; a left panel for controls; a main area split into two view panes; a right panel for summaries. Side panels collapse.
- A dataset summary panel showing counts, columns, embeddings and samples from `GET /api/dataset`.
- `npm run gen:api` runs `openapi-typescript` on `backend/openapi.json` into `src/api/schema.ts`. `src/api/client.ts` wraps `openapi-fetch`, adds the bearer token, and decodes binary responses into typed arrays using the `X-Dtype` and `X-Shape` headers.
- Token handling: read `token` from the URL on load, keep it in memory (and in `sessionStorage` where P1E-01 allows), and remove it from the address bar with `history.replaceState`.
- Relative paths everywhere: Vite `base: './'`, and the API base taken from `new URL('api/', document.baseURI)`. This lets the app run under a path prefix, which Phase 2 needs.
- Build output goes to `backend/src/tessellum/server/static/` (git-ignored). The server serves it at `/`, with `index.html` as fallback. Hatch includes it in the wheel and sdist, and the build fails if `index.html` is missing.
- Dev mode: `tessellum launch <path> --dev` uses a fixed token from `TESSELLUM_DEV_TOKEN` and opens no browser; the Vite dev server proxies `/api` to it.
- A test hook `window.__tessellum` exposing app state, compiled in only when the build mode is `e2e`.
- Continuous integration: a front-end job runs lint, type check, unit tests and build, and passes the built assets to the Python jobs.
- Playwright starts `tessellum launch benchmarks/fixtures/small.h5ad --no-browser --port 8799` with a fixed token as its web server.
- As built (P1-06): Playwright starts `tessellum launch benchmarks/fixtures/small.h5ad --dev --port 8799`, the same thing through dev mode's fixed token. The client's base is the page's directory, `new URL('.', document.baseURI)`, because the generated paths already begin with `/api/`. Carbon's styles are compiled from Sass so IBM Plex is bundled from `@ibm/plex`; the prebuilt CSS loads it from IBM's CDN. TypeScript is 5.9, the newest that typescript-eslint and openapi-typescript support.

**Tests.** Vitest: binary decoding for every dtype; token removal. Playwright: the page loads and shows the small fixture's cell count with no console errors; an `@axe-core/playwright` scan reports no serious accessibility violations.

**Done when.** `tessellum launch` from a wheel built in CI shows the summary on all three operating systems, and the smoke and accessibility tests pass.

### P1-07 Embedding view

Branch `p1/07-embedding-view`. Depends on P1-06. Covers P1-F7 and the categorical part of P1-F9.

**Goal.** A WebGL scatter of any stored embedding that stays smooth at 1 million points.

**Build.**

- `views/EmbeddingView.tsx`: deck.gl with an `OrthographicView` (`flipY: false`, so y points up as in scanpy plots) and one `ScatterplotLayer` fed binary attributes: `getPosition` from the coordinate `Float32Array`, `getFillColor` from an RGBA `Uint8Array`, `radiusUnits: 'pixels'`.
- Embedding picker (Carbon `Dropdown`), fit to bounds on load, and a reset-view button.
- Point size and opacity sliders.
- `lib/palettes.ts`: categorical palette whose first 8 colours are Okabe–Ito, then a fixed list to 24, then repeating with a visible warning. Missing values (`-1`) are grey. As built (P1-07): colours 9 to 24 are Paul Tol's muted and light schemes, and the dark theme draws Okabe–Ito's black as white, which is otherwise invisible on it (owner to confirm).
- Colour buffers are computed in a Web Worker (`workers/colour.worker.ts`) and transferred, never copied.
- `components/Legend.tsx`: each category with colour and count; clicking hides or shows it (alpha 0 for now; real filtering arrives in P1-10).
- Hover tooltip through deck.gl picking: cell name, index and the coloured value.
- `frontend/e2e/bench.spec.ts`: measures S1 (open to first frame) and S2 (frames per second during a scripted 5-second pan) and writes them to the benchmark report.

**Tests.** Vitest: palette mapping and missing values. Playwright: legend counts equal the backend's category counts; a screenshot of the small fixture coloured by `cluster` matches a baseline generated in CI for each operating system (WebGL output differs by renderer, so baselines are per platform).

**Done when.** S2 is met on the large fixture on the reference laptop, with numbers attached to the pull request, and the screenshot test passes.

### P1-08 Expression colouring

Branch `p1/08-expression-colouring`. Depends on P1-07. Covers P1-F9 and P1-F10.

**Goal.** Colour by any gene or continuous column in under a second at 1 million cells.

**Build.**

- Backend: `GET /api/genes?query=` matches symbols and, when `var` has a `gene_ids` column, identifiers too; case-insensitive; prefix matches first, then substring matches. As built (P1-08): each match is `{name, gene_id}` (the identifier null when there is none), and a gene whose symbol or identifier starts with the query counts as a prefix match.
- `components/GeneSearch.tsx`: Carbon `ComboBox` with a 150 ms debounce.
- `lib/colourmaps.ts`: 256-entry lookup tables for viridis (default), cividis and magma.
- Range: default minimum to 99th percentile, computed in the worker; editable minimum and maximum; values above the maximum are clamped and the legend shows "≥". As built (P1-08): the percentile is numpy's default (linear interpolation) over non-missing values; when it is no larger than the minimum, as for a gene detected in under 1% of cells, the maximum is used. A layer picker appears when the dataset has layers, so the legend's layer can be chosen. The step is split over two pull requests because it passed 600 hand-written lines: colour logic and state, then controls and browser tests.
- A "zeros in grey" toggle, on by default for genes.
- Draw order: points are drawn in ascending value so high values are not hidden. The worker returns a permutation and gathers positions and colours into reordered buffers; picking maps back through the permutation. As built (P1-08): the order is a stable counting sort on the colour entry (missing, then grey zeros, then the 256 colours), linear in the number of cells. Cells sharing an entry share a colour, so the order among them cannot be seen.
- Continuous legend: colour bar with minimum, maximum and the source (gene and layer, or column).
- A front-end cache of the last 8 expression vectors.

**Tests.** Vitest: percentile, colour mapping, permutation and its inverse. Playwright: colour the small fixture by a gene, move to a known cell index through the test hook, and check the tooltip value equals `/api/expression` at that index. Benchmark: S3 from gene choice to rendered frame.

**Done when.** S3 is met on the large prepared fixture and the value test passes.

### P1-09 Spatial view

Branch `p1/09-spatial-view`. Depends on P1-07; can run in parallel with P1-08. Covers P1-F8.

**Goal.** Cells, spots or bins drawn in tissue coordinates, sharing colours with the embedding view.

**Build.**

- Backend: `GET /api/spatial/{sample}/info` returning kind (`spots`, `bins` or `cells`), bounds, units and a suggested point radius. The radius comes from Visium scale factors when present, otherwise half the median nearest-neighbour distance from `scipy.spatial.cKDTree` on up to 10,000 points. As built (P1-09): the `Dataset` protocol gains `scalefactors(sample)`, read from `uns["spatial"][sample]["scalefactors"]` (or the only entry, for one sample) and copied into the prepared store's manifest. `bin_size_um` marks bins (radius half the measured pitch), else `spot_diameter_fullres` marks spots (radius half the diameter), else cells. Micrometres per unit come from `microns_per_pixel`, else 55 µm over the spot diameter, else `bin_size_um` over the pitch; otherwise units are unknown. The response also carries `n` and `microns_per_unit`.
- `views/SpatialView.tsx`: a second deck.gl instance with `OrthographicView({flipY: true})`, so tissue appears as in its image (y pointing down).
- Sample selector (Carbon `Dropdown`).
- Points sized in data units (`radiusUnits: 'common'`). Bins are drawn as circles filling the bin width; true squares are deferred. Imaging-platform cells are drawn as centroids; cell outlines are out of scope.
- Shared colouring: the worker gathers the global colour buffer by the sample's cell indices.
- Scale bar in micrometres when units are known, otherwise in coordinate units, labelled as such.
- The two views sit side by side, and either can be maximised.

**Tests.** Orientation: a fixture with an asymmetric L-shaped spot pattern; Playwright checks through the test hook that the spot with the largest y is drawn below the spot with the smallest y, plus a screenshot. The Visium, Visium HD and Xenium miniature fixtures from P1-04 open and render. Hovering a spot shows the same value as the embedding view for that cell.

**Done when.** All three vendor fixtures render with correct orientation and the linked-colour test passes.

As built (P1-09): no vendor miniature fixtures exist yet (P1-04's vendor tests are skipped until the owner supplies them), so the synthetic spots, bins and cells fixtures stand in; `e2e/serve.ts` launches the backend on each. Points have a 0.5-pixel minimum radius so a zoomed-out tissue stays visible. Split over two pull requests (backend, then interface) because the step passed 600 hand-written lines.

### P1-10 Linked selection (high-risk)

Branch `p1/10-linked-selection`. Depends on P1-08 and P1-09. Covers P1-F11 and P1-F12.

**Goal.** Select cells in either view and see the same cells highlighted in the other, with counts that match the backend.

**Build.**

- Backend `POST /api/select` with body `{space: "embedding" | "spatial", name, polygon: [[x, y], ...]}`, returning sorted `uint32` indices. `selection.py` uses a bounding-box prefilter, then `shapely.intersects_xy`, so points on the edge count as inside. This adds `shapely` to the core dependencies, and keeps the selection logic in Python where you can review it. As built (P1-10): a lasso that crosses itself follows the even-odd rule (a region enclosed twice is outside), built exactly by splitting the outline into faces and keeping those a ray crosses an odd number of times; points on the drawn outline still count. Polygons are limited to 5,000 vertices. Selecting all 1 million cells of the large store takes 0.13 to 0.15 s through the route on this laptop. `types-shapely` is added for mypy. Split over two pull requests (backend, then interface).
- Box selection sends a four-corner polygon.
- Lasso: a pointer-capture overlay; the path is simplified with Ramer–Douglas–Peucker at 1-pixel tolerance to at most 500 vertices, then converted to data coordinates with the view's `unproject`.
- Modes: new, add (Shift), subtract (Alt) and intersect (Shift+Alt), also as toolbar buttons.
- `state/selection.ts`: the current selection as a `Uint32Array` plus a `Uint8Array` mask; up to 50 named selection sets that can be created, renamed, deleted and recalled.
- Highlight: the worker dims unselected points to alpha 0.15 in the shared colour buffer, so both views update together.
- Category filters: legend toggles now filter through deck.gl's `DataFilterExtension` in both views; hidden cells are removed from selection results by intersecting with the visible mask.
- A status line with the selection count and how many selected cells are visible in each view.
- As built (P1-10): when a 1-pixel tolerance leaves more than 500 vertices, the tolerance doubles until at most 500 remain. Hidden cells are removed from each new selection result; hiding a category later leaves an existing selection alone, and the status line counts only what each view shows. Drawing a box or lasso needs a pointer; the tools, modes, sets and clearing are keyboard accessible. The step is split over three pull requests (backend; state, highlight and filters; drawing tools and panel) because each half passed 600 hand-written lines.

**Tests.** Python: `select` against a brute-force ray-casting reference on random, concave and self-touching polygons with `hypothesis`. Vitest: mask set operations and path simplification. Playwright: the P1-02 fixture places each cluster as a separated blob, so a lasso around cluster 3's blob must select exactly cluster 3's cells; the spatial view's mask equals the embedding view's; subtract and intersect behave as specified. The P1-02 fixture blobs are separated by construction and tested.

**Done when.** The tests pass, and selecting 1 million cells returns within 1 s on the reference laptop.

## Steps P1-11 to P1-15: summaries, images, sessions, release

### P1-11 Selection summaries (high-risk)

Branch `p1/11-selection-summaries`. Depends on P1-10. Covers P1-F13, P1-F14, P1-F15, P1-N9.

**Goal.** Descriptive summaries of selections, and an exploratory gene ranking that cannot be mistaken for a test.

**Build.**

- `jobs.py`: a minimal in-process runner with `submit(fn, ...) -> job_id`, `status(job_id)` (state, progress 0 to 1, message) and `cancel(job_id)`. Jobs check a cancel flag between chunks; a thread pool of 2. Routes `GET` and `DELETE /api/jobs/{id}`. Phase 1B replaces threads with processes for workflow steps.
- `summaries.py`:
  - `composition(dataset, indices, column)`: counts and proportions per category, for the selection and for all cells.
  - `expression_summary(dataset, genes, group_column, indices=None, bins=64)`: per group and gene, the mean, fraction above zero, cell count, and a histogram on shared bin edges for violins.
  - `rank_genes(dataset, idx_a, idx_b, ctx)`: per gene, mean in A and B and their difference, fraction detected in A and B and its difference, and AUC (the chance a random cell from A exceeds one from B, ties counted as half). One pass over the gene-major matrix in blocks of 256 genes; zeros are handled analytically so cost scales with non-zero values. No p-values.
- Routes: `composition` and `expression` are synchronous and limited to 50 genes; `rank` runs as a job. Every ranking response carries `"exploratory": true` and the caveat text.
- As built (P1-11): routes are `POST /api/summaries/composition`, `/expression` and `/rank`, with cells as JSON lists of indices; `/rank` returns the job's status, and `GET /api/jobs/{id}` carries the ranking once it is done. Selection B may be omitted, meaning every cell not in A; A and B may not share cells. Ranking reads 256 genes at a time and ranks each block as 4 parts in parallel, sorting on one 64-bit key per value (gene, then the value's ordered float32 bits). On the 1-million-cell store, 100,000 cells against the rest take 63 s, peak memory 3.8 GiB, and cancelling stops within 0.6 s. Row-stored files are scanned once per block, with a warning. Split over two pull requests (backend, then interface).
- `views/SummaryPanel.tsx`: composition as stacked bars; dot plot (size is fraction detected, colour is mean); violins drawn from the histograms; ranking as a sortable Carbon `DataTable` of the top 100 genes each way, with CSV download.
- A fixed banner above every ranking: "Exploratory ranking. Cells are not independent replicates, so these numbers are not evidence of differential expression."
- As built (P1-11): the summary panel is the right-hand panel, as tabs: Dataset, Composition, Expression and Ranking. Composition is shown beside a table of counts and shares. The dot plot colours means from zero to the largest mean shown; violins are one neutral colour, widths scaled per group. A and B are the current selection or a saved set; B may be all other cells. The banner shows before any ranking is run. The CSV holds every gene, headed by the caveat and what A and B were. The interface is split over two pull requests (state and geometry, then the panel) because it passed 600 hand-written lines.
- Changed in P1-14: each of the 4 parts ranks one gene at a time, sorting A and B separately and counting pairs by binary search. Results are the same; temporary arrays no longer cover a whole block.
- Charts are plain SVG React components built with `d3-scale` and `d3-shape`; no chart framework. Every chart names the layer its values come from.

**Tests.** Composition against `pandas.crosstab`. Expression summaries against numpy on a dense copy of the small fixture. AUC against `scipy.stats.mannwhitneyu(a, b).statistic / (len(a) * len(b))` for 200 random genes, including all-zero genes. Ranking cancels within 2 s. Playwright: the banner is present; chart values read through the test hook equal the API response.

**Done when.** All statistics equal their references, and ranking on the large fixture finishes within 120 s with visible progress.

### P1-12 Image underlay

Branch `p1/12-image-underlay`. Depends on P1-09; can run in parallel with P1-10 and P1-11. Covers P1-F16.

**Goal.** The tissue image under the spatial view, aligned to the cells.

**Build.**

- `prepare` writes a pyramid per sample under `images/<sample>/`: 256-pixel tiles, levels halving until the longest side is 512 pixels or less, stored as 8-bit RGB. Images with 16-bit channels (such as DAPI) are rescaled to 8 bits between the 0.5th and 99.5th percentiles, and the cut-offs are recorded. Existing SpatialData multiscale levels are reused.
- The manifest stores, per sample, the affine from image pixels to the sample's coordinates. The store schema moves to version 2; older stores are refused with a message to run `prepare` again.
- `GET /api/images/{sample}/info` (levels, sizes, affine) and the tile route, returning JPEG at quality 90, with cache headers. Adds `pillow`.
- Front end: a deck.gl `TileLayer` whose `getTileData` fetches tiles with the token, rendering each as a `BitmapLayer` with four-corner bounds computed through the affine, so rotated images align. Image below points, with an opacity slider and a toggle.

**Tests.** Python: level sizes; level-0 tiles equal slices of the source image; affine round trip. Playwright: a fixture image with a bright dot drawn at every spot position; the projected spot centres sit within 1 pixel of the dots at full resolution.

**Done when.** Alignment is within 1 pixel on the fixture, and the prepared Visium fixture shows its tissue image.

As built (P1-12):

- Image coordinates are pixel edges (pixel `(col, row)` spans `[col, col + 1)`); the manifest's `to_sample` is 3 x 3, and each level records its scale to level 0. Scanpy-style images are shifted half a pixel, because scanpy puts pixel centres at whole numbers. A sample's `image_affine` (sample to pixel index), as the fixtures carry, is used when present; otherwise `tissue_hires_scalef` (or lowres). SpatialData images are `<region>_hires_image`, `_full_image` or `_lowres_image`, or the store's only image, with intrinsic coordinates taken as pixel edges; this has not been checked against a real Xenium or Visium store.
- Images with more than three channels show the first channel as grey.
- The tile route is `GET /api/images/{sample}/tiles/{level}/{col}/{row}`, level 0 the finest. `GET /api/spatial/{sample}/info` gains `has_image`, so the interface asks for image information only when there is an image.
- The interface's `TileLayer` uses its own tileset (tiles are chosen in image-pixel space through the inverse affine) and sets the image's extent, without which `TileLayer` draws nothing below zoom 0. The image toggle and opacity slider are in the left panel.
- No vendor Visium fixture exists yet, so the prepared synthetic spots fixture stands in for "the prepared Visium fixture". Alignment on it, scaled and rotated, is within 0.51 image pixels at full resolution.
- Stores written before this step (schema 1) must be prepared again.

### P1-13 Sessions and export

Branch `p1/13-session-export`. Depends on P1-11 and P1-12. Covers P1-F17, P1-F18, P1-F19.

**Goal.** Pick up where you left off, and take results out of the app without touching the source.

**Build.**

- `session.py`: a pydantic `Session` model with schema version, dataset checksum, app version, per-view camera, active embedding and sample, colouring (source, scale, range), point size, opacity, filters, and selection sets. Each set is stored as a zlib-compressed, base64-encoded bitmask (`numpy.packbits`).
- A session whose checksum does not match the open dataset is refused, with both checksums shown.
- Autosave after changes (debounced to 5 s) to `sessions/<checksum>.json` in the user data directory, with a prompt to restore on the next launch of the same dataset.
- Download and open session files from the browser (`PUT /api/session` with the uploaded file).
- Exports as browser downloads: a selection set as CSV of `cell_id`; annotations as CSV with `cell_id` and one boolean column per selection set; figures as PNG at 1×, 2× or 4×, and as SVG with the points embedded as an image and the legend, scale bar and title as vector elements, which keeps file size bounded at 1 million points.
- Nothing is written next to the source data.

**Tests.** Session round trip with `hypothesis`; bitmask encoding; checksum mismatch. S7: the source's checksum and full file hash are identical before and after a scripted session that uses every export. Playwright: save, reload, restore, then compare camera, colouring and sets through the test hook; exported CSV equals the backend's cell names for that set.

**Done when.** Reloading a session reproduces the view, and S7 passes.

As built (P1-13):

- `GET /api/session` returns null when nothing is saved. `PUT` refuses another dataset's session with status 409 and both checksums, and stamps the package version and the time. `TESSELLUM_DATA_DIR` moves the user data directory, which tests use.
- A session also holds the current selection, the image toggle and its opacity. Unknown fields and other schema versions are refused.
- The interface writes and reads the bitmasks itself (zlib through `CompressionStream`), so a session of 1 million cells stays small. The export routes, `POST /api/export/cells` and `POST /api/export/annotations`, take the same bitmasks.
- Nothing is saved until the user answers the offered session, or for the first view alone. Starting fresh replaces the saved session at the next change, and the dialog says so. Changes in the last 5 s before the page closes are not saved.
- Annotations are written as `TRUE` and `FALSE`, which pandas and R both read as booleans. Two sets with the same name are refused with a message.
- A prepared store has its source's checksum, so a session moves between the two. The store holds one layer, so a session that colours by another reports that it could not be restored in full.
- Figures are drawn again off screen, larger rather than denser, so the tissue image comes from a suitable pyramid level. PNG and SVG share one layout; a PNG has the legend, scale bar and title too. The points inside an SVG are drawn at 2×. Figures follow the light or dark theme. Text falls back to Helvetica or Arial where IBM Plex Sans is not installed. A spatial figure's legend counts only the sample's cells.
- The step is split over three pull requests (backend; sessions and CSV in the interface; figures) because it passed 600 hand-written lines.

### P1-14 Performance

Branch `p1/14-performance`. Depends on P1-13. Covers P1-F20 and P1-N1.

**Goal.** Meet S1 to S4 at 500,000 and 1 million cells.

**Build.**

- Run the full benchmark on the large fixture on the reference laptop and commit the report.
- Level of detail: a point budget, 2 million by default. Above it, the overview draws the first cells of `lod/order` up to the budget; once the viewport holds fewer cells than the budget, the worker computes the cells in view (debounced 100 ms) and draws all of them. Colouring, selection and summaries always use every cell. A badge reads "showing N of M cells".
- A 5-million-cell fixture option in the generator. It is not measured: the owner limited testing to 500,000 to 1 million cells (2026-12-24).
- Fixes found by profiling, each with before and after numbers in the pull request.
- Peak backend memory measured with `psutil` during a scripted session.
- A regression guard in continuous integration on the small fixture that fails when a timing exceeds twice its baseline.

**Tests.** Level-of-detail subset counts; a lasso over a subsampled view still returns every cell inside the polygon.

**Done when.** The benchmark report is committed with S1 to S4 met, or with each deviation listed and agreed by you.

As built (P1-14):

- On the reference machine, 2026-12-24 (`benchmarks/reports/2026-12-24.json`), S1 to S4 are met:

| Target | 500,000 cells | 1 million cells |
| --- | --- | --- |
| S1, first view (at most 10 s) | 0.7 s, after 1.7 s to start | 0.9 s, after 1.7 s to start |
| S2, panning (at least 30 fps) | 60 fps | 52 fps |
| S3, recolour, 95th percentile (at most 1 s) | 0.24 s | 0.30 s |
| S4, peak memory with a ranking (at most 4 GB) | 1.3 GiB | 3.0 GiB |
| Peak memory without a ranking | 0.5 GiB | 0.6 GiB |

- The first scripted session missed S4, at 4.2 to 4.8 GiB while ranking. Ranking one gene at a time fixed it, and cut the ranking from 59 to 24 s.
- Above 2 million points, level of detail is tested with a lowered budget on the small fixture, not on a dataset of that size.
- The speed guard has a baseline for this machine only. On Linux it passes and prints the entry to add to `benchmarks/baselines.json`.

### P1-15 Documentation and release 0.1.0

Branch `p1/15-docs-release`. Depends on P1-14. Needs the final package name.

**Goal.** Version 0.1.0 released on GitHub, installable and documented.

**Build.**

- A user guide with MkDocs Material in `docs/`: install, quick start, preparing data for each format, the interface, selections and summaries (with the exploratory caveat), sessions and export, troubleshooting.
- A page on converting R objects: `zellkonverter` for SingleCellExperiment, and `anndataR` for Seurat and SingleCellExperiment.
- `README.md` with quick start and a screenshot.
- `THIRD_PARTY_NOTICES` for the bundled JavaScript, generated at build time with `rollup-plugin-license` and shipped in the wheel.
- Release workflow on tags `v*`: build the front end; build wheel and sdist with `uv build`; install the wheel in a clean environment on each operating system and run `tessellum info` and a headless launch smoke test; create a GitHub release, with the wheel and sdist, from the changelog. The package is not published on PyPI (owner, 2026-12-24).
- Docs published to GitHub Pages, with a link check in continuous integration.

As built (P1-15, in part):

- The package, command, `EXPLORER_*` variables and `.explorer.zarr` suffix became `tessellum`, `TESSELLUM_*` and `.tessellum.zarr`. Stores prepared earlier still open, because they are recognised by their manifest.
- Pushing a tag runs every check in `test.yml`, which now builds the wheel once and tests it on each system. `release.yml` publishes those same files. It stops first if the tag, the package version and the changelog disagree.
- The guide is in `docs/guide/`, so the specs beside it are not published.
- The notices are `THIRD_PARTY_NOTICES.txt` in the built interface. Styles and fonts are added by name, because the plugin sees only JavaScript. A wheel cannot be built without the file.
- The strict MkDocs build checks links within the guide; `lychee` checks links to other sites.
- MkDocs Material's maintainers support it until 5 May 2027. Its successor, Zensical, reads the same `mkdocs.yml`.

**Done when.** Installing the released wheel with one command and running `tessellum launch` works on all three operating systems, and the Phase 1A acceptance in the requirements is met.

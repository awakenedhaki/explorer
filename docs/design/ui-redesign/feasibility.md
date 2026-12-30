# Interface redesign: what can be built

2026-12-29, frontend developer. From the code at `origin/main`. Sizes: **S** under 300 changed lines, **M** 300 to 900, **L** more. "Assumed" means not checked. No benchmark was run.

Paths: `fe/` = `frontend/src/`, `be/` = `backend/src/tessellum/`, `dt/` = `desktop/src/`.

## Corrections and additions to the brief

- A dataset can be picked in the interface only from one data folder (`be/server/catalog.py:52`, `.h5ad` and `.zarr`, 3 levels). No file can be opened by path. A desktop app with no data folder lists nothing.
- A raw Xenium folder is read only by the command `tessellum prepare`, with the optional extra `readers`, and whole into memory (`be/data/vendor.py:35-57`). The interface cannot do it.
- The metadata join can give each cell **one sample**, then add columns **per sample** (`be/workflow/steps/sample_metadata.py:28-70`). Adding any other per-cell column is not possible today (R10).
- In Electron, `window.open` of an `http` address is not just refused: it opens in the user's web browser (`dt/main/window.ts:75-79`).
- Polygons by points already work for drawing regions (`fe/views/useRegionLayers.ts:47`, editable-layers).
- geopandas 1.2 and pyogrio 0.13 are installed, through spatialdata (checked in `.venv` and `uv.lock`).

## The requests

| R | Exists | New in front end | Backend or desktop adds | Size | Main risk |
| --- | --- | --- | --- | --- | --- |
| R1 | Folder list (`fe/components/DatasetPicker.tsx`) | Start page; way back to it (switch by reloading, `fe/api/token.ts:22`; no store can be reset) | `GET /api/projects` (name, path, kind, last opened, found, has embedding, last analysis); `POST /api/projects/open {path}` (dataset id or job); `DELETE /api/projects/{id}`; bridge `chooseDataset(kind)` returns a path or null | M | Opening any path widens what the server can read. A browser page cannot get a path: there it stays the data folder |
| R2 | Nothing | Message with "locate" and "remove from list" | `found: false` in the list; 404 on open. Locating compares the checksum before old analyses are attached | S | A moved file and a changed file must read differently |
| R3 | Counts are refused when not whole numbers, but only when a step runs (`be/workflow/matrix.py:89-116`) | One question on opening | `processing` in `GET /api/dataset`: where counts are (or nowhere), whether X looks log-transformed, stored embeddings, likely cluster columns | S | It is a guess. Say what was found and allow either path. Without counts the workflow cannot run |
| R4 | Step rows and states (`fe/lib/stepRows.ts:27-90`), a step's form, checks, plots | Step bar, one view per step | Nothing. Split "Graph and clusters" so UMAP precedes clusters (UMAP needs only qc, pca, neighbours) | M | Steps are a graph, not a line; optional steps must look optional. About 9 entries do not fit 1280 px as large chevrons |
| R5 | Forms from the step's schema (`fe/lib/schema.ts:66`, `ParamForm.tsx:50`) | Basic, then folded Advanced that lists its values | An `advanced` mark on each parameter; a search method parameter | S, M with methods | New methods change records and the exported script |
| R6 | UMAP step | "Explore" once any embedding exists | Nothing | S | Say which analysis Exploration shows |
| R7 | One embedding, one tissue view, maximise (`fe/views/Centre.tsx:38`) | 1 to 4 panes, each with its own content | Session layout (`be/session.py:145`) gets panes and place; old sessions still read | L | The stores hold one of each view |
| R8 | Images as tiles; cells, spots, bins | Transcript and outline layers | P1D-14 routes; Xenium import from the interface as a job | L | Time and memory to import: unmeasured |
| R9 | Colour by a column, hide categories (`fe/components/Legend.tsx:36`) | "Highlight" (selects a category), solo | RDS: see below | S; RDS L | RDS |
| R10 | Table upload (`be/server/routes/workflow.py:304`), match counts after a run | Key pickers, preview table, Commit | `POST /api/runs/{run}/tables/{name}/preview-join {cell_column, key, ignore_case}`: matched and unmatched cells, unused and repeated rows, columns with type, first rows. A step that adds any columns by key | M | Preview and commit must share `match_rows` (`sample_metadata.py:281`) |
| R11 | Source read-only, checksum tests, separate store | Say where results go | Every new importer writes a new copy. "Save as new .h5ad", if wanted, is new (M) | S | An importer that writes beside the source |
| R12 | GeoJSON regions, table by region ID, regions as samples | File picker takes shape files | `POST /api/runs/{run}/region-files` takes a zip (binary; today text) and converts to a new GeoJSON; the existing step does the rest | S to M | Units or coordinate system differ from the cells: show outlines on tissue before running |
| R13 | Box and lasso (`fe/components/SelectionOverlay.tsx`), highlight in both views | Polygon tool | Nothing: `POST /api/select` takes 5,000 vertices (`be/selection.py:18`) | S | Tissue shows one sample; say how many selected cells are elsewhere |
| R14 | Nothing | Pop-out window | Electron handler | M | See below |

## Workflow and Exploration as two places

**Reused as it is:** `StepForm`, the diagnostics and `StepDiagnostic` (the report shares them), `StepChecks`, `JobProgress`, `WorkflowError`, `UnreviewedInputs`, `state/workflow`, `state/openRow`, `state/selection`, `SelectionOverlay`, `lib/`, the colour and LOD workers, image layers.

**Reused with small changes:** `StepSettings` and `StepPlots` (laid out as one view), `ParamForm` (advanced group), `lib/stepRows` (order, titles), `AnalysisPicker`, `Legend`, `ColourBy`, `GeneSearch`.

**Rebuilt:** `App.tsx`, `LeftPanel`, `RightPanel`, `WorkflowPanel`, `Toolbar`, `Centre`, `state/layout`.

**The real work** is that the stores hold one of each view:
- `state/view` holds one embedding, one camera, and colours ordered to that embedding (`fe/state/view.ts:30,116`). Split into *colouring* (once, per cell) and *pane* (data, camera, positions).
- `state/spatial` already gathers those colours into its own order in the worker. Every pane can do the same.
- `state/lod` and hover are keyed `'embedding' | 'spatial'`; control ids are fixed (`embedding-picker`). Key by pane.
- `EmbeddingView` and `SpatialView` take a pane id. `state/session`, `views/exportFigure` and the test hook (`fe/main.tsx`) follow.

One React tree with a `place` value, no router. "At most 10 controls per workflow view" holds for basic settings; QC's per-measure limits will need grouping.

## Several panes with deck.gl

- Browsers allow about 16 WebGL contexts (assumed). Today there are 2.
- **One Deck per pane** (recommended): panning one redraws only it; picking and export work as now; one context per pane.
- **One Deck with several views:** one context, but one canvas, so any pan redraws every pane (assumed): four panes of a million cells is 4 million points a frame. Borders, overlays and pop-out get harder.
- Cap at **4 panes**. Per pane per million cells about 20 to 30 MB on the GPU (estimated) plus typed arrays of about the same. Images cost more than points.
- Contexts cannot share GPU buffers; CPU arrays can be shared when the order is the same.
- With 4 panes, divide the point budget (2 million, `fe/lib/lod.ts:10`). Benchmark before the design relies on 4.
- Selection is one mask for all panes; this costs nothing extra. At a million cells a select is one request, then a recolour in the worker.

## The pop-out window (R14)

Ways: (a) React draws into a child window: no syncing, but deck.gl, Carbon menus and styles assume the main window; fragile. (b) A second copy of the app synced by `BroadcastChannel`: needs the token, two stores, two autosaves, and the channel reaches every tab, so projects would cross-talk. (c) **A small viewer page: recommended.** (d) A floating, resizable panel inside the page: M, no security work, but cannot go to a second screen. Not needed if panes can be resized.

(c): `window.open('popout.html')` from a click. The main window sends positions, colours, filter and camera by `postMessage` to that window, checking the origin; the child sends back polygons and the hovered point. The main window selects. The child makes no request and holds no token (with P1D-19's `sessionStorage` a child would inherit it: the viewer must not read it). Arrays are copied, about 20 MB per million cells per recolour; GPU cost is as one more pane.

- Child reloaded: it says "ready" and gets everything again. Child closed: the pane returns.
- Main window closed or reloaded: it closes the child; a child that hears nothing says it is disconnected.
- Popup blocked (`window.open` returns null): say so and keep the pane.
- One pop-out. In it only pan, box, lasso, polygon and hover; no menus.
- Electron: `setWindowOpenHandler` allows only the backend's `popout.html`, sandboxed, no preload, same navigation guards. Menu "Reload" acts on the focused window and would load the app into the pop-out (`dt/main/menu.ts:16`): fix.
- Test in Playwright (popups are supported) and by hand in Electron on each system.

## Polygon by points (R13)

Add `'polygon'` to `Tool` (`fe/state/selection.ts:16`). Click adds a point, double click or Enter closes, Backspace removes, Escape stops. Keep points in data coordinates so pan and zoom still work. Keyboard users select by category; drawing with arrow keys is extra work.

## Xenium (R8)

P1D-14 to P1D-17 (`docs/specs/phase-1d.md`) stand. Backend: `info`, `points(box, genes, filters, limit)`, `density`, `outlines(box)`: typed arrays, cancellable. spatialdata's points and shapes are Parquet, not indexed for box and gene (assumed), so `prepare` must first write its own tiled, by-gene index: the high-risk step, and it costs disk. It already copies every image level into the prepared store (`be/data/store.py:221-278`). Reading the vendor's Zarr grid directly may be possible (assumed; not checked).

At 30 frames per second (expected, to measure): transcript points up to about 200,000 (spec default 50,000); density as one image layer; outlines only when zoomed in until about 20,000 cells are in view, else points. Morphology images draw as channels once prepared. Fragile: vendor import reads into memory, so large sections may not fit.

## RDS (R9)

| Way | Cost | Catch |
| --- | --- | --- |
| Keep conversion, explain it on the start page with a script to copy | S | User needs R. Recommended first |
| Use installed R: find `Rscript`, run a bundled converter into a new `.h5ad` | M | Only for those with R and the packages; versions to support |
| Ship R with the app | L, ongoing | Hundreds of MB or more, per system; Bioconductor packages; nothing for the Python package |
| Parse in Python (`rdata` or `rds2py`, new dependency) | L | Assumed: SingleCellExperiment feasible, Seurat (v3 to v5) not reliably. Wrong values would be silent |

RDS is one compressed stream, so converting loads the whole object once, against the rule never to load a full matrix. Without asking users to install R means shipping R or parsing. **Owner's choice.** Out of scope today (`docs/requirements.md:67`).

## Neighbour search by annoy or hnsw (R5)

In scanpy 1.12.6 (checked), `transformer=` takes `"pynndescent"`, `"sklearn"`, `"rapids"` by name, or a scikit-learn-style object. Annoy and hnsw need `annoy` or `hnswlib` (compiled; wheels for every target not assured, assumed) plus an adapter or `sklearn-ann`; `voyager` is another HNSW (assumed). Seeds, one thread, fewer distances, record and script all need care: M. Cheaper (S): "automatic, pynndescent, exact", no new dependency. It belongs to the neighbours step, not UMAP.

## Carbon

Used by 60 files and 2 style sheets (1,306 and 441 lines); end-to-end tests query by role or label 468 times, by Carbon class 4 times.

| Choice | Cost | Accessibility and tests |
| --- | --- | --- |
| Keep | 0 | Unchanged |
| **Restyle with theme tokens** (recommended): neutral surfaces, hairlines, one accent, `sm` (32 px) controls | S to M | Kept; contrast rechecked in both themes; screenshots change |
| Restyle deeply (own shapes overriding Carbon classes) | M to L | Overrides break on Carbon upgrades; focus styles to recheck |
| Replace (for example Radix or Base UI) | L, several thousand lines | Menus, dialogs, comboboxes, tabs to verify again; many tests rewritten; CLAUDE.md must change |

The clutter comes from two panels, two tab sets, a toolbar, a menu bar, a code dock and a status bar at once, not from Carbon.

## Throw away, and keep

**Throw away:** the two side panels and their five tabs; steps and views in one window; the permanent toolbar (tools belong on a pane); "Plots / Both / Map"; the code dock as a fixed row (open it from a step).

**Must not be lost:** code of an analysis; checks and reviews; every parameter and seed; out-of-date states and what needs running first; job progress and cancel; offered session and autosave; exports (figure, cells, labels, report); cell sets and set operations; manual labels; landmarks and alignment; channels and stain separation; drawn regions; level of detail; keyboard shortcuts and the command list (`fe/state/commands.ts`); the Electron menu.

## Order of building

Each at most about 600 changed lines; the app works after each.

1. Split colouring from panes in the stores. No visible change.
2. `place` switch: Workflow and Exploration, moving today's parts; session field.
3. Step bar and one-step view; basic and advanced.
4. Exploration layout: one view, colour and highlight; remove the old panels.
5. Panes: split, choose content, up to 4, benchmark.
6. Polygon tool; highlight a category.
7. Projects and start page (backend, then page), with "not found".
8. Desktop file dialog; "not processed" question.
9. Pop-out viewer. 10. Its Electron window.
11. Merge preview and column join. 12. Shape files.
13. Xenium import from the interface. 14 to 17. P1D-14 to P1D-17.
18. RDS and search methods, only if chosen.

Steps 2 to 4 break many end-to-end tests; move the tests in the same step. P1D-19 (47 files, unmerged) touches `view`, `workflow`, `Centre`, the legend and the token: **decide to merge or drop it before step 1**.

## Open for the owner

RDS (which way); annoy and hnsw or not; transcripts and outlines in scope; P1D-19; opening files anywhere on disk (desktop) or only from a data folder.

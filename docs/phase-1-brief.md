# Tessellum: Phase 1 brief — an explorer first, then a workflow that shows its working

Nov 30, 2026 · @Rodrigo

Name: **Tessellum**, provisional (owner, 2026-12-24). Package and command: `tessellum`; before P1-15 they were `explorer`. Start from an empty repository. The [project and software requirements](https://claude.ai/artifact/DhPMHG6UMekmF1SGqev2gK) and the [implementation specs](https://claude.ai/artifact/Lup2hU79arZKUotPqsNXt4) apply. This brief groups their 30 Phase 1 steps into 12 work packages, sets what is binding, and records where it departs from them.

## What Phase 1 is for

Phase 1 delivers one Python package in two releases. Version 0.1.0 is an explorer for single-cell and spatial data that is already processed. Version 0.2.0 adds a guided analysis workflow, from cell-level quality control to pseudobulk differential expression. The [mock-up](https://claude.ai/artifact/5qRLPs3tw8Qq7gx3L5VVz3) (2026-11-25) shows the three main screens.

- **Fast on a laptop.** A prepared dataset of 1 million cells shows its first view within 10 s, pans at 30 frames per second, recolours by a gene in under 1 s, and keeps the backend under 4 GB.
- **Both modalities at once.** Embedding and spatial views of the same cells, linked by selection.
- **Evidence in view.** Every workflow step shows its own diagnostic, and the user sees it before moving on.
- **Numbers anyone can check.** Every value shown matches a direct call to the library it comes from, and every run exports as a script that reproduces it.
- **The floor doesn't move.** Source data is never written. No network at run time unless the user starts a download. No p-values for cluster markers. Differential expression between conditions treats samples, not cells, as replicates.

## Decisions (2026-11-30)

Binding for this phase. Rows marked **Open** are built as stated until the owner decides.

| Topic | Decision |
| --- | --- |
| Reference | The requirements and the implementation specs (2026-11-15), and the mock-up (2026-11-25). The mock-up shows layout and hierarchy. Its colours aren't tokens and its numbers aren't data. |
| Scope | One Python package, two releases: 0.1.0, the explorer (WP1–WP6), and 0.2.0, the workflow (WP7–WP12). The container image and the desktop app are Phases 2 and 3. |
| Licence | GPL-3.0-or-later, because the Leiden and Louvain code in `python-igraph` is GPL (owner, 2026-11-15). |
| Name | **Open.** `tessellum` stands in for the distribution, the import name and the command until a name is chosen. Needed before the first publish in WP6. |
| Inputs | AnnData (`.h5ad`, `.zarr`) and SpatialData (`.zarr`). 10x Visium, Visium HD and Xenium outputs through `tessellum prepare`. Seurat and SingleCellExperiment objects by conversion only. |
| Source data | Read-only, always. The app writes only to its cache, the prepared store and the analysis store. |
| Stack | Python 3.12 or later, FastAPI, `anndata`, `zarr`, `scanpy`; React, TypeScript, deck.gl. |
| Look | Carbon: light by default, dark when the system asks; IBM Plex Sans; Okabe–Ito colours for the first 8 categories. **Open:** keep Carbon. |
| Wire format | Per-cell data travels as binary typed arrays. JSON carries metadata only. |
| Network | None at run time, except a CellTypist model download the user starts and confirms. |
| Speed targets | First view 10 s, 30 frames per second, gene recolour 1 s, backend 4 GB, on a laptop with 16 GB, 8 cores and integrated graphics. The reference machine is the owner's MacBook Pro: Apple M1 Pro, 8 cores, 14-core integrated graphics, 16 GB (owner, 2026-12-24). |
| Explorer gene ranking | Exploratory: AUC and differences only, no p-values, under a fixed banner. |
| Cluster markers | Effect sizes only, modelled on `scran::scoreMarkers`. No p-values. **Open:** owner to confirm. |
| Differential expression | Pseudobulk by sample, tested with PyDESeq2. One sample per condition is refused; two run with a warning. Confirmed 2026-12-25. |
| P-value histogram | An advisory flag that never blocks a result (owner, 2026-11-15). |
| Registration | An imported affine transform or a landmark fit. No automatic or deformable registration. |

## Ground rules

- **One branch per step, one pull request per branch.** Each work package groups steps from the implementation specs, and the step entry stays the unit of work. Claude Code opens pull requests; the owner merges.
- **Every number has a reference.** Each value the app shows or writes is tested against a direct call to the library it comes from: `anndata`, `scanpy`, `scipy`, PyDESeq2, CellTypist, or the R outputs for `scran` and `bluster`.
- **Source data stays byte-identical.** Every work package that writes anything carries the checksum test.
- **Screens come with screenshots.** A pull request that changes a screen attaches before and after, in light and dark. One that touches speed attaches benchmark numbers.
- **High-risk steps get a second review.** A fresh Claude Code session reviews the pull request against its spec entry before the merge.
- **Lean, documented code.** PEP 8, Google-style docstrings and type hints in Python; TypeScript strict mode. No speculative abstractions.
- **The mock-up isn't a spec.** Where the specs and the mock-up disagree, the specs win. Where this brief and the specs disagree, this brief wins, and the specs are updated in the same pull request.

---

## WP1. Foundations: repository, fixtures and benchmarks

**Steps:** P1-01, P1-02. **Files:** `backend/pyproject.toml`, `CLAUDE.md`, `.github/workflows/test.yml`, `benchmarks/make_fixtures.py`, `benchmarks/run.py`.

The repository, its checks on three operating systems, the test data every later package relies on, and a harness that measures the four speed targets.

**Departure from the specs.** The specs extend the fixture generator in three later steps. This brief builds every fixture feature here, so no later branch reopens the generator.

| Fixture feature | Needed by |
| --- | --- |
| Clusters as well-separated blobs in `X_umap` | WP5, lasso test |
| 6 samples across 2 conditions, with planted differences in some genes of one cell type | WP10 |
| An L-shaped spot pattern | WP4, orientation test |
| A synthetic tissue image with a bright dot at every spot | WP6, alignment test |
| A tissue microarray: a grid of circular cores, their GeoJSON, and a core map | WP11 |
| A layer of non-integer values | WP8, refusal test |
| Small (10,000 cells, committed) and large (1 million cells, generated on demand) sizes | All |

**Done when:** continuous integration passes on Windows, macOS and Linux; every fixture regenerates to the same checksum; the benchmark harness writes a report.

---

## WP2. Data layer and prepared store (high-risk)

**Steps:** P1-03, P1-04. **Files:** `data/dataset.py`, `data/anndata_reader.py`, `data/spatial_reader.py`, `data/store.py`, `cli.py`.

- One `Dataset` protocol that every reader implements, and the only thing the server depends on.
- Lazy, read-only readers for AnnData and SpatialData. No code path loads a full expression matrix.
- `tessellum prepare` writes a gene-major store, so one gene is one contiguous read. It refuses to overwrite or to write inside its input.
- `tessellum info` describes any supported input.
- Vendor readers for Visium, Visium HD and Xenium sit in an optional extra.

**Checks to assert:**

| Check | Against |
| --- | --- |
| Every protocol value | A direct `anndata` read, for `.h5ad` (row- and column-compressed) and `.zarr` |
| Prepared store values | The source reader, round trip |
| Source after `prepare` | Its checksum before |
| Peak memory, large fixture | Under 4 GB to open and read 20 genes; under 8 GB to prepare |

**Done when:** every check passes on the small fixture, and the memory checks pass on the large one.

---

## WP3. Server and interface shell

**Steps:** P1-05, P1-06. **Files:** `server/app.py`, `server/binary.py`, `server/routes/`, `frontend/src/api/`, `frontend/src/App.tsx`.

- The HTTP interface, bound to `127.0.0.1` only, with a random token per launch.
- Per-cell arrays as binary responses. A committed OpenAPI schema generates the front end's client, so no fetch call is written by hand.
- The React shell with Carbon, served from inside the wheel. Users need no Node.js.
- Relative URLs throughout, so Phase 2 can serve the app under a path prefix with no changes here.
- A test-only hook that exposes app state to end-to-end tests, compiled out of release builds.

**Checks to assert:** decoded arrays equal the data layer; requests without the token get 401; a stale committed schema fails the build; an accessibility scan finds no serious violations.

**Done when:** `tessellum launch`, from a wheel built in continuous integration, shows the dataset summary on all three operating systems.

---

## WP4. Views: embedding, expression colouring, spatial

**Steps:** P1-07, P1-08, P1-09. **Files:** `views/EmbeddingView.tsx`, `views/SpatialView.tsx`, `components/GeneSearch.tsx`, `components/Legend.tsx`, `workers/colour.worker.ts`, `lib/palettes.ts`, `lib/colourmaps.ts`.

| View | Draws | Target |
| --- | --- | --- |
| Embedding | Any stored 2D embedding, y pointing up, as in scanpy plots | 30 frames per second at 1 million points |
| Expression colouring | One gene or continuous column, viridis by default, range to the 99th percentile, zeros in grey, high values drawn on top | Under 1 s from choosing a gene to the drawn frame |
| Spatial | Spots, bins or cell centroids in tissue coordinates, y pointing down, as in the tissue image; one sample at a time | Same frame rate; colours shared with the embedding view |

- Colours are computed in a Web Worker and passed as buffers, never copied.
- Categories: Okabe–Ito for the first 8, a fixed list to 24, then a repeat with a visible warning. Missing values are grey.
- Bins are drawn as circles in Phase 1; squares are deferred. Cell outlines come with P1D-14.

**Checks to assert:** legend counts equal the backend's; a hovered cell's value equals `/api/expression` at that index; on the L-shaped fixture, the spot with the largest y is drawn lowest; screenshots per operating system.

**Done when:** the frame-rate and recolour targets are met on the large fixture, and the Visium, Visium HD and Xenium fixtures render the right way up.

---

## WP5. Selection and summaries (high-risk)

**Steps:** P1-10, P1-11. **Files:** `selection.py`, `summaries.py`, `jobs.py`, `state/selection.ts`, `views/SummaryPanel.tsx`.

- **Selection in Python.** Lasso and box polygons go to the backend, which returns the cells inside using `shapely`. The logic sits where the owner can review it.
- **Linked highlight.** Unselected cells dim in both views at once. Modes: new, add, subtract, intersect. Up to 50 named selection sets.
- **Summaries.** Composition by any category; a dot plot and violins for a gene list; a gene ranking between two selections by AUC and differences in mean and detection.
- **The ranking can't be mistaken for a test.** No p-values, and a fixed banner: "Exploratory ranking. Cells are not independent replicates, so these numbers are not evidence of differential expression."
- **Long requests run as jobs** with progress and cancel.

**Checks to assert:**

| Check | Against |
| --- | --- |
| Cells inside a polygon | A brute-force check, on random and concave polygons |
| A lasso around one blob | Exactly that cluster's cells, highlighted in both views |
| Composition | `pandas.crosstab` |
| AUC | `scipy.stats.mannwhitneyu` divided by the number of pairs |
| The ranking response | Has no p-value field, and the banner is shown |

**Done when:** every check passes, a 1-million-cell selection returns within 1 s, and the ranking on the large fixture finishes within 120 s with visible progress.

---

## WP6. Images, sessions, performance and release 0.1.0

**Steps:** P1-12 to P1-15. **Files:** `data/store.py`, `session.py`, `views/SpatialView.tsx`, `docs/`, `.github/workflows/release.yml`.

- **Tissue image.** `prepare` writes an image pyramid and the affine from image to tissue coordinates; the spatial view draws it under the points, rotated where needed.
- **Sessions.** Views, colouring and selection sets save automatically and restore on the next launch. A session for a different dataset is refused.
- **Exports.** Selection sets and annotations as CSV; figures as PNG and SVG.
- **Level of detail.** Above a 2-million-point budget, the overview draws a fixed subsample and the zoomed view draws every cell in view. Selections and summaries always use every cell.
- **Release.** User guide, conversion notes for R users, release workflow, version 0.1.0 as a GitHub release (not on PyPI: owner, 2026-12-24).

**Checks to assert:** image and spots align within 1 pixel on the fixture; the source file is byte-identical after a session that uses every export; the benchmark report meets the four speed targets, or lists each deviation for the owner to accept.

**Done when:** installing the released wheel with one command and running `tessellum launch` works on all three operating systems.

---

## WP7. Workflow machinery and R reference outputs

**Steps:** P1B-01, P1B-02. **Files:** `workflow/run.py`, `workflow/overlay.py`, `workflow/jobs.py`, `workflow/registry.py`, `workflow/api.py`, `components/ParamForm.tsx`, `views/WorkflowPanel.tsx`, `benchmarks/r_reference/`.

- **Runs.** Each analysis is a run with its own store, separate from the source. Every step writes atomically and records its method, parameters, seed, library versions, times and flags.
- **Stale marks.** Re-running a step marks every step after it stale, and the panel says so.
- **Worker processes.** Each step runs in its own process, so cancel is immediate and the views keep working.
- **No hidden parameters.** The interface builds each step's form from its parameter model, with every default shown.
- **Results in the explorer.** Run outputs appear as columns and embeddings in the 0.1.0 views with no changes to them.
- **R references.** Claude Code writes the export and R scripts; the owner runs R once and commits the outputs for `scran::scoreMarkers`, `bluster::neighborPurity` and `bluster::pairwiseModularity`. This step can start any time after WP1.

**Done when:** a test step runs, cancels, goes stale and records, from both the interface and the Python API; the source checksum is unchanged; the R outputs are committed with their session information.

---

## WP8. Sample metadata, quality control, normalisation and features

**Steps:** P1B-03, P1B-04, P1B-05 (high-risk). **Files:** `workflow/steps/sample_metadata.py`, `qc.py`, `normalise.py`, `features.py`, `diagnostics/`.

| Step | Method | Diagnostic | Flag |
| --- | --- | --- | --- |
| Sample metadata | Joins a cell-assignment table or a sample table by key | Match report; cells per sample | Unmatched keys are listed |
| Quality control | Counts, genes and percent mitochondrial per cell; per-sample thresholds by median absolute deviation (as `scater::isOutlier`) or fixed | Per-sample histograms with thresholds; counts against genes; cells removed per reason | A sample losing over 30% of its cells |
| Normalisation | Library-size with log, or Pearson residuals computed on the fly | Size factors per sample; residual variance against mean | — |
| Features | Highly variable genes, `seurat` flavour or residual variance, 2,000 by default | Mean against dispersion with selected genes marked | Over 5% of selected genes mitochondrial or ribosomal |

- Cells are flagged first and excluded after the user has looked at them in the explorer.
- Every pass over all genes streams in blocks. Only the selected genes are ever held in memory.
- Non-integer input is refused with a message naming the counts layer to use.

**Checks to assert:** metrics, size factors, residuals and selected genes equal `scanpy` on the small fixture; peak memory on the large fixture stays within the step's budget.

**Done when:** every check passes, and excluded cells can be restored by changing thresholds.

---

## WP9. PCA to cell identification

**Steps:** P1B-06 to P1B-10, with P1B-08 and P1B-09 high-risk. **Files:** `workflow/steps/pca.py`, `neighbours.py`, `umap.py`, `clustering.py`, `markers.py`, `labels.py`, `diagnostics/`.

| Step | Diagnostic | Flag |
| --- | --- | --- |
| PCA | Scree plot; top loading genes; correlation of components with quality metrics | A leading component tracks a quality metric |
| Neighbours, UMAP | Two UMAP settings side by side | UMAP distances between clusters aren't meaningful |
| Clustering, Leiden or Louvain | Clusters and modularity per resolution; pairwise modularity; neighbourhood purity; sample makeup per cluster | A cluster drawn over 80% from one sample |
| Markers | Effect sizes per group (Cohen's d, AUC, differences in mean and detection) with their summaries; dot plot | — |
| Labels | Manual labels beside the marker dot plot; optional CellTypist with confidence and agreement with clusters | A cluster with no label above 50% |

- Markers carry no p-value field anywhere, because the clusters come from the same data.
- CellTypist sits in an optional extra, and downloads a model only after the user confirms.

**Checks to assert:**

| Check | Against |
| --- | --- |
| PCA components | `scanpy`, up to sign |
| Leiden labels | `scanpy.tl.leiden` with the igraph flavour, same graph and seed |
| Purity and pairwise modularity | The `bluster` outputs from WP7 |
| Marker effect sizes and summaries | The `scran` outputs from WP7 |
| Cell-type predictions | A direct CellTypist call |
| Network use | None in tests, except a mocked download |

**Done when:** every check passes and the same seed reproduces each result.

---

## WP10. Pseudobulk differential expression (high-risk)

**Steps:** P1B-11. **Files:** `workflow/steps/de.py`, `diagnostics/de/`.

Counts of passing cells are summed per sample within a cell group and tested with PyDESeq2, as `~ condition` or `~ covariate + condition`.

**Replicate rules**, applied per group after the minimum-cell filter (10 cells by default):

| Samples per condition | What happens |
| --- | --- |
| 1 | The group isn't tested, and the message says why |
| 2 | Tested, with a warning flag |
| 3 or more | Tested |
| Covariate confounded with condition | Not tested; the message names the columns |

**P-value histogram**, 20 bins over the nominal p-values of tested genes. Each check below raises an advisory flag and never blocks the result:

| Check | Raised when |
| --- | --- |
| Rise toward 1 | The last bin is over 1.5 times the median of the bins from 0.2 to 0.8 |
| U shape | A rise toward 1 together with an elevated first bin |
| Hump | The highest middle bin is over 1.5 times the mean of the last 4 bins |
| Few genes | Fewer than 500 genes tested |

Every flag ends: "Investigate before relying on these results. A normal-looking histogram does not prove the design is valid." The thresholds are step parameters, recorded with the result.

Other diagnostics: cells per pseudobulk sample against the minimum, a sample-level PCA coloured by condition, the dispersion plot, and an MA plot.

**Checks to assert:** summed counts equal a pandas group-by; results equal a direct PyDESeq2 run on the same matrix; the replicate rules with 1, 2 and 3 samples; on synthetic p-values, a good case raises no flag and each bad shape raises its own.

**Done when:** every check passes on the fixture's 6 samples.

---

## WP11. Regions and registration (high-risk)

**Steps:** P1B-12, P1B-13. **Files:** `workflow/steps/regions.py`, `transforms.py`, `views/LandmarkTool.tsx`.

- **Regions.** GeoJSON polygons, typically a QuPath export, each with an ID. Cells are assigned by position; cells in two regions are marked ambiguous and listed. A region table, such as a tissue microarray core map, joins by ID, and a region can act as the sample in WP10.
- **Drawing.** Regions can be drawn and edited in the spatial view and exported as GeoJSON.
- **Transforms.** For regions drawn on another image, such as an H&E taken after an imaging run: import an affine matrix, including Xenium Explorer's alignment file, or fit one from 3 or more landmark pairs. Residuals show per landmark, and an overlay confirms the direction.

**Checks to assert:** on the tissue microarray fixture, every cell lands in its core; a known transform is recovered from noisy landmarks to within 1 pixel.

**Done when:** both checks pass, and a drawn region exports and imports unchanged.

---

## WP12. Script export, report and release 0.2.0

**Steps:** P1B-14, P1B-15. **Files:** `workflow/script.py`, `diagnostics/report/`, `docs/diagnostics/`, `docs/validation/`.

- **Script.** Every run exports as a Python script that reruns it into a new run, with every parameter and seed written out and the equivalent `scanpy` call beside each step.
- **Report.** All diagnostics, records and flags of a run in one self-contained HTML file.
- **Reading notes.** A short guide to each diagnostic, shown in its help panel and in the report.
- **Release.** A workflow chapter in the user guide, including a page on the limits for markers and differential expression; version 0.2.0 as a GitHub release.

**Checks to assert:** the exported script reproduces every output of the original run; the full workflow on 100,000 cells finishes within 10 minutes; on 1 million cells it finishes within 16 GB, with the time reported.

**Done when:** both checks pass, and the owner's validation run is written up.

---

## Order, releases and owner tasks

&#91;embedded content: work package order · 12 packages, 2 releases\]

Each work package waits for the one before it, except WP11, which runs beside WP8 to WP10. The R reference outputs in WP7 can be made any time after WP1.

**Two releases.** 0.1.0 ships when WP1–WP6 are merged, and work on the workflow starts from that release. 0.2.0 ships when WP7–WP12 are merged. An explorer that people can use early is worth more than one release that waits for the whole workflow.

**Owner tasks (not code):**

- **Answer the open items below.** The name, the reference machine and the fixture datasets are needed before WP1; the rest before the work package named.
- **Run the R reference script** once, check the outputs look sensible, and commit them (WP7).
- **Review the high-risk pull requests** in WP2, WP5, WP8, WP9, WP10 and WP11 with a second Claude Code session before merging.
- **Use 0.1.0 on a real dataset** for a week before WP8 starts, and note anything the workflow screens should change.
- **Validate 0.2.0** on one real single-cell dataset and one real tissue microarray against your own R analysis, and write it up in `docs/validation/` (WP12).

## Not decided yet

Recommended option first; the brief builds (a) until decided.

- [x] **Name.** Decided 2026-12-24: `tessellum`, provisional, with no PyPI release. (a) Choose one that is free on PyPI before WP1, so no placeholder is ever published. (b) Keep `explorer` until WP6. Changes every work package's paths and the release in WP6.
- [x] **Reference machine.** Decided 2026-12-24: (a), the owner's MacBook Pro (Apple M1 Pro, 8 cores, 16 GB). (a) The laptop you'll use every day, if it is near 16 GB, 8 cores and integrated graphics. (b) A defined spec on a shared machine. Changes the speed targets in WP1, WP4 and WP6.
- [ ] **Fixture datasets.** (a) Small subsets of public 10x datasets for Visium, Visium HD and Xenium, plus one public tissue microarray, each with a licence that allows redistribution. (b) Synthetic data only, which can't catch vendor format quirks. Changes WP1, WP2 and WP11.
- [ ] **Spatial platforms.** (a) Visium, Visium HD and Xenium. (b) Swap one for CosMx or MERSCOPE. Changes WP2.
- [x] **Workflow limits.** Decided 2026-12-24: (a), all three. (a) Effect sizes only for markers; pseudobulk only for differential expression; one sample per condition refused. (b) Relax any of them. Changes WP9 and WP10.
- [x] **Differential expression engine.** Decided 2026-12-25: (a). (a) PyDESeq2. (b) edgeR or limma through R, which adds an R runtime to every install. Changes WP10.
- [ ] **Reference-based labels.** (a) CellTypist as an optional extra. (b) Manual labels only in Phase 1. Changes WP9.
- [ ] **Steps left out.** (a) No doublet detection, ambient RNA correction or batch integration in Phase 1. (b) Add doublet detection as a quality-control step. Changes WP8.
- [x] **R users.** Decided 2026-12-30: (a). (a) Conversion notes in the user guide. (b) A converter command for Seurat and SingleCellExperiment objects. Changes WP6.
- [x] **Look.** Decided 2026-12-30: (a), restyled as in `docs/design/ui-redesign/design.md`. (a) Keep Carbon, as in the mock-up. (b) Another design system. Changes WP3 onward.

## Out of scope for this phase

- The container image and server mode (Phase 2), and the desktop app (Phase 3)
- Processing raw sequencing reads, and demultiplexing hashtag or probe counts
- Doublet detection, ambient RNA correction, batch integration, deconvolution and trajectories, unless the owner chooses (b) above
- P-values for cluster markers, and any test that treats cells as replicates
- Automatic or deformable image registration, and automatic detection of tissue microarray cores
- Transcript-level rendering and cell outlines for imaging platforms, until P1D-14 (in scope since 2026-12-30, owner)
- Reading Seurat or SingleCellExperiment objects directly
- User accounts, shared sessions and cloud hosting

## Sources

- [Single-cell and spatial tessellum: project and software requirements](https://claude.ai/artifact/DhPMHG6UMekmF1SGqev2gK), 2026-11-15
- [Explorer implementation specs for Claude Code](https://claude.ai/artifact/Lup2hU79arZKUotPqsNXt4), 2026-11-15
- [Explorer app mock-up](https://claude.ai/artifact/5qRLPs3tw8Qq7gx3L5VVz3), 2026-11-25
- Owner decisions on licence and the p-value flag, 2026-11-15

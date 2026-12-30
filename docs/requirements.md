# Single-cell and spatial tessellum: project and software requirements

Nov 15, 2026 · @Rodrigo

## Summary and assumptions

The project delivers one Python backend and one web interface for fast exploration of single-cell and spatial transcriptomics data on a laptop, shipped three ways in three phases. Phase 1 has two parts: an explorer first, then a guided analysis workflow. A third part, Phase 1C for tissue images, is in draft. Each phase reuses the code of the one before it, so only Phase 1 contains analysis and interface logic.

1. **Phase 1A, explorer package.** A Python package that starts a local server and opens the interface in a browser tab, for exploring processed data.
2. **Phase 1B, analysis workflow.** The same package gains guided steps from quality control to differential expression, each with its own diagnostic, plus sample and region metadata tools.
3. **Phase 2, container image.** The same package in an image for a lab server or a cluster, viewed from the laptop's browser.
4. **Phase 3, Electron wrapper.** A double-click desktop app that bundles the package and its Python runtime.

&#91;embedded content: architecture · 3 delivery phases over 1 shared core\]

Each phase wraps the same interface and server; the server reads the data on disk and never writes to it.

The work is built by Claude Code in 93 steps, one branch each, merged to `main` in order. The branch plan is at the end.

Several decisions were not settled in our discussion. The table lists what this document assumes; each is repeated under Open questions.

| Decision | Assumed here | Reason |
| --- | --- | --- |
| Name | "Tessellum"; package and command `tessellum` | Provisional (owner, 2026-12-24) |
| Role of the app | Explorer first (1A), then a guided standard workflow with a diagnostic at every step (1B) | A usable release early; diagnostics keep the analysis transparent |
| Users | First, bench biologists who are new to this analysis or not comfortable in Python or R (owner, 2026-12-28). Phases 1 and 2 are installed from a terminal, so there they are bioinformaticians | The desktop app of Phase 3 needs no terminal |
| Input formats | AnnData (`.h5ad`, `.zarr`) and SpatialData (`.zarr`); 10x Visium, Visium HD and Xenium outputs through a conversion command | The scverse formats built for on-disk access |
| Reference laptop | 16 GB RAM, 8 cores, integrated graphics | A typical lab laptop; all speed targets refer to it |
| Backend stack | Python 3.12 or later, FastAPI | Standard builds that the scientific stack supports today |
| Front-end stack | React, TypeScript, deck.gl for WebGL, Carbon design system | Your stated stack; deck.gl avoids hand-written WebGL |
| Licence | GPL-3.0-or-later | Fully open, and compatible with the GPL-licensed clustering libraries |
| Repository | One GitHub repository for all three phases, with GitHub Actions | One version number and one test suite across phases |

## Project requirements

The project succeeds if a researcher can open a one-million-cell dataset on the reference laptop and explore it smoothly, with linked single-cell and spatial views, without uploading data anywhere, and can take counts through a standard analysis in which every step shows its own diagnostic.

### Goals

- **G1. Speed on a laptop.** Interactive exploration of datasets up to 1 million cells on the reference laptop. Larger datasets open, drawn in part, but are not measured (owner, 2026-12-24).
- **G2. Both modalities together.** Embedding and spatial views of the same cells, linked by selection.
- **G3. Local-first.** Data is read from local disk and never leaves the machine.
- **G4. One codebase, three deliveries.** Package, container and desktop app run the same backend and interface.
- **G5. Free and open.** Open-source licence, public repository, no paid tier.
- **G6. A transparent standard workflow.** Quality control through differential expression, with a diagnostic at each step, every parameter recorded, and the whole run exportable as a script.

### In scope

- Opening datasets: cells or spots, metadata, embeddings, spatial coordinates, expression values and tissue images.
- Views: embedding scatter, spatial scatter with optional image underlay, and summary plots for selections.
- Colouring by metadata or gene expression; lasso and box selection; linked highlighting.
- Saving sessions and exporting selections, annotations and figures.
- A guided workflow: cell-level quality control, normalisation, PCA, UMAP, clustering, cluster markers, cell identification and differential expression.
- A built-in diagnostic for each workflow step, such as a scree plot, size-factor distributions, cluster purity and modularity, and a p-value histogram.
- Joining sample metadata to cells, including for multiplexed experiments.
- Spatial regions from GeoJSON, each with an ID, joined to region metadata, for layouts such as tissue microarrays.
- Aligning an external image or its annotations by an imported transform or by landmarks.

### Out of scope

- Processing raw sequencing reads, and demultiplexing hashtag or probe counts. The app starts from a count matrix with assignments already made.
- Doublet detection, ambient RNA correction, batch integration, deconvolution and trajectory analysis.
- P-values for cluster markers. Clusters are defined from the same data, so markers are reported as effect sizes only.
- Differential expression that treats cells as replicates. Tests between conditions use pseudobulk by sample.
- Automatic or deformable image registration, and automatic detection of tissue microarray cores.
- Transcript-level (molecule) rendering for imaging platforms. The app renders cells, spots and bins. *In scope since 2026-12-30 (owner), with cell outlines: see P1D-14 to P1D-17.*
- Reading Seurat or SingleCellExperiment objects directly. The documentation points to conversion tools.
- User accounts, multi-user permissions and cloud hosting.
- Editing source data. Results go to a separate analysis store; the source is never changed.

### Success criteria

| ID | Criterion | Measured by |
| --- | --- | --- |
| S1 | A 1-million-cell dataset shows its first view within 10 s of opening | Benchmark on the reference laptop |
| S2 | Pan and zoom hold 30 frames per second at 1 million points | Benchmark |
| S3 | Recolouring by a gene takes under 1 s at the 95th percentile, at 1 million cells | Benchmark |
| S4 | Backend memory stays under 4 GB while exploring a prepared 1-million-cell dataset | Benchmark |
| S5 | Every value shown matches the source file | Automated tests against direct reads with `anndata` |
| S6 | Install and launch work with one command each on Windows, macOS and Linux | Continuous integration on all three |
| S7 | The source dataset is byte-identical after any session | Checksum test |
| S8 | Each workflow step gives the same result as the equivalent direct `scanpy` call | Automated tests |
| S9 | Diagnostics modelled on `scran` and `bluster` agree with outputs from those R packages | Tests against reference outputs generated in R |
| S10 | An exported script reruns to the same results as the session that produced it | Automated test |
| S11 | The full workflow on 100 thousand cells finishes within 10 minutes | Benchmark on the reference laptop |

The speed figures are proposed targets. Step P1-02 builds the benchmark that confirms or revises them.

### Constraints

- **Built by Claude Code, reviewed by one person.** Your review depth is high for Python and low for React and WebGL. Front-end correctness therefore rests on automated tests, screenshots and benchmarks attached to every pull request.
- **Lean code.** Analysis-style code, not a framework: small modules, few abstractions, no speculative features.
- **Python style.** PEP 8 formatting and Google-style docstrings, enforced by the linter.
- **No heavy dependencies in the core.** PyTorch and similar libraries stay out of the default install.

### Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Front-end bugs you cannot spot in review | Wrong or misleading plots | Value-level tests through the API, end-to-end browser tests, screenshot comparisons |
| Speed targets not met with on-disk data | G1 fails | Benchmark from step P1-02; prepared store with gene-wise chunks; level-of-detail rendering |
| Users accept workflow defaults without thought | Poor analyses that look finished | Every parameter shown and recorded; a diagnostic and a short reading guide at each step |
| Reimplemented R diagnostics differ from the originals | Misleading purity, modularity or marker scores | Criterion S9; reference outputs you generate and check in R |
| A normal-looking p-value histogram is read as proof of validity | Overconfidence in results | The flag is advisory; its text says a normal shape does not validate the design |
| Regions misaligned with cells | Cells assigned to the wrong region or core | Overlay check, landmark residuals shown, counts of unassigned cells reported |
| Workflow grows beyond the listed steps | Schedule slips | Out-of-scope list above; changes need an update to this document |
| GPL-licensed clustering libraries | Bundled deliveries must carry source access and licence texts | Decided: the project is GPL-3.0-or-later; notices are added in P1-01 and checked at each release |
| Format drift in AnnData, SpatialData or vendor outputs | Files stop opening | Pinned versions, fixtures per platform, readers isolated behind one interface |
| Bundling Python in Electron proves fragile | Phase 3 slips | Decision spike as the first Phase 3 step; earlier phases do not depend on it |

## Phase 1A software requirements: explorer package

Phase 1A delivers a Python package, installable from its GitHub release, whose `launch` command starts a local server and opens the interface in the default browser. Its data layer, server and interface are the base that every later phase builds on.

### Components

| Component | Technology | Responsibility |
| --- | --- | --- |
| Command line | Python, Typer or `argparse` | `launch`, `prepare` and `info` commands |
| Data layer | `anndata`, `spatialdata`, `zarr`, NumPy | Lazy, read-only access to on-disk datasets |
| Server | FastAPI, Uvicorn | HTTP interface, binary responses, static files |
| Interface | React, TypeScript, Vite, deck.gl, Carbon | Views, selection, session state |
| Tests | `pytest`, Vitest, Playwright | Unit, interface-contract and end-to-end tests |

### Functional requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| P1-F1 | Open AnnData files in `.h5ad` and `.zarr` form without loading the expression matrix into memory | Must |
| P1-F2 | Open SpatialData `.zarr` stores and expose cells, spots or bins with their coordinates | Must |
| P1-F3 | `prepare` converts a dataset, or raw 10x Visium, Visium HD or Xenium output, into an optimised store with expression chunked by gene | Must |
| P1-F4 | `prepare` never modifies its input and writes to a separate path | Must |
| P1-F5 | `launch <path>` starts the server on a free local port and opens the browser | Must |
| P1-F6 | `info <path>` prints cell count, gene count, metadata columns, embeddings and spatial elements | Should |
| P1-F7 | Embedding view: WebGL scatter of any stored 2D embedding with pan and zoom | Must |
| P1-F8 | Spatial view: WebGL scatter in tissue coordinates, with a selector for sample or section | Must |
| P1-F9 | Colour either view by a categorical column, a continuous column, or one gene's expression | Must |
| P1-F10 | Gene search by symbol or identifier with autocomplete | Must |
| P1-F11 | Lasso and box selection in either view, highlighted in the other view at once | Must |
| P1-F12 | Named selection sets, and filtering by category values | Must |
| P1-F13 | Selection summary: cell counts and composition by any categorical column | Must |
| P1-F14 | Expression summary for a gene list across groups, as a dot plot and as violins | Should |
| P1-F15 | Rank genes between two selections by effect size, labelled exploratory, with no p-values | Should |
| P1-F16 | Tissue image shown under the spatial view from multiscale tiles | Should |
| P1-F17 | Save and reload a session file holding views, colouring and selections | Must |
| P1-F18 | Export a selection as CSV of cell identifiers, and annotations as a sidecar file | Must |
| P1-F19 | Export the current view as PNG and SVG | Should |
| P1-F20 | Level-of-detail rendering so datasets above 1 million points stay responsive | Should |

### Non-functional requirements

| ID | Requirement |
| --- | --- |
| P1-N1 | Meets success criteria S1 to S4 on the reference laptop |
| P1-N2 | Per-cell data travels as binary typed arrays; JSON is used only for metadata |
| P1-N3 | The server binds to `127.0.0.1` only and requires a random per-launch token |
| P1-N4 | The package makes no outbound network requests at run time unless the user starts a download |
| P1-N5 | Supported on Windows, macOS (Apple Silicon only) and Linux, Python 3.12 and later |
| P1-N6 | Default install excludes deep-learning libraries; vendor readers are optional extras |
| P1-N7 | The built interface ships inside the wheel; users need no Node.js |
| P1-N8 | The server's interface is described by a committed OpenAPI schema, and the front-end client is generated from it |
| P1-N9 | Long requests run off the main event loop and can be cancelled |
| P1-N10 | Errors reach the user as a plain message naming the file and the problem |
| P1-N11 | Python code passes `ruff` with PEP 8 rules and has Google-style docstrings on public functions |
| P1-N12 | Backend line coverage of at least 85%; every Must requirement has an automated test |
| P1-N13 | The interface is usable by keyboard and meets WCAG 2.2 AA contrast |

### Data and interfaces

- **Input.** AnnData with `obs`, `var`, `X` or a named layer, `obsm` embeddings and optional `obsm["spatial"]`; or a SpatialData store with a table and shapes or points for cells, spots or bins.
- **Prepared store.** A Zarr directory holding gene-chunked expression, quantised coordinates, precomputed level-of-detail indices and a manifest with the source checksum.
- **Cache.** Written under the user cache directory, never beside the source data.
- **Session file.** JSON with a schema version, dataset checksum, view state and selections.
- **HTTP interface.** Endpoints for dataset metadata, columns, coordinates, expression vectors, selection summaries, image tiles and health.

### Acceptance for Phase 1A

Phase 1A is complete when version 0.1.0 is released on GitHub, every Must requirement has a passing test on all three operating systems, and the benchmark report shows S1 to S4 met or lists agreed deviations.

## Phase 1B software requirements: analysis workflow

Phase 1B adds a guided workflow to the same package, from cell-level quality control to differential expression, in which every step shows a built-in diagnostic before the user moves on. It also adds sample and region metadata tools for multiplexed experiments and tissue microarrays. It is released as version 0.2.0.

### Principles

- **Nothing is hidden.** Every parameter is shown with its default, can be changed, and is recorded with the result.
- **Diagnostics come with the step.** A step is not marked complete until its diagnostic has been displayed.
- **Flags advise; they do not block.** Automatic flags, such as the p-value histogram check, warn the user and are saved in the record. The user decides what to do.
- **The source is never changed.** Results are written to a separate analysis store that points back to the source by checksum.
- **Established methods.** Steps call `scanpy` and related libraries; the app does not invent statistics.

### Workflow steps and their diagnostics

| ID | Step | Method | Built-in diagnostics | Priority |
| --- | --- | --- | --- | --- |
| WF-F1 | Cell-level quality control | Counts, genes detected and mitochondrial fraction per cell; fixed or median-absolute-deviation thresholds per sample; cells flagged, then excluded | Distributions per sample with thresholds; counts against genes; cells removed per sample and per reason | Must |
| WF-F2 | Normalisation | Library-size factors with log transform, or analytic Pearson residuals | Size-factor distribution per sample; residual variance against mean expression | Must |
| WF-F3 | Feature selection | Highly variable genes, or genes ranked by residual variance | Selected genes marked on the mean-variance plot; number selected | Must |
| WF-F4 | PCA | Principal components on the selected genes | Scree plot; top gene loadings; correlation of components with quality metrics | Must |
| WF-F5 | UMAP | Neighbour graph by a distance the user chooses, then UMAP, with a recorded seed | Side-by-side comparison of two parameter sets | Must |
| WF-F6 | Clustering | Leiden or Louvain at one or several resolutions | Modularity per resolution; pairwise modularity between clusters; neighbourhood purity per cluster; cluster sizes; composition by sample | Must |
| WF-F7 | Cluster markers | Pairwise effect sizes summarised per cluster, modelled on `scran::scoreMarkers` | Effect-size summaries per gene (mean, median, minimum, rank); dot plot of top markers; no p-values | Must |
| WF-F8 | Cell identification, manual | Labels assigned to clusters by the user | Marker dot plot beside the labels; record of each label change | Must |
| WF-F9 | Cell identification, reference-based | CellTypist models, downloaded on request | Confidence distribution; agreement between predicted labels and clusters | Should |
| WF-F10 | Differential expression | Pseudobulk by sample within a chosen cell group; condition plus one optional covariate; PyDESeq2 | Nominal p-value histogram with an automatic flag; cells per pseudobulk sample; sample-level PCA; dispersion plot | Must |

WF-F3 was not in your list. It is included because PCA needs a gene selection, and hiding that choice would break the first principle.

### Rules for differential expression

- **WF-F11 (Must).** A condition with one sample cannot be tested; the app says so and stops. Two samples per condition run with a warning; three or more run without one.
- **WF-F12 (Must).** The p-value histogram is drawn for every test. An automatic check flags shapes that suggest a problem, such as a rise toward 1 or a U shape.
- **WF-F13 (Must).** The flag is a prompt to investigate, not a verdict. Its text states that a normal-looking histogram does not prove the design is valid.
- **WF-F14 (Should).** Pseudobulk samples built from fewer than a set number of cells are flagged and can be excluded.

### Sample metadata, regions and registration

| ID | Requirement | Priority |
| --- | --- | --- |
| WF-F15 | Join a sample metadata table to cells by a sample key, for multiplexed experiments; report keys unmatched on either side | Must |
| WF-F16 | Import GeoJSON polygons as regions, each with an ID taken from a named property | Must |
| WF-F17 | Assign cells, spots or bins to regions by position; store the region ID as a column; report unassigned and doubly assigned items | Must |
| WF-F18 | Join a region metadata table by region ID, for example a tissue microarray core map; a region can serve as the sample for pseudobulk | Must |
| WF-F19 | Draw and edit regions in the spatial view and export them as GeoJSON | Should |
| WF-F20 | Regions declare their coordinate system; transforms stored in SpatialData are applied automatically | Must |
| WF-F21 | Import an affine transform matrix produced by another tool | Must |
| WF-F22 | Landmark registration: the user places three or more paired points, and the app fits a similarity or affine transform | Should |
| WF-F23 | Registration diagnostic: residual error per landmark and an overlay of the aligned image on the cells | Should |

No registration is needed when regions were drawn on the platform's own image, because that transform is already known. WF-F21 to WF-F23 apply only to annotations made on a different image.

### Running, recording and exporting

| ID | Requirement | Priority |
| --- | --- | --- |
| WF-F24 | Steps run as background jobs with progress and cancel; the interface stays responsive | Must |
| WF-F25 | Each step writes a record: method, parameters, seed, library versions, time and any flags raised | Must |
| WF-F26 | Export the record as a Python script that reruns the analysis outside the app | Must |
| WF-F27 | Export all diagnostics of a run as one HTML report | Should |
| WF-F28 | Each diagnostic carries a short note on how to read it | Should |
| WF-F29 | Every step is also callable from Python without the interface | Must |

### Non-functional requirements

| ID | Requirement |
| --- | --- |
| WF-N1 | Meets success criteria S8 to S11 |
| WF-N2 | Purity, modularity and marker effect sizes are tested against `bluster` and `scran` outputs on shared fixtures, within a stated numerical tolerance |
| WF-N3 | The R script that generates those reference outputs is committed with its session information |
| WF-N4 | Same input, parameters and seed give the same result on the same platform |
| WF-N5 | Pearson residuals are computed in chunks or on selected genes only; the full matrix is never made dense |
| WF-N6 | The workflow completes on 1 million cells within 16 GB of memory; run time is reported, not capped |
| WF-N7 | The only network access is a reference-model download the user starts; everything else works offline |
| WF-N8 | Clustering libraries are in the default install; the project licence is GPL-3.0-or-later |

### Acceptance for Phase 1B

Phase 1B is complete when version 0.2.0 is released on GitHub, every Must requirement has a passing test, S8 to S11 are met or have agreed deviations, and you have run the workflow on one real single-cell dataset and one real tissue microarray and compared the results with your own R analysis.

## Phase 1C software requirements: image channels and stains

Draft (2026-12-27), and part of version 1.0.0 (owner, 2026-12-27). Phase 1C lets the user read the tissue image: fluorescence channels one by one, and brightfield images by stain. It changes how an image is drawn, never a result. The steps are in `docs/specs/phase-1c.md`.

### Functional requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| IM-F1 | An image with separate channels is never drawn as if they were red, green and blue | Must |
| IM-F2 | Every channel of an image is kept, with the values and names it has in the source | Must |
| IM-F3 | Every image of a sample can be chosen | Must |
| IM-F4 | Several channels are drawn together, each in its own colour | Must |
| IM-F5 | Show, hide or solo each channel | Must |
| IM-F6 | Set each channel's minimum, maximum and gamma, over its histogram, with an automatic range | Must |
| IM-F7 | Samples share display settings, unless the user chooses otherwise | Should |
| IM-F8 | Display settings are saved in the session and listed on exported figures | Must |
| IM-F9 | Any colour for a channel, by hex code or colour wheel | Must |
| IM-F10 | Preset palettes friendly to colour blindness, one of them the default | Must |
| IM-F11 | A note when two visible channels have colours that are hard to tell apart | Should |
| IM-F12 | Separate a brightfield image into its stains, for H&E, H-DAB and others of two or three stains | Must |
| IM-F13 | View the original, one stain or the residual | Must |
| IM-F14 | Separated stains are labelled as for viewing, not measuring | Must |
| IM-F15 | Set a stain's colour, and the background, from a box on the image | Should |
| IM-F16 | Stain vectors are shown and can be edited and reset | Should |
| IM-F17 | Channel and stain views work on the image being placed by landmarks | Must |
| IM-F18 | Each image of a sample can be turned on and off by itself, and at most one is on at a time | Must |
| IM-F19 | The session keeps which image is on | Should |
| IM-F20 | Export the landmarks of an image to a file, as JSON or CSV, without folder names | Must |
| IM-F21 | Open such a file, check that it fits the image and dataset, and show the landmarks before anything is saved | Must |
| IM-F22 | Open the keypoints file that Xenium Explorer saves | Should |

### Non-functional requirements

| ID | Requirement |
| --- | --- |
| IM-N1 | Images are read and written in bands, never whole |
| IM-N2 | Stores prepared by version 0.2.0 still open |
| IM-N3 | Changing a colour, range, gamma or stain view for tiles already loaded makes no request, and holds the 30 frames per second of S2 |
| IM-N4 | Drawn pixels are tested against the same arithmetic in Python |

### Acceptance for Phase 1C

Phase 1C is complete when every Must requirement has a passing test, and you have looked at the three public images named in the spec: Xenium with four stains, H&E and IHC.

## Phase 1D software requirements: workbench and transcripts

Draft (2026-12-28), for the owner's review. Phase 1D puts the interface into one desktop workbench, adds choices and diagnostics to the workflow, and shows single transcripts. The steps are in `docs/specs/phase-1d.md`. It changes the methods of WF-F1, WF-F2, WF-F4, WF-F5 and WF-F6; analyses made before stay as they are.

### Functional requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| WB-F1 | Plots, map, settings, checks and code are in one window, without changing pages | Must |
| WB-F2 | Any step can be opened at any time, and shows its state | Must |
| WB-F3 | Every check is shown, flagged or not, and a flag can be marked as reviewed | Must |
| WB-F4 | The code for the settings as they are is shown, in Tessellum and scanpy form | Must |
| WB-F5 | Adaptive, fixed or no limits for each quality measure by itself | Must |
| WB-F6 | Quality measures follow the data, spike-ins and Xenium included; a usual one that is absent is named | Must |
| WB-F7 | The effect of a limit is shown before anything is stored | Must |
| WB-F8 | Quality measures per sample as a histogram with a choice of bins, a violin with a box, or a box plot | Must |
| WB-F9 | Diagnostic plots of Pearson residuals, whichever values the PCA uses | Must |
| WB-F10 | Library-size factors are always computed; markers and gene colours always use them, and the interface says so | Must |
| WB-F11 | Residuals are not scaled for the PCA unless the user asks | Must |
| WB-F12 | A scree plot with a cut that can be moved, any two components against each other, and loadings | Must |
| WB-F13 | Clustering on a shared-nearest-neighbour graph | Must |
| WB-F14 | Number of clusters, modularity and purity for each resolution, side by side | Must |
| WB-F15 | Optional stability of the clusters: ARI over repeated draws of part of the cells | Should |
| WB-F16 | A distance for each UMAP, with a check when it differs from that of the clusters | Must |
| WB-F17 | For each marker, what it is ranked by, its effect sizes and its strength, in a list that can be made longer | Must |
| WB-F18 | Tissue image, summaries, landmarks and regions work in the new window, also without an analysis | Must |
| WB-F19 | Single transcripts as points on the tissue, for chosen genes | Must |
| WB-F20 | Transcript density on a grid with an adjustable square | Must |
| WB-F21 | Filter transcripts by quality and by place; a field that the file lacks is said to be absent | Must |
| WB-F22 | The view says how many transcripts are drawn of how many; density counts them all | Must |
| WB-F23 | Numbers for each gene, the densest squares, and transcripts in selected cells | Should |
| WB-F24 | A start screen to open data by dropping, choosing or from a recent list | Must |

### Non-functional requirements

| ID | Requirement |
| --- | --- |
| WB-N1 | Analyses and sessions made by version 0.2.0 open, and their scripts reproduce them |
| WB-N2 | Every control works by keyboard and meets WCAG 2.2 AA in light and dark |
| WB-N3 | Usable at 1280 by 800 without scrolling the page |
| WB-N4 | The preview of a limit equals the step on every cell, and takes less than 200 ms on 100 thousand cells |
| WB-N5 | Transcripts are read in part, within the memory of S4 |
| WB-N6 | Panning over transcripts holds 30 frames per second, on a section of a size to be agreed |
| WB-N7 | Transcript points and counts equal a direct read of the source |

### Acceptance for Phase 1D

Phase 1D is complete when every Must requirement has a passing test, two or three bench biologists have taken a dataset from opening to labelled clusters, and you have looked at one real Xenium section with its transcripts.

## Phase 1E software requirements: the new interface

Accepted by the owner on 2026-12-30, with the design in `docs/design/ui-redesign/design.md` and the order of building in `docs/specs/phase-1e.md`. Phase 1E replaces the window of WB-F1 by two places. The other WB requirements stay, unless that spec says otherwise.

### Functional requirements

UI-F1 to UI-F14 are the owner's requests R1 to R14.

| ID | Requirement | Priority |
| --- | --- | --- |
| UI-F1 | A start window lists projects and opens new data | Must |
| UI-F2 | A project that cannot be found says so, and that it was removed or its path changed, and can be located | Must |
| UI-F3 | New data says what it holds; counts that were not processed offer the workflow | Must |
| UI-F4 | Each step of the workflow is a view of its own, and its place in the path is visible | Must |
| UI-F5 | Basic settings are in view; advanced ones are folded, with their values readable | Must |
| UI-F6 | Exploration opens once there is an embedding; clusters and cell types are optional | Must |
| UI-F7 | Exploration has up to four panes, and what each shows and is coloured by can be changed | Must |
| UI-F8 | Xenium images, outlines and transcripts are layers that are read in part, and the view says which part | Must |
| UI-F9 | Cells are highlighted by any stored column. Files made in R are converted first | Must |
| UI-F10 | A table is added to the cells by a chosen key, after a preview of the merge | Must |
| UI-F11 | Source files are never changed; every edit writes a new object | Must |
| UI-F12 | Regions from GeoJSON or shape files become samples, and are joined to their metadata | Must |
| UI-F13 | Selection by lasso, box and polygon, shown in every view | Must |
| UI-F14 | An embedding can be in a window of its own, resizable, beside the tissue | Must |
| UI-F15 | A comparison shows its samples before it is run, and the value of each sample for a gene | Must |

### Non-functional requirements

| ID | Requirement |
| --- | --- |
| UI-N1 | The ten checks of the design hold on every screen at 1280 by 800 |
| UI-N2 | Every control works by keyboard and meets WCAG 2.2 AA in light and dark |
| UI-N3 | A path is opened only from the data folder, or in the desktop app from the system's dialog |
| UI-N4 | Access to the app is kept in the tab only on this computer, and never given to another window |

## Phase 2 software requirements: container image

Phase 2 delivers an image that runs the Phase 1 package on a lab server or a cluster node, with the interface viewed from a laptop browser. It adds a server mode to the package and no new analysis or interface features.

### Functional requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| P2-F1 | Server mode in the package: configurable host, port and URL base path, with no browser launch | Must |
| P2-F2 | A data directory option that lists the datasets under one read-only folder and lets the user pick one | Must |
| P2-F3 | The access token is supplied by environment variable or generated and printed at start | Must |
| P2-F4 | A health endpoint for orchestration and job scripts | Must |
| P2-F5 | The image runs under Docker and Podman, and converts to an Apptainer image without changes | Must |
| P2-F6 | Works behind a reverse proxy, including Open OnDemand and JupyterHub proxy paths | Should |
| P2-F7 | Documented recipes: Docker on a server, a Slurm job with Apptainer, and an SSH tunnel from the laptop | Must |
| P2-F8 | `prepare` is runnable in the container as a batch job | Should |

### Non-functional requirements

| ID | Requirement |
| --- | --- |
| P2-N1 | Built from the released wheel of the same version; image tag equals package version |
| P2-N2 | Published for `linux/amd64` and `linux/arm64` |
| P2-N3 | Runs as a non-root user and with a read-only root filesystem |
| P2-N4 | Writes only to a cache directory set by environment variable, defaulting to the temporary directory |
| P2-N5 | Data is mounted read-only; the app never needs write access to it |
| P2-N6 | Thread and memory use respect the container's or job's limits |
| P2-N7 | Compressed image size of 1 GB or less |
| P2-N8 | One instance serves one user; several browser tabs from that user work at once |
| P2-N9 | Each release image passes a smoke test and a vulnerability scan in continuous integration |

### Not included

User accounts, TLS termination and multi-tenant hosting are left to the site's proxy or to an SSH tunnel. The token in P2-F3 is the only access control in the image.

### Acceptance for Phase 2

Phase 2 is complete when a tagged release publishes both architectures, the image passes the smoke test under Docker and as an unprivileged Apptainer run, and the three recipes in P2-F7 have been followed end to end on a real server.

## Phase 3 software requirements: Electron wrapper

Phase 3 delivers installers for a desktop app that starts the bundled backend itself and shows the same interface in its own window. The wrapper holds no analysis or view code; it manages the window, the backend process and the operating-system integration.

### Functional requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| P3-F1 | The app bundles a Python runtime and the Phase 1 package; users install nothing else | Must |
| P3-F2 | On start, the app launches the backend on a free local port with a fresh token and waits until it is healthy | Must |
| P3-F3 | On quit or crash, the backend process is stopped; no process is left running | Must |
| P3-F4 | If the backend exits unexpectedly, the app shows the error and offers a restart | Must |
| P3-F5 | Open datasets through a native file dialog, drag and drop, and a recent-files list | Must |
| P3-F6 | File associations for `.h5ad` files and prepared stores | Should |
| P3-F7 | Run `prepare` from the interface with progress and cancel | Should |
| P3-F8 | Connect to a remote server from Phase 2 by address and token | Should |
| P3-F9 | Backend logs are reachable from a menu item for bug reports | Must |
| P3-F10 | A notice of new versions, with a link to the release page; nothing is downloaded or installed by itself | Should |

### Non-functional requirements

| ID | Requirement |
| --- | --- |
| P3-N1 | Installers for macOS (Apple Silicon only), Windows x64 and Linux x64 |
| P3-N2 | Installers are unsigned (macOS: ad-hoc signature only). Each release has checksums, and instructions for the warning at the first start |
| P3-N3 | Electron security defaults: context isolation on, Node integration off, renderer sandboxed, strict content security policy |
| P3-N4 | The window loads only the local backend, or a remote server the user entered; no other remote content |
| P3-N5 | The update check is the only outbound request, and it can be turned off |
| P3-N6 | Cold start to a usable window within 8 s on the reference laptop, except the first start after an install or update, which shows a message explaining the wait |
| P3-N7 | Each app version pins one package version and uses the same interface build |
| P3-N8 | Installers are built and smoke-tested in continuous integration on clean machines |

### Cost

The project costs nothing: no paid accounts, certificates, runners or services. Installers are therefore unsigned, and macOS and Windows warn at the first start.

### Acceptance for Phase 3

Phase 3 is complete when the installers for all three targets install on clean machines by following the install guide, open the demo dataset, and leave no process running after quit.

## Working rules for Claude Code

Each step in the branch plan is one branch and one pull request, merged to `main` by you after its checks pass. These rules go into a `CLAUDE.md` file in the repository in step P1-01, so every session reads them.

### Repository layout

| Folder | Contents | First used |
| --- | --- | --- |
| `backend/` | Python package, tests | Phase 1 |
| `frontend/` | React interface, tests | Phase 1 |
| `benchmarks/` | Dataset generators, benchmark scripts, reports | Phase 1 |
| `docs/` | User documentation, decision records, this document | Phase 1 |
| `container/` | Image definition, recipes | Phase 2 |
| `desktop/` | Electron wrapper, installer configuration | Phase 3 |

### Branch and merge rules

1. Create the branch from an up-to-date `main`, named as in the plan, for example `p1/03-data-layer`.
2. Implement only that step's scope. Work that belongs to a later step waits for its own branch.
3. Open a pull request whose description lists the requirement IDs covered, the acceptance checks and their results.
4. Continuous integration must pass on Windows, macOS and Linux before review.
5. You review and squash-merge. Claude Code does not merge its own pull requests.
6. The next step starts only after the previous one is merged, unless the plan marks them as parallel.
7. A step that grows beyond about 600 changed lines of hand-written code is split, and the plan is updated in the same pull request.

### Definition of done for every step

- Tests for the new behaviour are in the same branch and pass.
- Linters and type checks pass: `ruff` for Python, ESLint and the TypeScript compiler for the interface.
- Public Python functions have Google-style docstrings.
- Any new dependency is named and justified in the pull request description.
- `CHANGELOG.md` and affected documentation are updated.
- Interface steps attach screenshots; steps that affect speed attach benchmark numbers against S1 to S4.
- No change to the requirements without an edit to the copy of this document in `docs/`.

### How review works when you cannot read the code closely

- **Numerical correctness** is tested at the server's interface: values returned are compared with direct reads through `anndata` on the same fixture.
- **Interface behaviour** is tested end to end with Playwright against a real backend and a small fixture.
- **Visual output** is checked by screenshot comparison on fixed fixtures.
- **A second opinion.** For steps marked high-risk in the plan, ask a fresh Claude Code session to review the pull request before you merge.

## Branch plan

The build is 93 steps: 15 in Phase 1A, 15 in Phase 1B, 8 in Phase 1C (draft), 18 in Phase 1D (draft), 26 in Phase 1E, 4 in Phase 2 and 7 in Phase 3. Steps run in the order listed unless noted, and each ends with a merge to `main`. Steps marked high-risk get the second-opinion review described above.

### Phase 1A: explorer package

| Step | Branch | Delivers | Done when |
| --- | --- | --- | --- |
| P1-01 | `p1/01-repo-scaffold` | Repository layout, `pyproject.toml`, linters, `CLAUDE.md`, licence, test workflow on three operating systems | The workflow passes on an empty package on all three |
| P1-02 | `p1/02-fixtures-benchmarks` | Seeded generators for single-cell and spatial test data at 10 thousand and 1 million cells; benchmark harness for S1 to S4 | Fixtures are reproducible by checksum; the harness runs and reports |
| P1-03 | `p1/03-data-layer` (high-risk) | Lazy read-only access to AnnData and SpatialData: metadata, embeddings, coordinates, expression (P1-F1, F2) | Values equal direct `anndata` reads; the 1-million fixture opens under the S4 limit |
| P1-04 | `p1/04-prepare-command` (high-risk) | `prepare` and `info` commands, prepared store, optional readers for Visium, Visium HD and Xenium (P1-F3, F4, F6) | Round-trip values are equal; source checksum is unchanged |
| P1-05 | `p1/05-api-server` | FastAPI server, binary endpoints, token, local binding, `launch` command, OpenAPI schema (P1-F5, N2, N3, N8) | Contract tests pass; schema is committed |
| P1-06 | `p1/06-frontend-scaffold` | React app shell, Carbon theme, generated API client, built assets served from the wheel (P1-N7) | `launch` shows a dataset summary; a Playwright smoke test passes |
| P1-07 | `p1/07-embedding-view` | WebGL embedding scatter, pan and zoom, categorical colouring, legend (P1-F7) | S2 is met on the 1-million fixture; screenshot test passes |
| P1-08 | `p1/08-expression-colouring` | Gene search, colouring by gene and by continuous column, colour-scale controls (P1-F9, F10) | S3 is met; displayed values match the source |
| P1-09 | `p1/09-spatial-view` | Spatial scatter for spots, bins and cells; sample selector (P1-F8) | Visium, Visium HD and Xenium fixtures render; an orientation test passes |
| P1-10 | `p1/10-linked-selection` (high-risk) | Lasso and box selection, linked highlighting, selection sets, category filters (P1-F11, F12) | Selecting in one view highlights the same cells in the other; counts match the backend |
| P1-11 | `p1/11-selection-summaries` (high-risk) | Composition, dot plot, violins, exploratory gene ranking (P1-F13 to F15) | Statistics equal reference values computed in tests; the exploratory label is present |
| P1-12 | `p1/12-image-underlay` | Multiscale tissue image under the spatial view (P1-F16) | Image and spots align within 1 pixel at full resolution on the fixture |
| P1-13 | `p1/13-session-export` | Session files; CSV, annotation, PNG and SVG export (P1-F17 to F19) | Reloading a session reproduces the view; S7 passes |
| P1-14 | `p1/14-performance` | Level-of-detail rendering, fixes from benchmarking, measured at 500,000 and 1 million cells (P1-F20, N1) | Benchmark report is committed with S1 to S4 met or deviations listed |
| P1-15 | `p1/15-docs-release` | User guide, README, publishing workflow, version 0.1.0 | One-command install and launch work from the package index on all three systems |

P1-09 can run in parallel with P1-08 once P1-07 is merged. P1-12 can run in parallel with P1-10 and P1-11.

### Phase 1B: analysis workflow

| Step | Branch | Delivers | Done when |
| --- | --- | --- | --- |
| P1B-01 | `p1b/01-analysis-store-jobs` (high-risk) | Analysis store separate from the source, step records, background jobs with progress and cancel, Python entry points (WF-F24, F25, F29) | A dummy step runs, cancels and records; the source checksum is unchanged |
| P1B-02 | `p1b/02-r-reference-outputs` | R script and committed outputs from `scran` and `bluster` on the fixtures; comparison helpers (WF-N2, N3) | You have run the script and checked the outputs; they are committed with session information |
| P1B-03 | `p1b/03-sample-metadata` | Sample metadata join with unmatched-key report (WF-F15) | Join tests pass, including duplicate and missing keys |
| P1B-04 | `p1b/04-cell-qc` | Quality metrics, thresholds, flag-then-exclude, diagnostics (WF-F1) | Metrics equal `scanpy`; excluded cells can be restored |
| P1B-05 | `p1b/05-normalisation-features` (high-risk) | Both normalisations, feature selection, diagnostics (WF-F2, F3, N5) | Results equal `scanpy`; memory stays bounded on the 1-million fixture |
| P1B-06 | `p1b/06-pca` | PCA, scree plot, loadings, correlation with quality metrics (WF-F4) | Components equal `scanpy` up to sign |
| P1B-07 | `p1b/07-umap` | Neighbour graph, UMAP, seed, two-run comparison (WF-F5) | Same seed reproduces the embedding; it appears in the embedding view |
| P1B-08 | `p1b/08-clustering` (high-risk) | Leiden and Louvain, modularity, pairwise modularity, purity, composition (WF-F6, N8) | Labels equal `scanpy`; purity and modularity agree with `bluster` references |
| P1B-09 | `p1b/09-cluster-markers` (high-risk) | Pairwise effect sizes and their summaries, dot plot (WF-F7) | Effect sizes agree with `scran::scoreMarkers` references; no p-values appear |
| P1B-10 | `p1b/10-cell-identification` | Manual labels; CellTypist with user-started download; diagnostics (WF-F8, F9, N7) | Predictions equal direct CellTypist calls; no network use without consent |
| P1B-11 | `p1b/11-pseudobulk-de` (high-risk) | Pseudobulk aggregation, design, PyDESeq2, replicate rules, p-value histogram and flag (WF-F10 to F14) | Results equal direct PyDESeq2; the flag fires on a constructed bad case and stays quiet on a good one |
| P1B-12 | `p1b/12-regions-geojson` | GeoJSON import, drawing, assignment, region metadata join (WF-F16 to F19) | A tissue microarray fixture assigns every cell to the right core |
| P1B-13 | `p1b/13-transforms-registration` (high-risk) | Coordinate systems, transform import, landmark fit, residuals, overlay (WF-F20 to F23) | A known transform is recovered within 1 pixel from landmarks on a fixture |
| P1B-14 | `p1b/14-script-report` | Script export, HTML diagnostics report, reading notes (WF-F26 to F28) | S10 passes: the exported script reproduces the session |
| P1B-15 | `p1b/15-workflow-release` | Scale and timing checks, user guide for the workflow, version 0.2.0 (WF-N1, N6) | S11 is met or a deviation is agreed; Phase 1B acceptance is met |

P1B-12 and P1B-13 depend only on P1B-01 and P1-09, so they can run in parallel with P1B-04 to P1B-11. P1B-02 needs you to run R; it can be done at any time before P1B-08.

### Phase 1C: image channels and stains (draft)

| Step | Branch | Delivers | Done when |
| --- | --- | --- | --- |
| P1C-01 | `p1c/01-four-channels` | Four-channel images no longer drawn in false colour (IM-F1) | A synthetic four-channel image shows its first channel in grey |
| P1C-02 | `p1c/02-channel-store` (high-risk) | Every channel in the store at its original values; every image can be chosen (IM-F2, F3, N1, N2) | Values equal the source for every channel; version 2 stores still open |
| P1C-03 | `p1c/03-channel-layer` (high-risk) | Channels combined on the graphics card, from tiles without loss (IM-F4, N3, N4) | Drawn pixels equal the Python reference; S2 holds while a range changes |
| P1C-04 | `p1c/04-channel-panel` | A switch per image, one on at a time; show, solo, range, gamma, session and figure legend, also while placing landmarks (IM-F5 to F8, F17 to F19) | End-to-end tests pass by mouse and by keyboard |
| P1C-05 | `p1c/05-channel-colours` | Colour wheel, hex code and palettes (IM-F9 to F11) | Tests pass; you have seen the presets on the public Xenium image |
| P1C-06 | `p1c/06-stain-views` (high-risk) | Stain and residual views, also while placing landmarks (IM-F12 to F14, F17) | Results equal scikit-image; drawn pixels equal the Python reference |
| P1C-07 | `p1c/07-stain-picking` | Stain colours from a box, editable vectors, guide page (IM-F15, F16) | Known vectors are recovered within 2 degrees; you have tried the public H&E and IHC images |
| P1C-08 | `p1c/08-landmark-files` | Export and open landmarks, to share a placement (IM-F20 to F22) | A second run places the image with an identical matrix from the file alone |

These steps can run in parallel with P3-04 to P3-06, and are merged before P3-07.

### Phase 1D: workbench and transcripts (draft)

| Step | Branch | Delivers | Done when |
| --- | --- | --- | --- |
| P1D-01 | `p1d/01-window` | The new window with everything the app does today (WB-F1, N2, N3) | Every end-to-end test that passed before still passes |
| P1D-02 | `p1d/02-step-frame` | Steps in groups, their settings and states (WB-F2) | Each of the six states has a test |
| P1D-03 | `p1d/03-checks` | Checks shown whether flagged or not, and reviews (WB-F3) | A review survives reopening, and later steps stay up to date |
| P1D-04 | `p1d/04-code-dock` | Code for the settings as they are (WB-F4) | The code shown for a step that was run is that of the saved script |
| P1D-05 | `p1d/05-qc-limits` (high-risk) | Limits and measures by kind of data, and a preview (WB-F5 to F7, N1, N4) | Preview and step agree on every cell |
| P1D-06 | `p1d/06-qc-screen` | Quality control screen (WB-F7, F8) | Tests pass, with screenshots of single-cell and Xenium data |
| P1D-07 | `p1d/07-residuals` | Residual diagnostics for both choices, and optional scaling (WB-F9 to F11, N1) | An analysis from 0.2.0 reproduces; S11 is met |
| P1D-08 | `p1d/08-normalise-pca-screens` | Normalisation, variable genes and PCA screens (WB-F9 to F12) | Tests pass, with screenshots for both kinds of values |
| P1D-09 | `p1d/09-snn-stability` (high-risk) | SNN graph and ARI on part of the cells (WB-F13 to F15, N1) | The graph agrees with `bluster`; S11 is met |
| P1D-10 | `p1d/10-cluster-screen` | Resolutions side by side (WB-F14, F15) | Tests pass at 5 and at 30 clusters |
| P1D-11 | `p1d/11-umap-distance` | A distance for each UMAP (WB-F16) | The script reproduces two layouts with different distances |
| P1D-12 | `p1d/12-markers-compare` | Marker table with strength, labels and comparison (WB-F17) | Columns equal the stored effect sizes; weak markers are marked |
| P1D-13 | `p1d/13-image-summaries` | Image, summaries, landmarks and regions in the window (WB-F18) | The old side panels are gone from the code |
| P1D-14 | `p1d/14-transcripts` (high-risk) | Reading transcripts and outlines (WB-F19, F21, N5 to N7) | Points and counts equal a direct read; the agreed target is met |
| P1D-15 | `p1d/15-transcript-points` | Points, genes and filters (WB-F19, F21, F22) | The same view always draws the same points |
| P1D-16 | `p1d/16-transcript-density` | Density grid (WB-F20, F22) | Counts equal the backend's at every square size |
| P1D-17 | `p1d/17-transcript-plots` | Numbers, densest squares and selection (WB-F23) | Every number equals pandas on the fixture |
| P1D-18 | `p1d/18-start-screen` | Start screen and native menu (WB-F24) | A dataset is opened without a terminal |

P1D-01 starts after P1C-07, and P1D-18 after P3-04. P1D-05, P1D-07 and P1D-09 depend on nothing. P1D-14 to P1D-17 are in scope, and wait for P1E-15 and P1E-26. Whether P3-07 waits for Phase 1D is open.

### Phase 1E: the new interface

| Step | Branch | Delivers | Done when |
| --- | --- | --- | --- |
| P1E-01 | `p1e/01-keep-from-p1d-19` | What P1D-19 solved apart from layout is in `main`, and its branch can go (UI-N4) | The full test suite passes, and the pull request lists every changed file of P1D-19 as kept or dropped, with the reason. The worktree and its branch are deleted only when the owner says so |
| P1E-02 | `p1e/02-pane-stores` | The state can hold several views. Nothing looks different (UI-F7) | Screenshots before and after are the same, and S2 and S3 are met |
| P1E-03 | `p1e/03-look` | The type, spacing and colours of the design, through Carbon's theme tokens (UI-N1, UI-N2) | The tests pass, with screenshots of today's screens in the new look |
| P1E-04 | `p1e/04-two-places` | Workflow and Explore are separate, with a switch in the header (UI-F6, WB-N1) | Every end-to-end test passes, changed only in how it finds a control, and the pull request lists where each control went |
| P1E-05 | `p1e/05-step-view` | One step, one view: the evidence, a few settings, one button (UI-F4, UI-F5, WB-F2, WB-F3) | The ten checks pass on every step, with a table of controls per view in the pull request |
| P1E-06 | `p1e/06-explore-frame` | One large view, one colour field, one legend. The old side panels are gone (UI-F6, UI-F9, WB-F18) | `LeftPanel`, `RightPanel` and `Toolbar` are gone from the code, the ten checks pass, and the owner has tried the app |
| P1E-07 | `p1e/07-panes` | One, two or four views, each showing what the user picks (UI-F7) | S2 holds with two panes, and the numbers for four are reported. If four miss it, stop and ask |
| P1E-08 | `p1e/08-polygon` | Select by points, and highlight a category with one click (UI-F9, UI-F13) | The tests pass |
| P1E-09 | `p1e/09-projects` | The app remembers what was opened, and knows when it is gone (UI-F1, UI-F2, UI-N3) | The tests pass, and a second session has reviewed the handling of paths |
| P1E-10 | `p1e/10-start-window` | Start from a project, not from a command (UI-F1, UI-F2) | The tests pass, with screenshots |
| P1E-11 | `p1e/11-what-was-found` | New data says what it holds, and the user decides whether to process it (UI-F3) | The facts are right for every fixture |
| P1E-12 | `p1e/12-file-dialog` | Open a file from anywhere on disk in the desktop app (UI-F1, P3-F5, WB-F24) | A dataset is opened without a terminal, and is byte-identical afterwards |
| P1E-13 | `p1e/13-other-files` | A 10x counts matrix opens. An RDS file is told what to do (UI-F3, UI-F9) | The owner has run the R script once |
| P1E-14 | `p1e/14-viewer-window` | The embedding in a window of its own, resizable, for a second screen, while the tissue fills the main one (UI-F14) | The tests pass, with frame rates at 1 million cells |
| P1E-15 | `p1e/15-desktop-window` | The same window in Electron (UI-F14) | Tried by hand on each system the project ships for, on two screens where there are two |
| P1E-16 | `p1e/16-joins` (high-risk) | Add any table to the cells by any key, and see the result before it is written (UI-F10, UI-F11, WB-N1) | The tests pass, and a second session has reviewed it |
| P1E-17 | `p1e/17-merge-preview` | Nothing is merged before the user has looked at it (UI-F10) | The tests pass, with screenshots of each |
| P1E-18 | `p1e/18-regions` | Cores of a tissue microarray become samples, with their own metadata (UI-F12) | The tests pass, and the owner has loaded one real array |
| P1E-19 | `p1e/19-run-to-umap` | An expert reaches the UMAP in two clicks, and can try other settings without losing a result (UI-F4, UI-F6) | The tests pass |
| P1E-20 | `p1e/20-exact-neighbours` | A choice of how neighbours are found (UI-F5) | The tests pass, with the times of both at 100 thousand cells |
| P1E-21 | `p1e/21-cell-types` | Name each cluster with its evidence in view (WB-F17, UI-F6) | The ten checks pass, with a screenshot of a cluster with only weak markers |
| P1E-22 | `p1e/22-file-clusters` | Markers and names for clusters that came with a file, without changing which cells they hold (UI-F6, UI-F9) | The tests pass |
| P1E-23 | `p1e/23-compare-plan` (high-risk) | The backend can say what a comparison will test, and keeps the counts behind each result (UI-F15) | The tests pass, and a second session has reviewed it |
| P1E-24 | `p1e/24-compare-setup` | The user sees the replicates before the test (UI-F15) | The ten checks pass |
| P1E-25 | `p1e/25-compare-result` | Effect sizes first, with the samples behind them (UI-F15) | The ten checks pass, with screenshots of a plain, a paired and an untested group |
| P1E-26 | `p1e/26-xenium-import` (high-risk) | Open a raw Xenium folder from the interface, without reading it whole into memory (UI-F8, WB-N5) | The example opens from the start window, with time, disk and peak memory in the pull request. If a part cannot be read within S4, stop and report |

P1E-01 to P1E-06 come first, and the owner tries the app after them. P1E-09, P1E-16, P1E-20, P1E-22 and P1E-23 can start at once. The spec says which open steps of Phase 1D these replace.

### Phase 2: container image

| Step | Branch | Delivers | Done when |
| --- | --- | --- | --- |
| P2-01 | `p2/01-server-mode` | Host, port, base path, data directory, token by environment, health endpoint, limit-aware threads (P2-F1 to F4, N6) | Tests pass behind a proxy prefix; a read-only data directory works |
| P2-02 | `p2/02-image` | Multi-stage image from the wheel, non-root, both architectures (P2-N1 to N5, N7) | A run with a read-only root filesystem passes the smoke test; size is within P2-N7 |
| P2-03 | `p2/03-apptainer-recipes` | Apptainer test, Slurm and SSH-tunnel recipes, proxy notes (P2-F5 to F8) | An unprivileged Apptainer run passes the smoke test; recipes are documented |
| P2-04 | `p2/04-image-release` | Release workflow to the registry, version tags, vulnerability scan (P2-N9) | A tagged release publishes both architectures |

### Phase 3: Electron wrapper

| Step | Branch | Delivers | Done when |
| --- | --- | --- | --- |
| P3-01 | `p3/01-runtime-decision` (high-risk) | Prototype and decision record on how to bundle Python: a standalone runtime with a locked environment, or a frozen executable | Record is merged with size and start-time measurements from all three systems |
| P3-02 | `p3/02-electron-shell` | Main process, window, security settings (P3-N3, N4) | The app shows the interface against a separately started backend |
| P3-03 | `p3/03-backend-lifecycle` (high-risk) | Start, readiness, shutdown, crash handling, logs (P3-F1 to F4, F9) | Tests find no leftover process after quit or forced crash on all three systems |
| P3-04 | `p3/04-native-integration` | File dialog, drag and drop, recent files, associations, `prepare` from the interface, remote connection (P3-F5 to F8) | End-to-end tests pass |
| P3-05 | `p3/05-installers` | Installer builds for the three targets in continuous integration (P3-N1, N8) | Unsigned installers pass a smoke test on clean machines |
| P3-06 | `p3/06-update-notice` | Checksums, first-start instructions, update notice (P3-F10, N2, N5) | A downloaded installer opens by following the instructions; the notice appears for a newer version |
| P3-07 | `p3/07-desktop-release` | Install guide, version 1.0.0 | Phase 1C and Phase 3 acceptance are met |

P3-01 can start any time after P1-05, so the bundling decision is known before Phase 3 begins.

## Open questions

The first four should be settled before step P1-01, because they change the scaffold. The rest can wait until the step named.

- [x] **Name.** What are the project and package called? `tessellum`, provisional; it is not published on PyPI (owner, 2026-12-24).
- [ ] **Licence.** Decided: GPL-3.0-or-later, because the Leiden and Louvain libraries are GPL-licensed. Say so if you meant a permissive licence such as MIT.
- [x] **Workflow limits.** Accepted, all three (owner, 2026-12-24). Do you accept the three limits written into Phase 1B: effect sizes only for cluster markers, pseudobulk only for differential expression, and no test for a condition with one sample?
- [ ] **Design system.** Keep Carbon, which suits a dense analysis tool, or choose another?
- [x] **Reference laptop.** Decided: the owner's MacBook Pro (Apple M1 Pro, 16 GB). Which machine will run the benchmarks, and does 16 GB with integrated graphics match it? Needed by P1-02.
- [ ] **Spatial platforms.** Are Visium, Visium HD and Xenium the right first three, or should CosMx or MERSCOPE replace one? Needed by P1-04.
- [ ] **Fixture data.** Which public datasets may be used as test fixtures, including one tissue microarray, and under what licences? Needed by P1-02 and P1B-12.
- [ ] **R users.** Is conversion guidance for Seurat and SingleCellExperiment objects enough, or is a converter needed? Needed by P1-15.
- [ ] **Steps left out.** Doublet detection, ambient RNA correction and batch integration are out of scope. Is that acceptable for your users' data? Needed by P1B-04.
- [ ] **Sample key for multiplexed data.** Which column or file identifies each cell's sample in your experiments? Needed by P1B-03.
- [ ] **Reference-based identification.** Is CellTypist the right method, given its models are mostly human and mouse immune and tissue atlases? Needed by P1B-10.
- [x] **Differential expression engine.** PyDESeq2, decided 2026-12-25. Is PyDESeq2 acceptable, or do you need results that match edgeR or limma? Needed by P1B-11.
- [ ] **Source of region files.** Which tool draws your GeoJSON regions, and on which image? This decides how much of the registration work is needed. Needed by P1B-12.
- [x] **Hosting for images.** GitHub's container registry (owner, 2026-12-25).
- [x] **Signing budget.** None: the project costs nothing, and installers are unsigned (owner, 2026-12-25).

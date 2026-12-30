# Phase 1E: the new interface

Accepted by the owner on 2026-12-30: the design, the decisions below and this order of building. The two questions at the end are open. No step is built.

## Context for every Phase 1E step

Phase 1E replaces the one-window workbench of Phase 1D by two places: **Workflow**, which makes results, and **Explore**, which looks at them. It adds a start window, panes, a window for the embedding, a preview for metadata, and lazy Xenium layers.

The design is in [design.md](../design/ui-redesign/design.md) and the [mock-up](../design/ui-redesign/mockup.html) shows it. What the owner asked for is in [brief.md](../design/ui-redesign/brief.md) (R1 to R14), and what it costs in [feasibility.md](../design/ui-redesign/feasibility.md). Take layout, controls and wording from the mock-up. Its data are made up, its statistics are illustrative and its HTML is not production code. Where this file and the design disagree, this file wins; where either disagrees with an earlier spec about the interface, the design wins.

### What was decided

The direction was accepted on 2026-12-30, and all of these with it (owner, 2026-12-30).

| Topic | Decision |
| --- | --- |
| Input data | Never changed, in any context. Every edit writes a new object |
| Compare: evidence | The step saves the summed counts and totals of every sample and group |
| Compare: patients with both conditions | *Compare within patients* is offered |
| Compare: order of genes | By size of the fold change, genes with few counts last; by p-value on request |
| Compare: patients with one side only | Kept in a paired design, and named |
| Compare: cores of one patient as samples | A warning; it does not block |
| Window for the embedding | After panes, before transcripts |
| P1D-19 (unmerged) | Reviewed; what is not layout is kept, the rest is dropped |
| Markers for clusters that came with a file | On every cell, without quality control, and the screen says so |
| RDS | Instructions for converting. Reading it stays out of scope |
| Neighbour search | *Exact* is added. annoy and hnsw wait until an analysis needs them, so the product does not show them |
| Shape files | Converted to a new GeoJSON when loaded |
| Desktop app | May open files anywhere on disk, through the system's file dialog |
| Transcripts and outlines | In scope (R8). This answers the first open question of Phase 1D |

### Rules

- The rules of Phase 1D stay: any step opens at any time, checks advise, the backend decides, every parameter is shown and recorded, one report, plain words. So do its rules for analyses made before.
- **The ten checks** of the design are part of *Done when* for every step that changes a screen: at most 10 controls at rest in Workflow and 12 in Explore with two panes, one filled button, at most four basic settings, evidence at least 60% of the width, no scrolling to reach the main action at 1280 by 800, and the others in `discussion.md`.
- **Nothing is lost by accident.** A step that removes a panel lists in its pull request where each control went. What the mock-up does not draw (drawn regions, landmarks and alignment, channels and stains, checks and reviews, code of a step, report and script, set operations, hiding a category, the sample picker, colour scale, session files, CSV) keeps working, in the place `design.md` gives it. If it gives none, stop and ask.
- The app works after every step. End-to-end tests move with the controls, in the same pull request.
- A step over about 600 hand-written lines is split, and says so.

### What happens to the open steps of Phase 1D

| Step | Now |
| --- | --- |
| P1D-04 Code | Stays, after P1E-05: the code opens from its step, not in a dock |
| P1D-05, P1D-07, P1D-09 | Stay as written: they are backend work and depend on nothing here |
| P1D-06, P1D-08, P1D-10, P1D-11 | Their content stays, in the frame of P1E-05. They wait for it. P1D-11's two layouts become *Compare another setting* |
| P1D-12 | Replaced by P1E-21 and P1E-23 to P1E-25. The strength of a marker goes to P1E-21 |
| P1D-13 | Replaced by P1E-06 |
| P1D-14 to P1D-17 | Stay, after P1E-15. Their controls go into *Layers* on a tissue pane, and outlines are drawn too |
| P1D-18 | Replaced by P1E-09 to P1E-12 |
| P1D-19 to P1D-22 (branch `docs/ux-review-steps`, not merged) | Not merged as steps. P1D-19: see P1E-01. P1D-20 to P1D-22: what still applies is in P1E-05 |

## Steps

Each step is one branch and one pull request. Sizes are estimates: S under 300 changed lines, M 300 to 600, L is to be split.

| Part | Step | Size | Waits for |
| --- | --- | --- | --- |
| A. The new frame | P1E-01 Keep from P1D-19 | S | |
| | P1E-02 Panes in the stores | M | P1E-01 |
| | P1E-03 Look | M | P1E-01 |
| | P1E-04 Two places | M | P1E-02, P1E-03 |
| | P1E-05 Workflow path and step view | L | P1E-04 |
| | P1E-06 Explore frame | L | P1E-04 |
| B. Explore | P1E-07 Panes | L | P1E-06 |
| | P1E-08 Polygon and legend | S | P1E-07 |
| C. Opening data | P1E-09 Projects (backend) | M | |
| | P1E-10 Start window | M | P1E-04, P1E-09 |
| | P1E-11 What was found | M | P1E-10 |
| | P1E-12 Desktop file dialog | M | P1E-10 |
| | P1E-13 Counts folders and converting | S | P1E-11 |
| D. The embedding's window | P1E-14 Viewer window | L | P1E-08 |
| | P1E-15 In the desktop app | S | P1E-14 |
| E. Your own data | P1E-16 Joins (high-risk) | L | |
| | P1E-17 Merge preview | M | P1E-05, P1E-16 |
| | P1E-18 Regions and shape files | M | P1E-17 |
| F. Workflow | P1E-19 Run to UMAP, and copies | M | P1E-05 |
| | P1E-20 Exact neighbour search | S | |
| | P1E-21 Cell types | L | P1E-05, P1E-22 |
| | P1E-22 Markers for a file's clusters | M | |
| | P1E-23 Compare: what will be tested (high-risk) | L | |
| | P1E-24 Compare: before running | M | P1E-05, P1E-23 |
| | P1E-25 Compare: the result | L | P1E-24 |
| G. Xenium | P1E-26 Importing a Xenium folder (high-risk) | L | P1E-11 |
| | P1D-14 to P1D-17 | | P1E-15, P1E-26 |

Part A comes first and in order; P1E-05 and P1E-06 can swap. **The owner tries the app after part A**, before anything is built on it. After that, parts B to F are independent of each other except where the table says so. P1E-09, P1E-16, P1E-20, P1E-22 and P1E-23 are backend work, change no screen, and can start at once.

### P1E-01 Keep from P1D-19

Branch `p1e/01-keep-from-p1d-19`. Covers UI-N4.

**Goal.** What P1D-19 solved apart from layout is in `main`, and its branch can go.

**Build.**

- Review the uncommitted work in the worktree `p1d-19` line by line: it was stopped half-way and never reviewed. Take over by hand, not by merging.
- Keep: the token in the tab's `sessionStorage` on this computer only, and dropped when refused (owner, 2026-12-29); the message when access is lost; names of embeddings and outputs that say where they come from; showing a step's result unless the user chose another view meanwhile; no "not in the data" before the data was read; and their tests.
- Drop: `MapLegend`, changes to the docks and tabs, and their styles. The legend covered cells.
- `phase-1a.md` changes with the token.

**Tests.** Those of P1D-19 for the kept parts. Under a path prefix or on another host nothing is written to storage.

**Done when.** The full test suite passes, and the pull request lists every changed file of P1D-19 as kept or dropped, with the reason. The worktree and its branch are deleted only when the owner says so.

### P1E-02 Panes in the stores

Branch `p1e/02-pane-stores`. Depends on P1E-01. Covers UI-F7.

**Goal.** The state can hold several views. Nothing looks different.

**Build.** Split `state/view` into *colouring* (once, per cell) and *pane* (data, positions, camera). `state/lod`, hover and control ids are keyed by pane. `EmbeddingView` and `SpatialView` take a pane id. Sessions of today still open.

**Tests.** The end-to-end tests pass unchanged. Vitest: two panes hold different embeddings and cameras, and share colours and selection. A 0.2.0 session opens.

**Done when.** Screenshots before and after are the same, and S2 and S3 are met.

### P1E-03 Look

Branch `p1e/03-look`. Depends on P1E-01. Covers UI-N1, UI-N2.

**Goal.** The type, spacing and colours of the design, through Carbon's theme tokens.

**Build.** Tokens for light and dark, small controls, IBM Plex, hairlines, one accent. No override of Carbon's own classes unless a token cannot do it; each one is listed.

**Tests.** Axe in light and dark. Contrast of the token pairs in a unit test: text 4.5:1, borders of controls 3:1.

**Done when.** The tests pass, with screenshots of today's screens in the new look.

### P1E-04 Two places

Branch `p1e/04-two-places`. Depends on P1E-02 and P1E-03. Covers UI-F6, WB-N1.

**Goal.** Workflow and Explore are separate, with a switch in the header.

**Build.** A `place` in the state and the session; no router. Today's parts move to one or the other unchanged. Explore is available once any embedding exists, also one from the file, or without processing for the tissue. The menu bar becomes the project menu and `⋯`; shortcuts and the command list stay in `state/commands.ts`.

**Tests.** Playwright: the switch by mouse and keyboard; a run goes on while the user explores; the place after a reload.

**Done when.** Every end-to-end test passes, changed only in how it finds a control, and the pull request lists where each control went.

### P1E-05 Workflow path and step view

Branch `p1e/05-step-view`. Depends on P1E-04. Covers UI-F4, UI-F5, WB-F2, WB-F3.

**Goal.** One step, one view: the evidence, a few settings, one button.

**Build.**

- The path: Samples, Quality control, Normalise, Variable genes, PCA, UMAP, then Clusters and Cell types, then Compare, with the states and one line each of the design. The neighbour graph shares the UMAP view, with its settings under its own heading and "clusters use it too". `n_pcs` is there, because it is the graph's.
- Each parameter says in its schema whether it is basic or advanced, and when it applies. The fold *Advanced* gives its values while closed, and marks those that were changed.
- The states of a step view as in the table of the design, *Run up to here* included. A changed early step names what goes out of date before it is run.
- From P1D-20 to P1D-22: a missing setting is named and Run is off; a setting with one candidate is filled in and says so, except a condition, its direction and a batch column; plain titles from the backend, with the code name beside them; help behind a button.
- Checks and reviews, "how to read this" and the code are folded lines under the evidence.
- The old step list, the right dock's Step tab and the code dock go.

**Split.** (1) Schema marks and form. (2) Path and view. (3) States and re-running.

**Tests.** Every parameter of every step has a mark and is shown or in a closed fold's line. Playwright: each state; a step opened before any other; an early step changed and run again; everything by keyboard. The report's tests pass.

**Done when.** The ten checks pass on every step, with a table of controls per view in the pull request.

### P1E-06 Explore frame

Branch `p1e/06-explore-frame`. Depends on P1E-04. Covers UI-F6, UI-F9, WB-F18.

**Goal.** One large view, one colour field, one legend. The old side panels are gone.

**Build.** The toolbar and legend of the design; one search for columns and genes; the bar of a selection, which appears only with one; channels and stains in *Layers*; cell sets and set operations under *Saved selections*; summaries from the bar of a selection. A highlighted category is a selection.

**Tests.** Those of Phase 1C and of the summaries pass, changed only in how they find a control. Works without an analysis.

**Done when.** `LeftPanel`, `RightPanel` and `Toolbar` are gone from the code, the ten checks pass, and **the owner has tried the app**.

### P1E-07 Panes

Branch `p1e/07-panes`. Depends on P1E-06. Covers UI-F7.

**Goal.** One, two or four views, each showing what the user picks.

**Build.**

- Layouts: one, two side by side, two stacked, four. A pane shows an embedding, any two components, or the tissue of a sample. The border between panes is `Divider`.
- One deck.gl instance per pane, four at most. The point budget is shared among them.
- One colouring for all. *Colour this pane by…* gives a pane its own, with a small legend outside the cells and *Use shared colour*.
- Selected cells carry a ring, whatever the colours. Zero expression, unselected cells and cells set aside look different from each other. Expressing cells are drawn last.

**Tests.** Playwright: every layout; a pane with its own colour; a lasso in one shows in all, with the same count. Cells hidden in a pane are not selected there. Benchmark: four panes at 1 million cells.

**Done when.** S2 holds with two panes, and the numbers for four are reported. If four miss it, stop and ask.

### P1E-08 Polygon and legend

Branch `p1e/08-polygon`. Depends on P1E-07. Covers UI-F9, UI-F13.

**Goal.** Select by points, and highlight a category with one click.

**Build.** `'polygon'` in `state/selection`: click adds a corner, Enter or double click closes, Backspace removes one, Escape stops, also when the focus left the view. Corners are in data coordinates. A legend entry highlights its cells, Shift adds, with counts. The bar says how many selected cells are in samples not shown.

**Tests.** The cells equal the backend's for the same corners, before and after zooming. Keyboard users can select by category.

**Done when.** The tests pass.

### P1E-09 Projects (backend)

Branch `p1e/09-projects`. Covers UI-F1, UI-F2, UI-N3.

**Goal.** The app remembers what was opened, and knows when it is gone.

**Build.** A list in the workspace: name, path, kind, cells, last opened, last step, and whether it is found. Routes to list, open, locate and remove from the list; removing deletes nothing else. Locating compares the checksum before earlier analyses are attached; a different file is refused as a different dataset. Opening by path only in desktop mode; elsewhere only inside the data folder. Without either, a path in a request is refused.

**Tests.** Moved, deleted, changed and unreadable files; a drive that is not there. A path outside the data folder, `..` and symbolic links are refused outside desktop mode. S7 passes.

**Done when.** The tests pass, and a second session has reviewed the handling of paths.

### P1E-10 Start window

Branch `p1e/10-start-window`. Depends on P1E-04 and P1E-09. Covers UI-F1, UI-F2.

**Goal.** Start from a project, not from a command.

**Build.** The list, *Open data…*, and the message of the design for a missing project: "This project cannot be found. It has either been removed from this machine or the path to it has changed.", with the path, *Locate…* and *Remove from list*. All projects from the project menu. In a browser, *Open data…* lists the data folder. A project opens where it was left.

**Tests.** Playwright: open, reopen, a missing project located and removed, by keyboard too.

**Done when.** The tests pass, with screenshots.

### P1E-11 What was found

Branch `p1e/11-what-was-found`. Depends on P1E-10. Covers UI-F3.

**Goal.** New data says what it holds, and the user decides whether to process it.

**Build.** `GET /api/dataset` gains facts: where raw counts are, checked on a sample of cells and saying so; stored embeddings and cluster columns; images, outlines and transcripts. The screen of the design, with *Start workflow* and *Explore without processing*. It appears at the first opening, from the project menu, and when a source file changed. Without raw counts the workflow is not offered, and the reason is given.

**Tests.** Raw, normalised, processed, counts in a layer, and no counts. No text says that cells were or were not filtered.

**Done when.** The facts are right for every fixture.

### P1E-12 Desktop file dialog

Branch `p1e/12-file-dialog`. Depends on P1E-10. Covers UI-F1, P3-F5, WB-F24.

**Goal.** Open a file from anywhere on disk in the desktop app.

**Build.** The parts of P3-04 that open data: native dialog, dropping, `open-file`, arguments. The recent list is that of P1E-09, not a second one. Only the main process gives paths to the backend. The native menu is made from `state/commands.ts`. File association and the remote connection stay in P3-04.

**Tests.** Playwright Electron for each way of opening. An unknown command id, and a path that did not come from the dialog, are ignored.

**Done when.** A dataset is opened without a terminal, and is byte-identical afterwards.

### P1E-13 Counts folders and converting

Branch `p1e/13-other-files`. Depends on P1E-11. Covers UI-F3, UI-F9.

**Goal.** A 10x counts matrix opens. An RDS file is told what to do.

**Build.** A 10x matrix (`.h5` or folder) is written to a new `.h5ad` by a job. For RDS: that it must be converted, a script to copy for Seurat, SingleCellExperiment and SpatialExperiment, and what R needs, from `docs/guide/from-r.md`. The script is run on an example of each kind before it is shipped.

**Tests.** Values equal `scanpy.read_10x_h5` and `read_10x_mtx`. The source is unchanged.

**Done when.** The owner has run the R script once.

### P1E-14 Viewer window

Branch `p1e/14-viewer-window`. Depends on P1E-08. Covers UI-F14.

**Goal.** The embedding in a window of its own, resizable, for a second screen, while the tissue fills the main one.

**Build.**

- `popout.html`, a small page of its own: view, colour, legend, tools, fit, count, *Clear*, project name. One at a time, for an embedding.
- The main window sends positions, colours and the camera by `postMessage` to that window, and checks the origin of what returns. The viewer makes no request, holds no token and does not read `sessionStorage`; `noopener` cannot be used, so a test proves this.
- Closing it returns the pane. If the main window closes or reloads, so does the viewer. If the browser blocks it, the pane stays and a line says so.

**Split.** (1) Page and messages. (2) Tools, colour and selection.

**Tests.** Playwright with two pages: a lasso in the viewer shows in the tissue, with the same count, and the other way round; reload and close of each. Messages from another origin are ignored.

**Done when.** The tests pass, with frame rates at 1 million cells.

### P1E-15 In the desktop app

Branch `p1e/15-desktop-window`. Depends on P1E-14. Covers UI-F14.

**Goal.** The same window in Electron.

**Build.** `setWindowOpenHandler` allows only the backend's own `popout.html`: sandboxed, no preload, the same guards on navigation. Everything else is handled as today. *Reload* in the menu acts on the main window.

**Tests.** Playwright Electron: the viewer opens; any other address does not open in the app.

**Done when.** Tried by hand on each system the project ships for, on two screens where there are two.

### P1E-16 Joins (high-risk)

Branch `p1e/16-joins`. Covers UI-F10, UI-F11, WB-N1.

**Goal.** Add any table to the cells by any key, and see the result before it is written.

**Build.**

- A step with a list of joins and labels, each with its own undo. The columns are written to the analysis, never to the source. An analysis is made at the first write if there is none.
- `preview` stores nothing and calls the same function as the step. It gives: cells with a row and values with none; keys used and unused; repeated keys; each new column with type, number of values and examples; clashes of names; the first rows.
- A name that exists gets a new one. A repeated key is refused, and named. Values are matched exactly, with *ignore case* as a choice; near matches (spaces, case, leading zeros) are pointed out and never made silently.
- Undoing or changing a join puts the steps that read its columns out of date.
- Records of `sample_metadata` still open, and their scripts reproduce them.

**Tests.** The preview equals the step, with `hypothesis`, and both equal pandas. Keys that are numbers in one and text in the other. S7 and S10 pass.

**Done when.** The tests pass, and a second session has reviewed it.

### P1E-17 Merge preview

Branch `p1e/17-merge-preview`. Depends on P1E-05 and P1E-16. Covers UI-F10.

**Goal.** Nothing is merged before the user has looked at it.

**Build.** The dialog of the design, from *Samples* and from *Add data* in the project menu. The button says how many columns are added. What was joined is listed in *Samples*, with undo.

**Tests.** Playwright: a table that fits, values without a row, a clash, a repeated key, cancel, undo. Closing the dialog writes nothing.

**Done when.** The tests pass, with screenshots of each.

### P1E-18 Regions and shape files

Branch `p1e/18-regions`. Depends on P1E-17. Covers UI-F12.

**Goal.** Cores of a tissue microarray become samples, with their own metadata.

**Build.** GeoJSON, or a shape file as a zip, which is converted to a new GeoJSON. Outlines are shown on the tissue first, with the unit of their coordinates and the field with the name. A dry run counts cells inside, in none and in several. *Use these regions* makes each a sample; the core table is joined as in P1E-17. Outlines that hold no cell cannot be used, and the unit is offered as the likely reason. Drawn regions and landmarks stay available here. A zip is checked for its size and its paths before it is read.

**Tests.** The same outlines as GeoJSON and as a shape file give the same cells. Pixels and micrometres. The dry run equals the step.

**Done when.** The tests pass, and the owner has loaded one real array.

### P1E-19 Run to UMAP, and copies

Branch `p1e/19-run-to-umap`. Depends on P1E-05. Covers UI-F4, UI-F6.

**Goal.** An expert reaches the UMAP in two clicks, and can try other settings without losing a result.

**Build.** *Run all steps to UMAP…* lists every setting first, and uses the queue of the window; a line says that closing the window stops after the running step. `POST /api/runs/{run}/copy`, and *Work on a copy first* before an early step is run again. *Compare another setting* in the UMAP view.

**Tests.** The records equal those of the steps run one by one. A failure stops the queue. A change in the copy leaves the original as it was.

**Done when.** The tests pass.

### P1E-20 Exact neighbour search

Branch `p1e/20-exact-neighbours`. Covers UI-F5.

**Goal.** A choice of how neighbours are found.

**Build.** A parameter of `neighbours`: *pynndescent*, as today and the default, or *exact*. It is recorded and in the script. Exact search says how long it may take for many cells. The names leave room for annoy and hnsw.

**Tests.** Exact equals scikit-learn's brute-force neighbours. Old records read as pynndescent, with identical results.

**Done when.** The tests pass, with the times of both at 100 thousand cells.

### P1E-21 Cell types

Branch `p1e/21-cell-types`. Depends on P1E-05 and P1E-22. Covers WB-F17, UI-F6.

**Goal.** Name each cluster with its evidence in view.

**Build.** The view of the design: a table of clusters with a name field each, the markers of the chosen cluster, the embedding and the tissue. Rank by AUC, by the closest cluster, or by fold change; the list can be made longer; the strength of P1D-12 and its limit. Choosing a gene colours both views. A name is recorded with Enter, and can be undone. Selected cells can be named from Explore.

**Tests.** Every number equals the stored summary. A name changes every legend. No p-value appears. All by keyboard.

**Done when.** The ten checks pass, with a screenshot of a cluster with only weak markers.

### P1E-22 Markers for a file's clusters

Branch `p1e/22-file-clusters`. Covers UI-F6, UI-F9.

**Goal.** Markers and names for clusters that came with a file, without changing which cells they hold.

**Build.** `markers` runs without quality control when its groups are a column of the file. It then uses every cell with a group, and the size factors of all those cells. The record and the screen say "every cell, none set aside". Naming needs no earlier step.

**Tests.** Equal to a direct calculation on all cells. With an analysis that has quality control, results are the same as today. The script reproduces both.

**Done when.** The tests pass.

### P1E-23 Compare: what will be tested (high-risk)

Branch `p1e/23-compare-plan`. Covers UI-F15.

**Goal.** The backend can say what a comparison will test, and keeps the counts behind each result.

**Build.**

- A dry run that stores nothing and shares its code with `de`: cells for each sample and group, which groups will be tested and why others will not, pairs, cores of one patient, everything left out, and the columns that can be groups, samples and condition. All words come from Python.
- `de` saves the summed counts and the total of every sample and group, also those that are not tested. An older result says that it must be run again to show them.
- The route of genes gives the standard error, the p-value and all genes, and a reason where a value is missing.
- A column *patient × condition*. A sample that is unmatched in either stays unmatched, so that doublets do not come back.
- An empty list of groups from the interface is refused. In old records it still means all.

**Split.** (1) Dry run. (2) Saved counts and genes. (3) Paired column.

**Tests.** The dry run agrees with the step on every group. Sums equal pandas. Swapping test and reference changes the sign of every fold change. Results of today's fixtures are identical. A paired fixture with unmatched samples. S10 passes.

**Done when.** The tests pass, and a second session has reviewed it.

### P1E-24 Compare: before running

Branch `p1e/24-compare-setup`. Depends on P1E-05 and P1E-23. Covers UI-F15.

**Goal.** The user sees the replicates before the test.

**Build.** The settings and the table of the design, and its states. Test and reference are never filled in. With cores as samples, the warning. With a patient on both sides, *Compare within patients*; it counts pairs, and names patients with one side only.

**Tests.** Playwright: each state; one sample a side is not tested, and says so; Run is off with no group; the counts equal the dry run.

**Done when.** The ten checks pass.

### P1E-25 Compare: the result

Branch `p1e/25-compare-result`. Depends on P1E-24. Covers UI-F15.

**Goal.** Effect sizes first, with the samples behind them.

**Build.** Groups, genes and one gene with a dot for each sample, and the table under it. Sorted by fold change, few counts last and grey; or by p-value. *Read with care* stays with a group that has two samples or pairs a side. The checks and today's plots in one fold; there is no volcano plot. *Show gene in Explore* colours by that gene and highlights that group. CSV of one group in `⋯`. The report keeps working.

**Tests.** Every number equals the stored result. The dots equal the saved sums. No gene that passes is given as a result, with its plots. `report.spec.ts` passes.

**Done when.** The ten checks pass, with screenshots of a plain, a paired and an untested group.

### P1E-26 Importing a Xenium folder (high-risk)

Branch `p1e/26-xenium-import`. Depends on P1E-11. Covers UI-F8, WB-N5.

**Goal.** Open a raw Xenium folder from the interface, without reading it whole into memory.

**Build.** Today `tessellum prepare` reads the folder into memory. Measure first, on the 10x example, which parts can be read by band or by batch: images, counts, outlines and transcripts. Then import as a job, with progress and cancel, into a new store in the workspace. Record the choice in `docs/decisions/`. Transcripts wait for P1D-14, which builds their index.

**Tests.** The same store as `prepare` gives today. Peak memory within S4. Cancelling leaves nothing half-written that opens. S7 passes.

**Done when.** The example opens from the start window, with time, disk and peak memory in the pull request. **If a part cannot be read within S4, stop and report.**

## Acceptance

- Every request R1 to R14 is met, or met as `design.md` says.
- Someone who has not seen the design finds a cluster in the tissue of a processed file, and takes counts to a UMAP, without help. What stopped them is written up in `docs/validation/`.
- An analysis made with version 0.2.0 opens and exports a script that reproduces it.
- S1 to S11 are met, or a deviation is agreed.

## Out of scope for Phase 1E

- Reading RDS files, and annoy or hnsw.
- More than four panes, or more than one window beside the main one.
- Comparing in a design with more than one covariate.
- What Phase 1D leaves out.

## Open questions

The recommended answer is first.

- [ ] **Release.** (a) 1.0.0 waits for parts A to F, because these are the screens its users meet; Xenium transcripts follow in 1.1.0. (b) It also waits for part G. (c) It ships with part A to C only. Changes what P3-07 waits for.
- [ ] **Size of a real section.** (a) You name the largest Xenium section you use, and it is the target for P1E-26 and P1D-14. (b) A target set after the first measurements. Needed by P1E-26.

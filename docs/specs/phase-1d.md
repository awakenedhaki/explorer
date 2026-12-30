# Phase 1D: workbench and transcripts

Draft for the owner's review, 2026-12-28. P1D-01 is built; the rest is a proposal until accepted.

## Context for every Phase 1D step

Phase 1D turns the three-panel page into a desktop workbench. Plots and tissue are in the centre, the open step's settings and checks on the right, and its code below. It also gives quality control, normalisation, clustering and UMAP the choices and diagnostics they lack, and shows individual transcripts.

The [design brief](https://claude.ai/artifact/QE76bzNm7Fj4JZSqGg4RiW) describes each screen, and the [mock-up](https://claude.ai/artifact/YWFoSXcuMP5zH9D8eguMky) shows them. "Frame 5" below means frame 5 of its Workbench page. Take layout, controls and wording from the mock-up. Its data are simulated and its HTML is not production code. Where this file and the mock-up or the brief disagree, this file wins.

### What was decided

| Topic | Decision |
| --- | --- |
| First users | Bench biologists who are new to this analysis, or not comfortable in Python or R (owner, 2026-12-28) |
| Character | A workbench in the manner of QuPath, not a guided path (owner, 2026-12-28) |
| Quality control | Adaptive or fixed limits, chosen for each measure. The measures depend on the kind of data. Histogram per sample with a choice of bins, or a violin with a box, or a box plot (owner, 2026-12-28) |
| Library size | Always computed, whatever the PCA uses, because marker detection uses it (owner, 2026-12-28) |
| Pearson residuals | Shown with their diagnostic plots. Not scaled for the PCA by default; scaling stays an option (owner, 2026-12-28) |
| Steps | PCA is a step of its own, with scree plot, loadings and components against each other. The SNN graph and Leiden follow, then UMAP (owner, 2026-12-28) |
| Clustering | Purity, modularity and number of clusters per resolution, with an optional ARI on part of the cells (owner, 2026-12-28) |
| UMAP | The user sets its distance (owner, 2026-12-28) |
| Markers | How genes are ranked, and their effect sizes, are visible. The list can be made longer (owner, 2026-12-28) |
| Code | Stays visible while the user works (owner, 2026-12-28) |
| Map | Shows the result of the step the user just ran, unless they changed the view meanwhile (owner, 2026-12-29) |
| Reload | Access is kept in the tab when the app runs on this computer; elsewhere a message says how to open it again (owner, 2026-12-29) |
| Opening a step | Shows its plots alone, except where the result is on the map (owner, 2026-12-29) |
| Summaries of a selection | Opened from the bar of the selection, whichever tab is open (owner, 2026-12-29) |
| Transcripts | Points at their positions, or a density grid with an adjustable square. Making it fast is a separate agent's task (owner, 2026-12-28) |

Steps P1D-19 to P1D-22 were added on 2026-12-29, after a review of the interface as it was built up to the first part of P1D-03. It walked from opening the small fixture to labelled clusters, and found forms that are too long, too little room for results, and a map that does not follow the analysis.

Everything else in this file is a proposal until the owner accepts it. The questions that need an answer are at the end.

### What is there today

- `App.tsx` has a panel on each side of two views. The workflow is an accordion in the left panel, with each step's form, flags and report under one another.
- `qc` has one `method` for all measures. Adaptive limits are lower ones for counts and genes, and an upper one for the mitochondrial percentage. There are no measures for spike-ins or Xenium.
- `normalise` always computes the size factors. Markers always use log-normalised values. `method` decides only what the PCA reads, but nothing in the interface says so. Residual variance is kept only when residuals are chosen.
- `pca` ignores `scale` when it reads residuals. It records `scale: true` all the same; the fact `scaled` has what was done.
- `neighbours` keeps scanpy's weighted graph. Clustering, purity and both UMAPs share its distance.
- `markers` keeps five summaries of four effect sizes. The interface shows one summary at a time.
- A diagnostic returns the flags that were raised, and nothing for what was looked at and not flagged.
- `run_script` writes the steps that are up to date. The scanpy equivalent of each step is in it as comments. There is no code for settings that were not run.
- Nothing reads transcripts or cell outlines. Both are out of scope in the requirements and in the Phase 1 brief.

### Rules

- **Any step opens at any time.** Only running needs the steps before it. If one is missing or out of date, the button is disabled and names it, with a link.
- **Checks advise.** They never block, and no text or symbol says that a result passed or is valid. That holds for a check that was not flagged too.
- **The backend decides.** Limits, checks and code are computed in Python. TypeScript draws them and never repeats the rule.
- **Every parameter that affected a result is shown and recorded**, also when its control is hidden. A plot that uses settings the form does not show gives them in its caption.
- **One report.** The HTML report uses the same diagnostic components. A step that changes one keeps `report.spec.ts` passing.
- **Words.** The interface says *analysis* where the code says *run*, and *out of date* where it says *stale*. It never mentions a terminal, server, port or token, except in the dialog for a remote connection.

### Analyses made before Phase 1D

They open, show their results and export a script that reproduces them (S10). Several parameters change, so a record is read through one function, `upgrade_parameters(step, parameters, facts)`. The form, the interface and `run_script` all use it. The record on disk is never rewritten, because its hash decides which later steps are out of date.

| Step | In an old record | Is read as |
| --- | --- | --- |
| `qc` | `method: "mad"`, `mads` | Adaptive: lower limits for counts and genes, an upper one for the mitochondrial percentage |
| `qc` | `method: "fixed"`, `bounds` | Fixed, with those bounds. A measure without one is off |
| `pca` | `scale: true` on residuals | `scale: false`, because that is what was done (the fact `scaled`) |
| `neighbours` | no `graph` | The weighted graph |
| `umap_a`, `umap_b` | no `metric` | The distance of the neighbour graph |
| `clustering` | no `stability` | Not measured |

A script exported by an earlier version still runs. Where it leaves out a parameter that is new, it gets the new default, and `version_differences` says that results may differ. The changelog names the parameters.

## Data model

New or changed parameters. Each has a title and a description, as today.

```python
class Adaptive(StepParams):
    kind: Literal["adaptive"] = "adaptive"
    mads: float = 3.0
    side: Literal["low", "high", "both"]

class Fixed(StepParams):
    kind: Literal["fixed"] = "fixed"
    low: float | None = None
    high: float | None = None

class Off(StepParams):
    kind: Literal["off"] = "off"

Measure = Literal["counts", "genes", "percent_mt", "percent_spike",
                  "percent_negative", "cell_area"]

class QcParams(StepParams):         # replaces method, mads and bounds
    limits: dict[Measure, Adaptive | Fixed | Off]
    spike_pattern: str = "^ERCC-"

class NormaliseParams(StepParams):  # added
    depth_cells: int = 5000         # cells for the correlation with depth

class PcaParams(StepParams):        # changed
    scale: bool | None = None       # None: yes for log values, no for residuals

class NeighboursParams(StepParams): # added
    graph: Literal["snn", "weighted"] = "snn"

class Stability(StepParams):
    fraction: float = 0.8
    repeats: int = 20

class ClusteringParams(StepParams): # added
    stability: Stability | None = None
    condition_column: str | None = None

class UmapParams(StepParams):       # added
    metric: Metric | None = None    # None: that of the neighbour graph
```

What a diagnostic looked at:

```python
class Check(BaseModel):
    code: str
    title: str                      # "s2 loses 14.2% of its cells"
    message: str                    # the number, and what to do next
    level: Literal["none", "info", "warning"]   # "none": looked at, not flagged

class DiagnosticSet:
    data: dict[str, Any]
    checks: list[Check]             # flags are those with a level
```

`StepRecord.flags` keeps its form, so old records can be read.

The session gains the layout and the transcript settings. These are new fields with defaults, so sessions saved earlier still open.

```python
class Layout(_Strict):
    left_tab: Literal["project", "workflow", "sets"]
    centre: Literal["plots", "both", "map"]
    step: str | None                # the step that is open
    left_width: int
    right_width: int
    code_height: int
    left_open: bool
    right_open: bool
    code_open: bool
    theme: Literal["system", "light", "dark"]
```

## Steps

Each step is one branch and one pull request. P1D-01 starts after P1C-07 is merged, because both change the View tab and the channel panel. P1D-05, P1D-07 and P1D-09 depend on nothing and can start at once. They are mostly backend work, and the app keeps working after each: they extend today's form and reports where a parameter or the data changes, and leave the redesign to the screen's own step. Until P1D-03 is merged, their new checks are ordinary flags. The table shows what each step waits for.

| Step | Waits for | Also needs the owner |
| --- | --- | --- |
| P1D-01 Window | P1C-07 | Accept a divider that is not Carbon's |
| P1D-02 Step frame | P1D-01 | |
| P1D-03 Checks and reviews | P1D-02 | Accept the limits in its table |
| P1D-04 Code | P1D-02 | |
| P1D-05 QC limits (high-risk) | none | |
| P1D-06 QC screen | P1D-03, P1D-05, P1D-21, P1D-22 | |
| P1D-07 Residuals and scaling | none | |
| P1D-08 Normalisation and PCA screens | P1D-03, P1D-07, P1D-21, P1D-22 | |
| P1D-09 SNN graph and stability (high-risk) | none | Run the R reference script |
| P1D-10 Cluster screen | P1D-03, P1D-09 | |
| P1D-11 UMAP distances | P1D-10 | |
| P1D-12 Markers, labels and comparison | P1D-03 | |
| P1D-13 Image and summaries | P1D-02 | |
| P1D-14 Reading transcripts (high-risk) | Scope decision | Change the scope |
| P1D-15 Transcript points | P1D-13, P1D-14 | |
| P1D-16 Transcript density | P1D-15 | |
| P1D-17 Transcript plots and selection | P1D-16 | |
| P1D-18 Opening data | P1D-02, P3-04 | |
| P1D-19 What is on screen | P1D-03 | |
| P1D-20 What a step needs | P1D-03 | |
| P1D-21 Short forms and plain names | P1D-03 | |
| P1D-22 Room for the results | P1D-19 | |

P1D-19 to P1D-22 are numbered last but come before P1D-06, because every later screen is built on the forms and the room they give.

### P1D-01 The window

Branch `p1d/01-window`. Depends on P1C-07. Covers WB-F1, WB-N2, WB-N3.

**Goal.** Everything the app does today, in the new layout.

**Build.**

- `App.tsx` becomes the frame: menu bar, toolbar, left panel, centre, right dock, code dock and status bar, as in frame 1. The left panel is 226 px wide and the right dock 300 px at first.
- `state/layout.ts` holds the `Layout` above. It is saved with the session.
- `state/commands.ts` is one list of commands: id, title, menu, shortcut, whether it is enabled, and what it does. Menus and shortcuts are made from it. P1D-18 gives the same list to Electron.
- Menus are File, Edit, View, Analyse, Cells, Script and Help. Script's commands are disabled until P1D-04, except **Save script**, which downloads the script as today.
- The toolbar has Move, Lasso and Box; Plots, Both and Map; Colour by; and gene search. `SelectionPanel` is split between it, the bar that appears with a selection, and the Cell sets tab.
- Left tabs: **Project** (analyses, images and samples), **Workflow** and **Cell sets**. Until P1D-02, Workflow holds the accordion as it is. The View tab's controls move to the right dock.
- `components/Divider.tsx` resizes the panels and the code dock. It is a `separator` that takes the focus: the arrow keys move it by 16 px, Home and End go to the limits. Carbon does not export its own. `CLAUDE.md` gains the exception in this pull request.
- The status bar gives the state of the engine, the running job and whether changes are saved.
- Themes: View has System, Light and Dark. System is the default, as today.
- Below 1100 px in width, the window scrolls sideways.

**Tests.** Vitest: every command has a title, and no two share a shortcut. Playwright: each menu, tab and divider by keyboard alone; the layout after a reload; at 1280 by 800 the page does not scroll. The existing end-to-end tests pass, changed only in how they find a control. Axe finds no fault in light and dark.

**Done when.** Every end-to-end test that passes before this step passes after it, and the pull request lists where each control went.

**As built.**

- Until P1D-02 moves the reports of the steps to the centre, **Plots** holds the summaries of the selection: composition, expression and ranking (owner, 2026-12-29). **Map** is the embedding and the tissue, and is what shows at first. In **Both**, the two views are one above the other.
- A tool that draws needs the map: choosing Lasso or Box while only plots are shown gives **Both**. So does drawing a region or a box on an image. Placing landmarks shows the map alone.
- One step is open at a time in the accordion, because `step` is one name. The Analyse menu opens a step there.
- The mode of a selection (new, add, subtract, intersect) is in the toolbar while a lasso or a box is chosen. In the bar, it could not be seen, or changed back, without a selection.
- `components/Dock.tsx` is a panel with its divider, so that the divider is in a landmark. The left panel goes from 200 to 640 px, because the reports are in it until P1D-02; the right one from 260 to 480, and the code from 96 to 400.
- The code dock is closed at first, and has only **Save script** until P1D-04.
- Whether the engine answers is known from the app's own requests. Only after one was not answered is it asked again, every 3 seconds.
- **Save report** is in the File menu and **Save script** in the Script menu; the button **Export run** is gone. Creating an analysis opens the Workflow tab.
- The interface says *analysis* where a control moved. The wording inside the steps, and *stale*, change with P1D-02, as do messages from the backend.
- Edit has only **Clear selection**, and Help only the list of shortcuts, because the app does nothing else of the kind today.

### P1D-02 Step frame

Branch `p1d/02-step-frame`. Depends on P1D-01. Covers WB-F2.

**Goal.** Every step looks and works alike.

**Build.**

- The Workflow tab lists the steps in three groups. A row has the step's state and the number of its flags.

  | Group | Rows, and the steps behind them |
  | --- | --- |
  | Prepare | Sample metadata, Regions, Quality control, Normalisation, Variable genes |
  | Structure | Principal components, Graph and clusters (`neighbours`, `clustering`), UMAP (`umap_a`, `umap_b`) |
  | Interpret | Markers and labels (`markers`, `labels_manual`), Compare conditions |

- Opening a row puts its settings in the right dock and its plots in the centre. `ParamForm` and `StepDiagnostic` move there as they are; the later steps redesign them one at a time.
- A row with two steps behind it has one button, which runs those whose settings changed, in order. If the first fails, the second does not start.
- States:

  | State | Shown |
  | --- | --- |
  | Not run | The settings with their defaults. The centre says what will appear, and which step is needed first |
  | Settings changed | "These results come from earlier settings", with a way to go back to those |
  | Running | Progress and **Cancel**. The rest of the window stays usable |
  | Done | Plots, checks and the time it finished |
  | Out of date | "Out of date" with the step that was run again. The old results stay visible |
  | Failed | What went wrong and what to try. Technical details are folded away |

- "How to read this" at the foot of the dock has the text of `ReadingNote`.
- The memory setting and the random seed go under **Advanced** in the dock, with a line that gives their values while it is closed.

**Tests.** Playwright: each state above; a step opened before any other; a two-step row, also when its first step fails; Cancel. Vitest: which steps a button runs, for each combination of changed settings.

**Done when.** Each of the six states has a test and a screenshot in light and dark.

**As built.**

- The centre shows the open step, except while the Cell sets tab is open: then it shows the summaries of the selection, as it does when no step is open. The right dock has two tabs, **Step** and **View**. Opening a step brings **Step** to the front, and gives **Both** if only the map was shown.
- The button is at the top of the dock and stays there while the settings scroll. Progress and the reason of a failure are under it. So are errors of what is done in that tab.
- A button also runs a step that has no results, whose results are out of date or which failed, and one that reads a step it runs. If nothing changed, it runs all that have results again.
- In UMAP, and in Markers and labels, a step without results runs only if its settings were changed: labels need input, and two UMAPs with the same settings are the same. Such a row is done when one of its steps is.
- `StepState.changed_inputs` names the steps, or the placement of an image, that were made again since. `layout.step` keeps the name of a step, and its row is found from that.
- The queue of a two-step row is in the window. If the page is loaded again while the first runs, the second does not start.
- The button is disabled for the steps in `depends_on`. A step that is needed only because one of its columns was chosen is reported by the backend when the run starts.
- A step without a row, such as the test step, is in a group **Other**.
- Explanations of settings stay readable while a step runs, though the settings cannot be changed then.
- The report and the script name the steps as before, such as *Feature selection* for Variable genes.

### P1D-03 Checks and reviews

Branch `p1d/03-checks`. Depends on P1D-02. Covers WB-F3.

**Goal.** The user sees what was looked at, and can note that a flag was considered.

**Build.**

- `Check` and `DiagnosticSet.checks`, as in the data model. Every existing flag becomes a check, which also says so when it is not flagged.
- The new checks below. Each comes with the step that adds its data. All limits are provisional constants beside the existing ones.

  | Step | Flagged when | Comes with |
  | --- | --- | --- |
  | Quality control | A sample loses more than 1.5 times the median share, and more than 20 cells | P1D-05 |
  | Quality control | More than 60% of the failing cells fail on one measure only | P1D-05 |
  | Quality control | A sample's median count is below half the median of the samples | P1D-05 |
  | Normalisation | The genes' median correlation with depth is above 0.03, in the values the PCA uses | P1D-07 |
  | PCA | Residuals are scaled | P1D-07 |
  | PCA | The components in use end before the curve levels off: before the first whose share is within 5% of the fall from component 1 to the mean of components 31 and later | P1D-07 |
  | Clusters | One condition has more than 90% of a cluster | P1D-09 |
  | Clusters | A cluster's median purity is below 0.85 | P1D-09 |
  | Clusters | The median ARI is below 0.95 | P1D-09 |
  | UMAP | A layout's distance is not that of the clusters | P1D-11 |
  | Markers | The best gene of a cluster has an AUC against the closest cluster below the user's limit | P1D-12 |

- The heading says "Not flagged" or "2 to look at". It has no tick and no green.
- **Mark as reviewed** writes `reviews/<step>.json` in the run: when, and the hash of the record it is about. It does not touch the record, because that would make the later steps out of date. A review counts only while its hash is that of the current record, so running the step again clears it.
- `PUT` and `DELETE /api/runs/{run}/steps/{step}/review`. `StepState` says whether the step is reviewed. The HTML report says so too.
- A step whose inputs have flags that were not reviewed shows one line, "You have not reviewed the flags in Quality control", with **Review**. It can be dismissed.

**Tests.** Every check on a made-up case that raises it and one that does not. A review leaves every step's status and record unchanged, byte for byte. Running the step again clears it. No text in `checks` contains "passed" or "valid", other than to deny it.

**Done when.** A review survives closing and opening the dataset, and the later steps stay up to date.

**As built.**

- The checks are at the top of the **Step** tab, above the settings, and no longer in the centre. Flagged ones come first and are open; each of the others is a line that opens.
- A `Check` that does not apply is left out, such as one of samples when there is only one. `DiagnosticSet.flags` is made from the checks, so records hold the same flags as before.
- Checks are computed again from the stored results when they are shown, so analyses made earlier have them too. The number of flags in the list, and whether there is something to review, come from the record. The two can differ once a later version adds a check or changes a limit.
- Notes count as flags, as in the model above: "2 to look at" can be one note and one warning.
- `StepState.unreviewed_inputs` has the steps that a step always reads, and once it has been run, also those it read through a chosen column.
- **Dismiss** holds for one row and those results, until the analysis is opened again. It is not saved.
- None of the checks in the table above is in this step. Their limits still need the owner.

### P1D-04 Code beside the settings

Branch `p1d/04-code-dock`. Depends on P1D-02. Covers WB-F4.

**Goal.** The user sees the code of what they set, as they set it.

**Build.**

- `script.py`: `_step` takes parameters and a seed in place of a record, so that the script and the dock share one writer.
- `POST /api/runs/{run}/steps/{step}/code` with `params` and `seed` gives `{tessellum, scanpy}`. It runs nothing. The scanpy text is what `EQUIVALENTS` writes today, without the `>>>`. Where scanpy has no equivalent, a comment says so.
- Some equivalents read earlier records, as the one for PCA does. If that step was not run, the text uses its settings in the form, and says that it was not run.
- `GET /api/runs/{run}/script?form=tessellum|scanpy` gives the whole script. The first form is what is saved, and is the one S10 tests. The second is for reading, and its first line says that it was not checked against the results.
- The code dock has **This step** and **Whole script**, Tessellum and scanpy, **Copy**, **Save script** and **Taller**, as in frame 14.
- **This step** follows the form, 300 ms after the last change. If the settings were not run, it says so above the code. **Whole script** has only steps that are up to date, unlike the mock-up, and names those it leaves out.
- The text is read-only, can be selected, and scrolls by keyboard.

**Tests.** For every step, the code from the route equals that in the script of a run with the same settings. The Tessellum text of every step parses with `ast`. S10 passes. Playwright: changing a setting changes the code; the clipboard has what is shown.

**Done when.** The saved script reproduces the results, and the code shown for a step that was run is the same as in that script.

### P1D-05 Limits for each measure (high-risk)

Branch `p1d/05-qc-limits`. Depends on nothing. Covers WB-F5, WB-F6, WB-F7, WB-N1, WB-N4.

**Goal.** The right measures for the data, each with its own limits, and their effect before anything is stored.

**Build.**

- `QcParams.limits`, with the conversion from old records. `api.QcParams(method=..., bounds=...)` is still accepted, for scripts exported earlier.
- Measures:

  | Measure | From | Offered when | At first |
  | --- | --- | --- | --- |
  | Total counts (transcripts, for Xenium) | Sum of the counts | Always | Adaptive, low |
  | Genes detected | Genes above 0 | Always | Adaptive, low |
  | Mitochondrial % | `mt_pattern` or `mt_list` | Such genes exist | Adaptive, high |
  | Spike-in % | `spike_pattern` | Such genes exist | Adaptive, high |
  | Negative control % | The source's cell columns | A Xenium output has them | Adaptive, high |
  | Cell area | The source's cell columns | A Xenium output has it | Off |

- Percentages are of all counts of the cell, spike-ins included, as in scanpy. The mock-up leaves spike-ins out; this file wins. The names of the Xenium columns are read from the 10x example in `benchmarks/public_images.json`, not from memory.
- Adaptive limits are computed per sample: on `log10` for counts, genes and area, and on the values for percentages.
- A measure that is usual but absent is listed with the reason, such as "This panel has no mitochondrial genes". `no_mt_genes` is then a note and no longer a warning.
- Measuring is separate from limiting. `POST /api/runs/{run}/qc/measures` is a job with progress. It keeps the measures in the run, by dataset checksum, layer and gene patterns, and the `qc` step uses them instead of measuring again.
- `POST /api/runs/{run}/qc/preview` takes `QcParams`, stores nothing, and gives the limits of each sample and the cells set aside, by sample and by measure. It calls the same function as the step.
- `GET /api/runs/{run}/qc/measures/{measure}` gives the values as `float32`, for the plots.
- `lib/schema.ts` and `ParamForm` cannot draw a table of choices like `limits`: today it would show as unsupported. They gain a plain block per measure here, which P1D-06 restyles.

**Tests.** Old records and old scripts give identical cells for both methods. Adaptive limits equal a direct calculation with `scipy.stats.median_abs_deviation`. The preview equals the step, exactly, over parameters drawn by `hypothesis`. Fixtures with spike-ins, without mitochondrial genes, and with the Xenium columns. S7 passes.

**Done when.** The preview and the step agree on every cell in every test, and a preview on 100 thousand cells takes less than 200 ms on the reference laptop.

### P1D-06 Quality control screen

Branch `p1d/06-qc-screen`. Depends on P1D-03, P1D-05, P1D-21 and P1D-22. Covers WB-F7, WB-F8.

**Goal.** Set a limit by looking at the cells it removes.

**Build.**

- The dock has a block per measure: Adaptive, Fixed or Off, and its values, as in frames 1 to 3.
- Opening the step measures the cells, if that was not done. The plots appear when it is ready.
- Moving a limit asks for a preview 150 ms after the last change, and drops the request before it. Lines, colours and counts follow. The button is **Apply limits**, and a line says that nothing is stored until then.
- Plots, one panel per sample, all on one scale:
  - **Histogram**, with 10 to 120 bins, 40 at first.
  - **Violin and box**: the box is the middle half of the cells with the median, without whiskers.
  - **Box plot**, with whiskers to the furthest cell within 1.5 times the box's height.
- A switch for the logarithmic scale, and a choice of one measure or all.
- What a limit sets aside is orange, and the limit is a dashed line, so that colour is not the only sign.
- A table of the cells set aside, by sample and by measure. A line says that a cell can fail on several.
- `charts/Violins.tsx` already draws violins for the summaries. Reuse it if it can take a log scale and a box; if not, say why in the pull request.

**Tests.** Playwright: each kind of plot; a limit by mouse and by typing; the counts of the preview equal those after **Apply limits**; leaving without applying changes nothing. Vitest: bins hold every cell once, also with values of 0 on the logarithmic scale.

**Done when.** The tests pass, with screenshots of a single-cell dataset and a Xenium one.

### P1D-07 Residual diagnostics and scaling

Branch `p1d/07-residuals`. Depends on nothing. Covers WB-F9, WB-F10, WB-F11, WB-N1.

**Goal.** Compare both kinds of values before choosing, and scale residuals only when asked.

**Build.**

- `normalise` computes the residual variance whatever `method` is, with `theta` and `clip` as recorded.
- The correlation of each gene with depth: Spearman, between the gene's values and the cell's total counts, for raw, log-normalised and residual values. It uses at most `depth_cells` cells, drawn with the step's seed, so that no gene is made dense over every cell. `normalise` therefore becomes a step with a seed.
- Size factors are given for each sample as quartiles too.
- The titles of `method` say what it does: **Values for the PCA**, with "Log-normalised values" and "Pearson residuals".
- `PcaParams.scale` can be `None`, as in the data model. The fact `scaled` says what was done. `script.py` writes the scaling of residuals, and always writes `scale` out as true or false.
- `ParamForm` shows a yes-or-no parameter that can be left open as Automatic, Yes or No.
- Scaling residuals does what it does for log values: each gene is divided by its standard deviation, without centring first.

**Tests.** The size factors and log-normalised values are identical for both methods. Markers are identical for both, for the same clusters. PCA of scaled residuals equals `sc.pp.scale(zero_center=False)` and `sc.pp.pca` on the residuals, up to sign. An old record of residuals with `scale: true` exports a script that gives its own components. Correlations equal `scipy.stats.spearmanr`. Time and memory on the 100-thousand and 1-million-cell fixtures, before and after.

**Done when.** The tests pass, S11 is still met, and an analysis made with version 0.2.0 reproduces.

### P1D-08 Normalisation, variable genes and PCA screens

Branch `p1d/08-normalise-pca-screens`. Depends on P1D-03, P1D-07, P1D-21 and P1D-22. Covers WB-F9 to WB-F12.

**Goal.** The user can say which values each step uses, and how many components are worth keeping.

**Build.**

- **Normalisation** (frame 4): "Log library size, always runs" as text, not as a control. Below it, **Values for the PCA**. `theta` and `clip` appear for residuals only; the caption of the residual plots gives them otherwise.
- A table, "Which values each step uses": raw counts, log library size and Pearson residuals, and the steps that read each.
- Plots: residual variance against mean, the genes' correlation with depth for the three kinds of values, and size factors by sample.
- **Variable genes**: dispersion and residual variance against the mean, with the selected genes in blue. Residual variance is there whichever ranks the genes.
- **PCA** (frame 5):
  - The scree plot has a cut that is moved by dragging, by the arrow keys or by typing. It is `n_pcs` of `neighbours`, so moving it changes that step's form and not this one.
  - Any two components against each other, with the colours of the map and the lasso. `GET /api/embeddings/{name}?components=3,7` gives two columns.
  - The genes with the largest loadings, and the correlation with quality, as today.
  - **Scale genes** shows Yes or No, and changes with the values for the PCA until the user sets it. For residuals, a line says why it is off.

**Tests.** Playwright: the switch between values changes the default of **Scale genes**, and a choice made by the user stays; the cut by keyboard; a lasso on components 3 and 7 selects the same cells as the backend does.

**Done when.** The tests pass, with screenshots for both kinds of values.

### P1D-09 SNN graph and stability (high-risk)

Branch `p1d/09-snn-stability`. Depends on nothing. Covers WB-F13, WB-F14, WB-F15, WB-N1.

**Goal.** Clusters from a shared-nearest-neighbour graph, and a measure of how much they depend on the cells drawn.

**Build.**

- `neighbours` also writes an SNN graph when `graph` is `snn`. Two cells are linked if they share a neighbour, each cell counting as its own at rank 0. The weight is `k - r / 2`, where `r` is the lowest sum of the ranks of a shared neighbour, and at least `1e-6`, as `bluster::makeSNNGraph(type = "rank")` has it. `k` leaves the cell itself out, and `n_neighbors` counts it, so `k` is one less.
- The weighted graph is always written. UMAP uses it, whichever graph the clusters come from.
- Memory: an SNN graph has many more links than the weighted one. Estimate it before starting, and refuse with what to do if it does not fit the budget: fewer neighbours, or the weighted graph. Report the number of links and the peak memory at 100 thousand and 1 million cells.
- `clustering` reads the graph that `neighbours` was asked for, for modularity too. Each result has its number of clusters.
- **Stability**, when asked for: `repeats` times, draw `fraction` of the cells without replacement, build the graph again from the same components, cluster at every resolution, and compare with the clusters of all cells by the adjusted Rand index over the cells drawn. Keep the median, the lowest and the highest for each resolution. The seeds come from the step's seed, and are recorded.
- It is off at first, because it repeats the clustering. Progress counts the repeats, and Cancel works between them.
- The reading note says that a stable cluster is not proof of a cell type, and that resampling cells does not say how clusters would vary between donors.
- `condition_column` gives the share of each condition in each cluster. It changes no cluster.
- `make_reference.R` also writes the SNN graph and its modularity.

**Tests.** The graph equals `bluster`'s, on the fixture: the same links, and weights within `1e-6`. Leiden and modularity on it equal direct calls of igraph. ARI equals `sklearn.metrics.adjusted_rand_score`. The same seed gives the same ARI. Well-separated made-up groups give a median ARI above 0.99, and data without structure a clearly lower one. An old record clusters on the weighted graph, with identical labels.

**Done when.** The graph agrees with `bluster`, S11 is met with the SNN graph and stability off, and the time that 20 repeats add at 100 thousand cells is reported.

**If the memory does not allow 1 million cells within WF-N6.** Stop and report. The default would then have to depend on the number of cells, which is the owner's decision.

### P1D-10 Cluster screen

Branch `p1d/10-cluster-screen`. Depends on P1D-03 and P1D-09. Covers WB-F14, WB-F15.

**Goal.** Choose a resolution from the evidence, on one screen (frame 6).

**Build.**

- The dock has the settings of `neighbours` and `clustering` together, and one button, **Build and cluster again**.
- A table with a row per resolution: clusters, modularity, lowest median purity and, if measured, the median ARI with its range. Choosing a row colours every view by it, and offers it to the later steps.
- The chosen resolution is a view setting, kept in the session. It is not a parameter of the clustering.
- Plots: clusters, modularity and ARI by resolution; a box of purity for each cluster; the links between clusters as observed over expected; the samples in each cluster.
- **Measure stability** is a switch. Before it is run, a line gives the number of clusterings it will do.
- A line under the table says that no number in it tells which resolution is right.

**Tests.** Playwright: choosing a row changes the map, the legend and what the marker step is offered; 30 clusters fit without covering one another; stability on and off.

**Done when.** The tests pass, with screenshots at 5 and at 30 clusters.

### P1D-11 UMAP with its own distance

Branch `p1d/11-umap-distance`. Depends on P1D-10. Covers WB-F16.

**Goal.** Each layout has its own distance, and says when that differs from the one behind the clusters.

**Build.**

- `UmapParams.metric`. If it is not set, or is that of `neighbours`, the stored graph is used and the result is the same as today. Otherwise the step finds neighbours again, with the same number of neighbours and components.
- A new check, `umap_metric`, compares the distance of each layout with that of the clusters. The existing note `umap_distances`, on what a UMAP cannot show, stays.
- The centre shows A and B side by side (frame 7), each with its distance and minimum distance above it. This replaces the dialog of `CompareUmaps`. The other settings are in the dock, for both.
- Colours, selection and zoom are shared. Positions are not, because they mean nothing between two layouts.
- The note under them stays: distances between groups, and the sizes of groups, are not meaningful.

**Tests.** Positions equal `sc.pp.neighbors` and `sc.tl.umap` with the same metric and seed. An old record gives the same positions. Playwright: running A leaves B as it was; a lasso in A shows in B.

**Done when.** The tests pass, and the script reproduces two layouts with different distances.

### P1D-12 Markers, labels and comparison

Branch `p1d/12-markers-compare`. Depends on P1D-03. Covers WB-F17.

**Goal.** A user can see that a top gene is a weak one.

**Build.**

- `MarkerRow` gives, in one row: the mean AUC, the lowest AUC over the other clusters, the mean Cohen's d, and the fraction of cells in which the gene is found, here and elsewhere. All of these are stored today. The interface calls the lowest AUC **AUC, closest cluster**.
- **Strength** comes from the closest-cluster AUC: weak below the user's limit (0.75 at first), strong from 0.9, and fair between. The limit is a view setting in the session. The check is worked out for the limit asked for.
- Bars for the AUC start at 0.5, which is no difference. A gene with an AUC of 0.55 is therefore a stub marked **weak**, wherever it ranks.
- Rank by any of the three. Show 5, 15 or 30 genes. **Save all as CSV** uses the route that is there today. The text above says what the rank is by, and that values are log-normalised by library size even if the PCA used residuals.
- Choosing a gene colours the map by it. The label of the cluster is above the table. Saving labels runs `labels_manual`, so that each change is recorded, as today.
- **Compare conditions** (frame 9) keeps its report, in the new frame. A condition with one sample is not tested, and the screen says why. If no gene passes, that is given as a result, with the plots.
- No p-value appears for markers.

**Tests.** Each column equals the stored summary. The strength at 0.75 and 0.9 exactly. Playwright: labelling a cluster changes every legend; one sample per condition shows the reason; the made-up case without differences shows its plots.

**Done when.** The tests pass, with a screenshot of a cluster that has only weak markers.

### P1D-13 Image and summaries in the window

Branch `p1d/13-image-summaries`. Depends on P1D-02. Covers WB-F18.

**Goal.** What Phase 1C and the explorer built has its place in the new window.

**Build.**

- **Tissue image** in the Analyse menu and the Project tab (frame 10): section, images, channels or stains, and cells, in the right dock. The controls of Phase 1C are moved, not changed.
- **Summaries of selected cells** (composition, violins, dot plot and gene ranking) open in the plots area from **Summarise**, in the bar of a selection, whichever tab is open. **Back to** and the name of the step closes them. This replaces the rule of P1D-02, by which the Cell sets tab decided. The banner that calls the ranking exploratory stays.
- Both work without an analysis, as today.
- The landmark tool, drawn regions and labels of selections keep their screens, inside the frame.

**Tests.** The tests of Phase 1C and of the summaries pass, changed only in how they find a control. Playwright: **Summarise** with a step open, and back to it.

**Done when.** The side panels of the old layout are gone from the code.

### P1D-14 Reading transcripts (high-risk)

Branch `p1d/14-transcripts`. Depends on a change of scope. Covers WB-F19, WB-F21, WB-N5, WB-N6, WB-N7.

**Goal.** Points and counts for any view, without reading every transcript.

How transcripts are stored, indexed and sent is for the agent that takes this step to design and measure. A real section can hold tens of millions or more. This entry fixes only what the interface relies on and what must be true.

**What the interface asks for.**

```text
info(sample)      genes, total, bounds, the fields there are, the range of quality,
                  and whether cells and outlines are known
points(sample, box, genes, filters, limit)
                  x, y, gene, quality, cell, and the number in the box
density(sample, square, genes, filters)
                  counts by row and column, the largest count, and the number counted
outlines(sample, box)
                  the outlines of the cells in the box
filters           lowest quality; everywhere, inside cells or outside cells
```

**What must be true.**

- Values arrive as typed arrays. Positions are in the sample's coordinates, so that they lie on the cells and the image.
- With a limit, the points are a random sample with a recorded seed. Which points are drawn does not change while the user pans, and zooming in adds points without taking any away.
- `density` counts every transcript that passes the filters. The limit has no effect on it. A square lies at the same place whatever the view.
- A request can be cancelled, and the source is never changed.
- Memory stays within S4, with a section of the size agreed below.
- A field that the source lacks is reported as absent, never filled in.

**Build.**

- Read them from Xenium outputs through `prepare`, and from the points elements of a SpatialData store.
- CosMx has no reader in the project. It can be opened if it was converted to SpatialData. Whether its transcripts have a quality value must be checked on a real file.
- A small made-up fixture with transcripts, outlines, quality and cells, generated by `make_fixtures.py`.
- `api.transcript_density(...)`, so that a script can give the counts shown.
- A decision record in `docs/decisions/` with the format chosen and the measurements.

**Tests.** Points and counts equal a direct read with pandas, for every filter. The sample's rules above, with `hypothesis`. On the 10x example, the transcripts of quality 20 or more inside cells add up to the matrix, gene by gene; if they do not, explain it before going on. S7 passes.

**Done when.** The tests pass, and a benchmark gives the time to the first picture, the frame rate while panning and the peak memory, against the target agreed with the owner.

### P1D-15 Transcript points

Branch `p1d/15-transcript-points`. Depends on P1D-13 and P1D-14. Covers WB-F19, WB-F21, WB-F22.

**Goal.** See single transcripts on the tissue (frames 11 and 12).

**Build.**

- `views/TranscriptView.tsx`, `views/transcriptLayer.ts` and `state/transcripts.ts`, with deck.gl. The image and cells below are those of `SpatialView`.
- Up to 10 genes, added by typing or by pasting a list. Names that are not in the panel are listed. Each gene has on, colour, **Solo** and remove. Colours come from `ColourPicker`, with the note on colours that are hard to tell apart.
- Settings and what they start at:

  | Setting | Range | At first |
  | --- | --- | --- |
  | Point size | 1 to 12 px | 2 px |
  | A different shape for each gene | on, off | off |
  | Other genes in grey | on, off | off |
  | Most points drawn | 10,000, 50,000, 200,000, no limit | 50,000 |
  | Lowest quality | the range in the file | 20, or the lowest if the file's highest is below 20 |
  | Place | everywhere, inside cells, outside cells | everywhere |
  | Image behind | the sample's images, or none; opacity | the image that is on, at 30% |
  | Cell outlines | on, off | off |

- A line in the view always says what is drawn: "50,000 of 223,591 transcripts in view, chosen at random. Zoom in to see all." or "All 1,204 transcripts in view".
- Hovering gives the gene, quality and cell. The arrow keys move and `+` and `-` zoom while the view has the focus.
- While points load, the last picture stays, with a small note.
- A control for a field that the file lacks is not shown. One line says which are missing.
- The settings are saved in the session. An exported figure lists the genes with their colours, the filters, and how many points of how many were drawn.
- The view is offered only when the dataset has transcripts.

**Tests.** Playwright: the number drawn and the total equal the backend's; panning there and back draws the same points; a pasted list with one wrong name; each filter; every control by keyboard; a session round trip. The alignment test of P1-12 passes for points.

**Done when.** The tests pass, with screenshots of a whole section and of single cells.

### P1D-16 Transcript density

Branch `p1d/16-transcript-density`. Depends on P1D-15. Covers WB-F20, WB-F22.

**Goal.** Where transcripts are dense, on a grid whose squares the user sizes (frame 13).

**Build.**

- **Points**, **Density** or **Side by side**. Side by side shares position and zoom.
- **Square size**, from 2 to 100 µm, 20 at first. If the size of a unit in µm is not known, it is in the units of the file, and says so.
- Count the chosen genes, all genes or one gene.
- A scale with one hue that gets lighter, with its numbers, linear or logarithmic. Empty squares are not drawn, so that the tissue shows.
- **Same colours for both sections** is on at first: the scale ends at the largest count of any section. Otherwise it ends at that of the section shown, and a line says that sections can then not be compared by colour.
- Hovering gives the position and the count of a square.
- A line says "20 µm squares, 243,235 transcripts counted".

**Tests.** Counts in the interface equal the backend's. The limit on points changes no square. Changing the size keeps the total. Drawn colours equal the scale, to 2 of 255.

**Done when.** The tests pass, with screenshots at 5, 20 and 100 µm.

### P1D-17 Transcript plots and selection

Branch `p1d/17-transcript-plots`. Depends on P1D-16. Covers WB-F23.

**Goal.** Numbers beside the picture, and a way from one to the other.

**Build.**

- A table with a row per chosen gene: transcripts, share inside cells, cells with it, and median quality.
- The five densest squares, each with **Go to square**.
- Histograms of quality, with the limit, and of transcripts per filled square.
- Checks: more than 25% of a gene's transcripts are outside cells; transcripts of quality below 20 are shown; the median filled square holds fewer than 3. Their limits are provisional.
- A lasso or box selects cells, as in the other views. The bar also gives the number of transcripts of the chosen genes inside those cells.
- These numbers describe. There is no test, and the reading note says that a dense square is not by itself evidence of a structure.

**Tests.** Every number against pandas on the fixture. **Go to square** centres on the square. Each check, raised and not raised.

**Done when.** The tests pass, and the owner has looked at one real Xenium section.

### P1D-18 Opening data

Branch `p1d/18-start-screen`. Depends on P1D-02 and P3-04. Covers WB-F24.

**Goal.** Start from a file, not from a command.

**Build.**

- With nothing open, the window shows frame 15: a place to drop a file or folder, **Choose…**, and the recent list of P3-04. A recent dataset gives its cells, samples and analyses.
- One line says that files are read and never changed, and where results are kept.
- Without Electron, the list of datasets in the data folder takes the place of **Choose…** and dropping, as a browser cannot give the path of a file.
- A dataset that is not prepared, and is large, offers `prepare`, as in P3-04.
- The native menu is made from `state/commands.ts`. The window sends the list and what is enabled through the existing preload bridge, and gets back only the id of a command. In the desktop app the menu bar in the page is hidden on macOS, where users expect it at the top of the screen, and shown elsewhere.
- What cannot be opened is refused with what the file is and what can be done.

**Tests.** Playwright Electron: open by dialog, by dropping and from the list; a recent file that was moved; each command by the native menu. An unknown command id is ignored. In a browser, the data folder's list.

**Done when.** A user who has installed the app opens a dataset without a terminal, and the source is byte-identical afterwards.

### P1D-19 What is on screen

Branch `p1d/19-results-in-view`. Depends on P1D-03. Covers WB-F25, WB-F26, WB-F27.

**Goal.** The map shows what was just made, says what its colours mean, and survives a reload.

**Build.**

- When a step that the user started finishes, the map shows its result:

  | Step | The map shows |
  | --- | --- |
  | UMAP A, UMAP B | That layout |
  | Clustering | Colours by the resolution that its report has open. This shows a resolution and does not choose one |
  | Cell labels | Colours by the labels |

- It does not, if the user changed the embedding or the colours after starting the step. `showOutputs` in `state/workflow.ts` knows today which outputs changed, but shows a new one only if the old is gone.
- Pickers say where an embedding is from: "UMAP A (this analysis)", "UMAP (from the file)". The text "Choose X_umap_a in the embedding view" goes.
- A small legend on the map gives the name of the column or gene, and for a gene its layer and range. Up to 8 categories are listed; for more, it gives their number and opens the **View** tab, which keeps the full legend. It can be folded away.
- The **Gene** box shows the gene that colours the map, wherever it was chosen. Today `GeneSearch` knows only its own choices.
- After a reload the page works as before, if it is on this computer (`localhost`, `127.0.0.1` or `[::1]`) and not under a path prefix: `api/token.ts` then keeps the token in the tab's `sessionStorage`. It is still taken out of the address, and is dropped when the backend refuses it. `phase-1a.md` changes with this step, because it says that the token is only in memory.
- Elsewhere the token stays in memory. Wherever access was lost, the page says "Open Tessellum again from where you started it".
- While the dataset is loading, or could not be loaded, no view says that it has no coordinates, columns or genes.

**Tests.** Playwright: run UMAP, and the map shows it; change the embedding while it runs, and it stays; the same for clusters and labels. A gene chosen in the marker table is in the Gene box and the legend, with the range that the backend gives. A reload keeps the dataset and the analysis. Vitest: under a path prefix, or on another host, nothing is written to `sessionStorage`. With a refused request, the message is shown and no view says that data is absent. Axe finds no fault in the legend, in light and dark.

**Done when.** The tests pass, with screenshots before and after a UMAP, and of a gene.

### P1D-20 What a step needs

Branch `p1d/20-step-needs`. Depends on P1D-03. Covers WB-F28, WB-F29, WB-N1.

**Goal.** A button that can be pressed works, and a change to an early step does not mean six visits.

**Build.**

- The backend suggests a value for a setting where the data leaves one candidate, and says why. The form is filled with it, and shows the reason: "Filled in: the file has a column *sample*". It is a setting like any other: it can be changed, is recorded, and is in the script.

  | Setting | Suggested | Not suggested when |
  | --- | --- | --- |
  | Sample column, in every step | What quality control ran with. Before that, the column behind the samples of the tissue, or a categorical column named `sample` or `sample_id` | More than one column fits |
  | Groups, in Markers and Compare conditions | The labels, in Compare conditions. Otherwise the clusters, if there is one resolution | There are several resolutions, because the user chooses among them. P1D-10 offers the row that was chosen |
  | Condition, reference, and the batch column of Variable genes | Never. They are decisions about the design | |

- In Compare conditions, samples are the replicates. There a sample column is suggested only if it is not `library_id`, which can name a section and not a biological sample, and the reason asks the user to check it.
- Defaults of the parameters stay as they are, so that scripts and old analyses give the same results. A suggestion fills only the form of a step that was not run.
- A parameter that a step cannot run without is marked so in its schema, and the step refuses by the same mark. If one is missing, the button is disabled and says "Choose the groups first". Today `markers` can be started without groups, and then fails.
- An empty choice says what it means: "Main matrix" and not "(none)" for the counts, "All cells as one sample" for the sample column.
- **Bring up to date** is beside "Run Principal components first", when every step that is needed was run before. It lists those steps, and runs them in order and then the open row, through the queue of P1D-02.
  - Each earlier step runs with the settings and seed of its record. If a form has changes that were not run, the list names it and says that they are not used.
  - It stops at the first failure. If a step was never run, it is not offered, because its settings were never looked at.
  - Flags do not stop it. They are counted in the list as after any run.

**Tests.** Backend: each suggestion, and each case without one; a record made from a suggestion and one made by hand are the same. Every step that refuses a missing value has it marked. Playwright: quality control on the small fixture uses its samples without a choice being made; Markers cannot be started without groups; after a change to quality control, one press brings Graph and clusters up to date, with the parameters it had. S10 passes.

**Done when.** On the small fixture, no enabled button leads to a failure for want of a choice.

### P1D-21 Short forms and plain names

Branch `p1d/21-short-forms`. Depends on P1D-03. Covers WB-F30, WB-F31.

**Goal.** A form shows what matters now, in words that a biologist knows.

**Build.**

- A parameter can say in its schema when it applies, such as `bounds` only for fixed limits. The form leaves out the others. The rule is in Python, beside the parameter; `ParamForm` only follows it. P1D-06 and P1D-08 use it for their own fields.
- A parameter can name a group. Those that are rarely changed are in folds, closed at first. The heading of a closed fold gives its values: "Gene patterns: ^MT-, ribosomal off". A value that is not the default is marked there.
- Help is one line under the field. The rest opens from a button beside its title, by keyboard too. No text is lost.
- Choices, columns and embeddings have a title from the backend: "Leiden, resolution 0.25" for `leiden_r0.25`, "Low counts" for `qc_fail_low_counts`, "Adaptive" for `mad`. The code name is beside it in smaller text, because the script and exported files use it.
- **Colour by** lists first the clusters and labels, then the file's own columns, then quality measures. If Carbon's list cannot have headings that a screen reader reads, the group is part of the smaller text.
- Columns of the file keep the names the user gave them.
- Names in records, scripts, exports and routes do not change.

**Tests.** Vitest: a field appears and goes with the value it depends on; a hidden one keeps its value. Backend: every parameter, choice and output of every step has a title, and every rule names a parameter that exists. For every step, a value that has an effect is shown, or is in the heading of its fold. Playwright: help by keyboard. Axe finds no fault.

**Done when.** At 1280 by 800, the form of each step except Regions and Sample metadata is at most two screens tall when it is opened, with a table of the heights before and after in the pull request.

### P1D-22 Room for the results

Branch `p1d/22-room`. Depends on P1D-19. Covers WB-F32, WB-N2, WB-N3.

**Goal.** The results of a step are the largest thing on the screen, and nothing is said twice.

**Build.**

- Opening a row shows **Plots**, at full width. For Graph and clusters, UMAP, and Markers and labels it shows **Both**, because their result is on the map. This replaces the rule of P1D-02, which gives **Both** for every row. Once the user has pressed Plots, Both or Map, that stays for every row until the analysis is closed.
- Tables of results fit at 1280 by 800 with the panels at their first widths. "Scroll the table sideways" goes.
- Said once: the title of the row, in the dock; the time it finished; and that it is out of date, though two steps are behind the row. If the two differ, each is named in the one notice.
- "Uses: …" is shown only if one of those steps is missing or out of date.
- In the list, a finished row has no label. Its state is there for screen readers. Not run, out of date, running and failed keep theirs.
- The note that distances in a UMAP mean nothing is text under the layout. It is always raised, so it is not counted among what there is to look at. Records keep it.
- In the **Project** tab, storage, embeddings and columns are in one closed fold, **About this file**.
- F6 and Shift+F6 go to the next and the last part of the window: list, plots, map, dock and code. They are in `state/commands.ts`.

**Tests.** Playwright: what each row opens with, and that a choice made by hand stays; no table of the small fixture scrolls sideways at 1280 by 800; from a row to its button by keyboard in at most four presses. The end-to-end tests pass, changed only in how they find a control.

**Done when.** The tests pass, with screenshots of every step at 1280 by 800 in light and dark, before and after.

## Acceptance

- Two or three bench biologists take a dataset from opening to labelled clusters in the mock-up, starting at frame 1, **before P1D-06 is built**, and in the app after P1D-12. What stopped them is written up in `docs/validation/`.
- An analysis made with version 0.2.0 opens and exports a script that reproduces it.
- S1 to S11 are met, or a deviation is agreed.

## Out of scope for Phase 1D

- Statistics on transcripts: tests of spatial pattern, neighbourhoods, or assigning transcripts to cells again.
- Changing the segmentation.
- Removing spike-ins from normalisation, unless the owner decides so below.
- A reader for CosMx outputs, or any platform the project does not read today.
- Choosing a resolution, a number of components or a limit for the user.
- Editing the code in the dock, or running it there.
- Several datasets in one window.
- Doublet detection, ambient RNA correction and batch integration.

## Open questions

The recommended answer is first. The step named waits for it, unless it says otherwise.

- [ ] **Transcripts in scope?** (a) Yes. `docs/requirements.md` and `docs/phase-1-brief.md` leave out transcripts and cell outlines, and change with this spec. (b) No, and P1D-14 to P1D-17 are dropped. Blocks P1D-14.
- [ ] **Release.** (a) 1.0.0 waits for P1D-01 to P1D-13 and P1D-18 to P1D-22, because its users are the bench scientists this layout is for. Transcripts follow in 1.1.0. (b) 1.0.0 ships with the present layout, and all of Phase 1D follows. Changes what P3-07 waits for.
- [ ] **SNN graph as the default?** (a) For new analyses. Their clusters then differ from scanpy's defaults, and the guide says so. (b) Offered, with the weighted graph as the default. Needed by P1D-09.
- [x] **Panel divider.** (a) Allow one more control that is not Carbon's, because it exports none. (b) Panels that only open and close. *Decided on 2026-12-29: (a).*
- [ ] **Limits of the new checks.** (a) Those in P1D-03, marked provisional, and revisited on real data. (b) Others. Needed by P1D-05, P1D-07 and P1D-09.
- [ ] **Spike-ins after quality control.** (a) Leave them in, as today, with a check that says so. (b) Leave them out of size factors, variable genes and markers, because they are not the cell's own RNA. This changes results, so it needs its own step. Does not block.
- [ ] **Target for transcripts.** (a) 30 frames per second, as in S2, on a section of a size you name. (b) A target set after the first measurements. Needed by P1D-14.
- [x] **May a run change the map?** (a) Yes, to the result of the step the user started, unless they changed the view meanwhile. (b) No; a button beside the result shows it. *Decided on 2026-12-29: (a).*
- [x] **What may a reload keep?** The token is only in memory today, so a reload loses access. (a) Keep it in the tab's `sessionStorage` when the page is on this computer and not under a path prefix, and only give the message elsewhere. It goes when the tab is closed, but scripts of the same origin can read it, and behind a shared proxy that can be another user's app. (b) Keep it in memory, and only give the message. *Decided on 2026-12-29: (a).*
- [x] **Do steps open in Plots?** (a) Yes, except those whose result is on the map. (b) In **Both**, as P1D-02 built it. *Decided on 2026-12-29: (a).*
- [x] **When do summaries of a selection show?** (a) From **Summarise** in the bar of a selection, whichever tab is open, and back to the step from there. (b) While the Cell sets tab is open, as today. *Decided on 2026-12-29: (a).*

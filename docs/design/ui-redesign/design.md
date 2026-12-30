# Tessellum interface: redesign

2026-12-29. **Direction accepted by the owner on 2026-12-30.** Compare conditions
and the answers at the end were accepted the same day. The build plan is
[phase-1e.md](../../specs/phase-1e.md). Try the design in
[mockup.html](mockup.html) (made-up data). Requests R1 to R14 are in [brief.md](brief.md),
what it costs to build in [feasibility.md](feasibility.md), who argued what in
[discussion.md](discussion.md).

## Principles

1. One screen, one decision, one filled button.
2. Two places, never both at once: **Workflow** makes results, **Explore** looks at them.
3. The result is the heading. Settings stand at the side, few first.
4. Controls belong to what they change, and are absent until they can do something.
5. Colour belongs to the data. One accent for action and selection.
6. Nothing is gated or passed. Any step opens; a step says what it needs.
7. Source files are read only. **Every edit writes a new object** in the analysis folder:
   a run, names, labels, joined columns, regions.

## Map

```
Projects ──open──▶ new data ─▶ What was found ─▶ Workflow ⇄ Explore
    │                                                       ▲
    └── seen before ─▶ where you left it (processed file: Explore)
```

The header holds the project menu (about this data, all projects, add data, analyses, copy),
the Workflow/Explore switch and `⋯` (theme, session, exports, report, script, shortcuts). No
menu bar, tool bar, side tabs, code dock or standing status line. That source files are read
only and where results go is said on Projects, in the project menu and in the merge dialog,
not under every button. Short messages use the bottom line, where they cover nothing.

## Screens

| Screen | Decision | Main action | Basic | Advanced (folded, values in its heading) |
| --- | --- | --- | --- | --- |
| Projects | Which data | Open data… | | |
| What was found | Process here or look | Start workflow | | |
| Samples (optional) | Do the outlines fit; what names a sample | Use these regions, then Join core table | coordinates, name field, each region is a sample | |
| Quality control | Which cells to leave out | Run | judge by, limits, deviations or fewest genes | mitochondrial genes, cells per gene, always keep |
| Normalise | How to scale | Run | method, counts per cell | theta, residual limit |
| Variable genes | How many | Run | number, batch column | ranking |
| PCA | Are the components enough | Run | none | components computed, scale, seed |
| UMAP (with the neighbour graph) | Is the picture usable | Run, then Explore | components to use, neighbours | *Neighbour graph:* search, distance. *UMAP:* minimum distance, spread, start, seed |
| Clusters | Which resolution (a row of the table) | Use resolution n | none | method, iterations, seed |
| Cell types | What each cluster is | Explore | name in the cluster's row, rank markers by | smallest group, cells for AUC |
| Compare | Which contrast, between which samples | Run, then Show the gene in Explore | cell groups, samples, condition, test against reference | every other setting (below) |
| Explore | What to look at | none | colour by, tool, layout | |

The neighbour graph shares the UMAP view because nobody judges a graph; they judge the picture.
Its settings are marked as used by clusters too. *Components to use* is a setting of the graph
(`n_pcs`), so it stands there; the PCA plot marks it.

**Advanced holds every other parameter of the step's schema.** The table names the usual ones, and
the mock-up does not draw them all. *Compare another setting* runs a second UMAP (B), on request.
The UMAP can be coloured there (sample by default) to judge it.

**Quality control** draws its limits on the histograms; when they differ by core, a band and a
table of each core's limit and count. Fixed limits take fewest and most counts and genes.

**Cell types:** the cluster table with a name field in each row (Enter records and moves on; *Undo
last name*), and below it the markers: AUC, log2 fold change, share in and out of the cluster,
*Rank by*, *Show all*, and a click on a gene colours the UMAP and tissue beside it. No p-values.

**What was found** states facts, not a verdict: where the raw counts are (checked on a sample),
stored embeddings and cluster columns, images, outlines, transcripts. When there is no embedding
or cluster it says "These counts have not been processed" and offers *Start workflow* or *Explore
without processing*. Without raw counts the workflow is not offered. It appears on first open,
from the project menu, and again if a source file changed. A raw Xenium folder first needs a
prepared copy with an index, written beside the results.

**Start window.** Name, path, kind, cells, last step. A missing project, on click: "**This project
cannot be found.** It has either been removed from this machine or the path to it has changed."
with the path, *Locate…*, *Remove from list* (deletes nothing) and *Cancel*. A located file is
compared by checksum before old analyses are attached to it.

**Open data** takes a Xenium folder, h5ad, SpatialData, a counts matrix or RDS. Today only h5ad
and prepared SpatialData open from the interface: the Xenium folder and the 10x counts matrix are
new work. RDS says it must be converted first, with the guide's `anndataR` script. A native file
dialog exists only in the desktop app; in a browser it lists the data folder.

## The workflow path

Nine compact steps in a row, not large chevrons, so all fit at 1280. A break sets off the optional
steps after UMAP, another sets off Compare.

Each step shows its name and one line: its result ("425 set aside"), or `optional`, `choose one`,
`running…`, `out of date`, `failed`, `from the file`. The line under a step is solid when done,
dashed when out of date, dotted while running, red when failed; the current step is filled. No
ticks, no "passed". Any step opens at any time.

States of a step view:

| State | Shows | Button |
| --- | --- | --- |
| not run | what the data looks like now | Run |
| earlier step missing | the same | Run up to here, with current settings |
| running | progress; the rest stays usable | Cancel |
| done | result and its evidence | Continue (UMAP: Explore) |
| needs a choice | the candidates | Use resolution n |
| failed | the reason; nothing changed | the fix, named (Use 50 components and run) |
| settings changed | which later steps will go out of date | Run again; Work on a copy first; Undo my changes |
| out of date | the old results, said to be old | Run again from the first out of date step |

On a fresh project Quality control also offers *Run all steps to UMAP…*, which lists the settings
first. Against the refused "too hand holdy" mock-up: the path is navigation, not a gate; there is
no tutorial text; evidence is in front; an expert can run to UMAP in two clicks and go back to any
step. Checks and reviews, and "how to read this", stay: in the product they sit under the
evidence, one line until opened.

**Set aside** cells are in no UMAP, PCA or cluster. A result keeps the cells that were set aside
when it was made. Embeddings say "n cells placed · m set aside", the cluster legend and the tissue
show them as set aside, and placed plus set aside is every cell.

A file's own clusters can be named without running anything. Their marker genes need normalised
values: the view offers to normalise first, setting no cell aside, so the markers describe the
same cells as the clusters.

## Compare conditions

The one place with p-values. Counts are summed per sample and group (pseudobulk) and tested with
PyDESeq2. **Samples are the replicates; cells never are.**

| Basic, as labelled | Name in `de` | Default |
| --- | --- | --- |
| Cell groups | `group_column` | cell type when every cluster is named, else cluster |
| Samples (the replicates) | `sample_column` | suggested from the data (cores nested in patients) |
| Condition | `condition_column` | none: the analyst chooses |
| Test against reference (one setting, two selects) | `test`, `reference` | **none: never guessed**, since it sets the sign of every fold change. With two values, choosing one fills the other |

Any categorical column may be the groups, the samples or the condition; the mock-up offers the
names of its made-up ones.

Advanced, in this order: Groups to test (`groups`, all), Covariate (`covariate_column`, none), The
covariate holds (`covariate_type`), Fewest cells of a sample in a group (`min_cells`, 10), Leave
out unmatched samples (`exclude_unmatched`), Independent filtering (`independent_filtering`),
Adjusted p-value (`alpha`, 0.05), Handle outliers (`outliers`), Shrink fold changes (`shrink`),
and under *Checks on the p-values*: rise (`checks.rise`, 1.5), hump (`checks.hump`, 1.5), fewer
genes than (`checks.few_genes`, 500), fewest counts in the histogram (`checks.min_mean`, 5).

| State | Shows | Button |
| --- | --- | --- |
| no groups | make clusters first | Go to Clusters |
| no sample or condition column | what is needed, and that it is added as a new object | Add metadata in Samples |
| no condition, or no direction, chosen | each candidate column with its **samples** per value | Run, off |
| ready, or settings changed | the sides table below; after a run, "the last results are kept" | Run; Undo my changes |
| nothing testable, or no group checked | the reason | Run, off |
| a sample with two conditions | the refusal and who has both | Compare within patients, when a patient has both; else off |
| running | progress | Cancel |
| done | the result | Show *gene* in Explore (that gene, that group highlighted) |
| out of date (QC, clusters, names, joins) | the old results, said to be old | Run again |

**Before running**, the sides table: a row per group, a column per sample under *reference* and
*test*, the cells of that sample in that group, struck when under `min_cells`, and what will
happen: "tested, 3 against 3"; "tested, 2 against 2: read with care"; "**not tested:** the test
level has 1 sample with enough cells" (the backend's words). Under it, everything left out: cells
with no sample or condition (and their cores), cells set aside, samples in neither level.

**Several cores of one patient.** The patient is the sample and its cores are summed, said under
each name. With cores as samples while a patient column is coarser, the screen warns that cores of
one patient are not independent; it does not block. A patient with two values of the condition
(tumour and adjacent normal) is refused as today; for any such condition, *Compare within
patients* writes a column patient × condition (a new object), sets it as the sample and the
patient as covariate.

**A paired design is counted in pairs, not samples**: "tumour against adjacent normal, within 2
patients", "tested, 2 pairs: read with care", and the patients with one side only are named as not
informing the contrast. *Read with care* (two samples or pairs a side) stays with the group and in
the result's heading.

**The result**, three columns: groups with samples per side and genes higher and lower (or "not
tested"); the genes of the chosen group: log2 fold change first, then ± standard error, adjusted
p-value (a dash says why there is none), mean count; and **one gene, one dot per sample**, with a
table under it of cells, counts and value of every sample, joined by patient in a paired design. A
group not tested shows its reason and those values, and no statistic. Genes are sorted by the size
of the fold change or by p-value (click the column head). Those with a mean count under
`checks.min_mean` are grey, marked *few*, and last when sorted by fold change, since a large fold
change of a few counts says little. *Download this group (CSV)* is in `⋯`, off for a group that
was not tested.

**Checks and plots** are one folded line above the result, with the number to read: the p-value
histogram's findings with their caveat, two a side, small samples left out, groups not tested,
unmatched cells, PyDESeq2's own notes, and, for clusters, that a condition can also change which
cells fall in a cluster. The plots of today stay there (sample components coloured by condition or
covariate, fold change against mean, dispersion), as do the check reviews. The step's code and the
unreviewed-inputs line keep their place under the evidence; the report keeps using today's
`DeReport`, so restyling must not break it.

**No volcano plot.** It ranks genes by how small a p-value is and hides the samples. With a panel
of hundreds of genes the table shows them all, and the dots per sample are the evidence. The
fold-change-against-mean plot, which exists, stays in the fold.

**Mock-up.** The test there is a linear model on log2(counts per 10,000 + 0.5), with
Benjamini-Hochberg: **its p-values are illustrative**, and the screen says so. Independent
filtering, outlier handling and shrinking are recorded but not applied; 14 of 280 genes. The
made-up patients were given a difference in a few genes so that there is something to see.

**To build** (S under 300 lines, M 300 to 900): a dry run (M) for the sides table, pairs, cores of one patient,
problems, everything left out, candidate columns and the suggested sample column, all worded in
Python; the views (M, two PRs); **saved counts and totals for every sample and group**, shown as
counts per 10,000 of the sample's counts in the group (S to M; older results say *Run again to see
values*); `lfc_se`, `p_value` and all genes on the genes route (S; the mean count shown is
PyDESeq2's base mean); the patient × condition column, which must carry *unmatched* samples or
doublets come back (S to M); Run off with no group checked, since empty `groups` means all. On a
processed file Run does quality control first, which `de` needs.

## Explore

- **Panes:** one, two side by side, two stacked, or four (the *Layout* menu). A pane shows
  UMAP, PCA or Tissue, chosen in its header. Its `⋯` menu: fit, maximise, open in its own
  window, colour this pane by…, PCA components, point size or zoom to core, export, close.
- **Colour:** one search field for cell columns and genes, and one legend in the one side
  column, for all panes. **A pane can differ:** *Colour this pane by…*; its header says
  "coloured by X", it has a small legend of its own and *Use shared colour*. All four may
  differ: a few MB per million cells each (estimate), no extra GPU memory.
- **Highlight:** click a legend entry (Shift adds). The same as a selection.
- **Select:** Box, Lasso, Polygon, one group for the window; press the chosen one again to move
  the view. Polygon: click corners,
  Enter or double click closes, Backspace removes one, Esc cancels. Shift adds. Keyboard
  users select by legend entry.
- **Selected cells** carry a dark ring (light in dark mode) and the rest turn faint, under any
  colouring. Zero expression is a mid grey, so it is never read as "not selected".
- **One selection** for every pane and the window. A bar appears with the count, *Name these
  cells…*, *Save selection*, *Clear*. No bar, no controls, when nothing is selected.
- **Own window (R14):** the UMAP or PCA pane leaves the layout into a movable, resizable
  window: view, colour, legend, tools, fit, count, Clear, project name. No menus, no gene
  search. Closing it returns the pane. The mock-up draws it inside the page and fits the
  tissue beside it. The product opens a second window (`popout.html`, which holds no token
  and asks the server nothing), needs a small Electron allow-list change, and can go to a
  second screen. **Build may be staged:** panes first, then the browser window, then
  Electron. It is part of the design, not an extra.

**Xenium layers** (*Layers* on a tissue pane): cells filled by colour, outlines, morphology image
and channel, transcripts for up to 3 genes. Image and transcripts are off until asked for.
Transcripts follow P1D-15: up to 10 genes, lowest quality (20), most points drawn (50,000). A line
under the pane says what is loaded: image level, "outlines: zoom in" or their number, "n of N
transcripts in view" or "sample of N", and the quality limit. Filled outlines are a new polygon
layer, drawn only when zoomed in. Outlines are drawn when about 20,000 cells or fewer are in view
(the mock-up: 1,600). Needs the tiled index of P1D-14 to P1D-17, written beside the results, never
in the source folder.

## Adding metadata and regions

Both live in **Samples**, also reached from *Add data* in the project menu.

Today sample metadata is one step per analysis (one cell table, one sample table), and running it
again replaces its result. The design needs **a list of joins and labels in one step**, each with
its own Undo, an analysis created on the first write for a processed file, and progress while it
writes. Medium to large.

**Merge preview**, before anything is written: table, key in the table, column of the cells; cells
with a row and the values with none; table keys used and those with no cells; each new column with
an editable name, type, number of values and examples; first rows of the result. A name that
exists gets a new one: nothing is overwritten. A repeated key stops the commit and names the key.
The button says *Add 3 columns*. The result can be undone.

**Regions:** load GeoJSON or a shape file (converted to a new GeoJSON); see the outlines on the
tissue; set coordinates and the name field; *Use these regions*; then join the core table through
the same preview. Outlines that miss the cells say so and cannot be used. Regions come before
quality control, or later steps go out of date. The counts of cells inside and in no region before
*Use these regions* need a dry run (new route).

## Look

- **Type:** IBM Plex Sans and Mono (bundled today). 20, 15, 13 and 11.5 px; 400 and 600.
- **Spacing:** multiples of 4; space separates before a line, a line before a box.
- **Sizes:** header 48, path 50, controls 30 to 32, settings column 296, legend 216.
- **Colour, light / dark:** background `#f7f7f6` / `#161616`, surface `#ffffff` / `#1f1f1e`,
  text `#1a1a19` / `#ececea`, muted `#595955` / `#abaaa5`, accent `#1c5cc4` / `#8ab3f5`,
  error `#a8231c` / `#ff9289`, warning `#7a5300` / `#e2b55b`. Text pairs are 5.3:1 or more,
  control borders 3.6:1. Data: a colour-blind-safe categorical set, viridis for amounts.
- **Components:** text buttons, segmented switch, select, search menu, number field, one
  fold, table, dialog, menu, legend row. No tags, pills, cards, tiles or side tabs.
- **Carbon: keep it and restyle by theme tokens** (neutral greys, hairlines, small size). The
  clutter came from the layout, not the library; replacing it is several thousand lines and
  a new round of accessibility work. The mock-up is plain HTML that imitates the result.

## R1 to R14

*Met*: the design does what was asked; building it is still to do. *Partly*: something asked
is not there. *Differently*: done another way, for the reason given.

| R | How | Status |
| --- | --- | --- |
| R1 | Projects screen, Open data | met |
| R2 | The owner's words, with path, Locate, Remove | met |
| R3 | Facts and "have not been processed", with the choice | met |
| R4 | A view per step with the path on top | differently: neighbour graph and UMAP share one view (nobody judges a graph), markers live in Cell types (they answer what a cluster is) |
| R5 | Basic and folded Advanced; neighbour search pynndescent, exact, annoy, hnsw | partly until built: **annoy and hnsw do not exist**; each needs a new compiled dependency (`annoy`, `hnswlib`, or `sklearn-ann`), if the owner says yes |
| R6 | Explore once an embedding exists (or without processing, for the tissue); clusters and types optional | met |
| R7 | 1, 2 or 4 panes; change the view; colour per pane | met |
| R8 | Morphology, outlines, transcripts as lazy layers, with a line of what is loaded | met in the design only; the largest new work. **Importing a raw Xenium folder** from the interface does not exist and today reads it whole into memory |
| R9 | Legend highlights any stored column | partly: **RDS is not read**; it must be converted to h5ad first |
| R10 | Preview, then commit | met; needs the new join step |
| R11 | Source read only; every edit writes a new object | met |
| R12 | GeoJSON and shape files, regions as samples, core table | met; shape files are converted to GeoJSON; drawn outlines only as far as GeoJSON holds them |
| R13 | Box, lasso, polygon; linked | met |
| R14 | Movable, resizable window | met in the design; the mock-up draws it inside the page; may be staged |

**Left out of the mock-up:** drawing regions, landmarks and image alignment, channel
adjustment, checks and reviews, the code of a step, report and script, set operations on
saved selections, hiding a category, the plots of Compare. They exist today and must be
kept. Each has a place (Samples, under the evidence, `⋯`, Layers, Saved selections, the
legend) but is not drawn yet.

**New backend and desktop work:** recent projects and Locate; the facts of "What was found";
the join and label step, its preview, and an analysis created on first write; copy an
analysis; naming a file's clusters without a run; shape file conversion; a dry run for
regions; a reader for 10x counts; Xenium import as a job; transcript and outline routes with
their index; the pop-out's Electron allow-list; annoy and hnsw, if chosen; what Compare needs (above). Also new in the
front end: the pop-out viewer. "Run to UMAP" is front end only, and stops after the running
step if the window closes.

## Questions, all answered

The owner accepted every recommended answer on 2026-12-30.

| Question | Recommended |
| --- | --- |
| RDS: conversion instructions only, or read it in the app? Reading needs installed R (medium) or bundled R or a parser (large, and a wrong value would be silent) | Instructions now; installed R later if people ask |
| Add annoy and hnsw? | Not yet: add "exact"; add them if a real analysis needs them |
| Shape files as well as GeoJSON? | Yes, converted: the libraries are already installed |
| Are transcripts and outlines in scope now (P1D-14 to 17)? | Yes, R8 asks for them; benchmark the index first |
| May the desktop app open files anywhere on disk, not only a data folder? | Yes, only through the system's file dialog |
| Merge or drop the unmerged P1D-19 before rebuilding? | Merge its non-visual parts, drop its layout |
| Own window in the first release, or after panes? | After panes, before transcripts |
| A file's clusters: markers with no cell set aside? (today the step follows quality control) | Yes, and say so |
| Compare: may the step save summed counts per sample, so that each gene's values can be shown? | Yes: without them the evidence cannot be shown |
| Compare: offer *Compare within patients* (writes patient × condition), or only say what to do? | Offer it |
| Compare: sort genes by fold change (low counts last), or by p-value as today? | Fold change |
| Compare: warn about, or leave out, patients with one side only in a paired design (the test keeps them today)? | Keep and name them |
| Compare: warn only, or refuse, when cores of one patient are used as samples? | Warn: checks advise |

# Interface redesign: brief

2026-12-29. The owner halted all building and asked for an overhaul: "The interface is too cluttered and looks unprofessional." "As someone who is already experienced with these kinds of analyses, I find that the software is overwhelming with buttons and options." No product code is written until the owner accepts a design.

## What the owner asked for

| ID | Request |
| --- | --- |
| R1 | At start, a window asks for a project to load, or lists projects loaded before |
| R2 | If a listed project is not there any more and the user clicks it, say that it cannot be found, and that it was removed from the machine or its path has changed |
| R3 | A counts matrix that was not processed: say so, and ask whether to go through the workflow in the software |
| R4 | Each workflow step is a view of its own, with a visual cue of where the user is, like a Nextflow chart or a row of chevrons |
| R5 | Each view has the parameters it needs, split into basic and advanced. Example of advanced: the backend of UMAP ("annoy" or "hnsw"), the minimum distance |
| R6 | The aim of the workflow is a UMAP. The user can go on to clusters and cell types, but may enter Exploration as soon as there is a UMAP |
| R7 | Exploration: the main panel is the embedding (UMAP). It can be split into panes with different embeddings (PCA, spatial), and the user can change what a pane shows |
| R8 | A Xenium project also loads the morphology TIFF images, the segmentations and the transcripts, lazily; only parts of them where parquet or Zarr allow it |
| R9 | Highlight groups of cells by the covariates that came with a processed object (RDS of a Seurat, SingleCellExperiment or SpatialExperiment object, AnnData, SpatialData, h5ad) |
| R10 | Add one's own metadata by naming the key to merge on, and inspect the merge before it is committed |
| R11 | "An absolutely crucial and unbreakable pillar": input data is immutable in any context. Only new objects are written |
| R12 | GeoJSON or shape files with regions of interest. Regions can group cells into samples, as with the cores of a tissue microarray, and their labels can link to core metadata |
| R13 | Select with a lasso, a box or a point polygon in an embedding; the selected cells are highlighted in the spatial view |
| R14 | An embedding such as the UMAP can be a separate, resizable window to select from, with the spatial view as the main window |

## What this changes

- **Audience.** The owner speaks as an experienced analyst. Earlier the first users were bench biologists who do not code. Design so that neither is overwhelmed; basic and advanced settings are the owner's own answer to that.
- **Workflow.** On 2026-12-28 the owner refused a mock-up as "too hand holdy" and asked for a workbench like QuPath. R4 now asks for a view per step with a visible path. Take R4 as the later word, but keep what the refusal was about: the user can go back, look at any step's evidence, and is not lectured. Say how the design does both.
- **Two places instead of one window.** Workflow and Exploration are separate. The present window does both at once, which is a likely cause of the clutter.
- The four steps drafted in P1D-19 to P1D-22 patch the present window and are on hold.

## Known facts, checked in the code on 2026-12-29

| Request | Today |
| --- | --- |
| R1, R2 | A list of datasets in a data folder. No recent list, no "not found" message. Planned in P1D-18 and P3-04 |
| R3 | Nothing detects whether a matrix was processed |
| R5 | UMAP has `min_dist`, `spread` and `start`. The neighbour search is pynndescent, through scanpy. "annoy" and "hnsw" are neighbour-search methods, so they belong to the graph that UMAP is drawn from; they would be new dependencies |
| R8 | Cells, spots, bins and image channels are read. Transcripts and outlines are not: P1D-14 to P1D-17, waiting for a decision on scope that R8 seems to give |
| R9 | AnnData and SpatialData open. RDS does not: `docs/requirements.md` puts it out of scope, with a guide to convert (`docs/guide/from-r.md`). Reading RDS needs R or a parser |
| R10 | The sample metadata step joins by a key and reports what did not match, but only after it was run. There is no preview |
| R11 | Holds, and is tested by checksum. Results go to a separate analysis store |
| R12 | GeoJSON regions, an ID for each, a region table, regions as samples. Shape files are not read |
| R13 | Lasso and box, linked in both views. No polygon by points |
| R14 | Not there. In Electron, `desktop/src/main/window.ts` refuses new windows, on purpose |

## Rules that stay

- R11, and the scientific rules in `CLAUDE.md`.
- Checks advise. Nothing says that a result passed or is valid.
- Every parameter is reachable, editable and recorded. The code of an analysis stays available, though it need not be on screen.
- No network at run time. Smooth with a million cells.
- 1280 by 800 without scrolling the page; keyboard; light and dark; WCAG 2.2 AA.
- Carbon is not a given. Keep it, restyle it or propose another, with the cost.

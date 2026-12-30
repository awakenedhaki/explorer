# Interface redesign: discussion log

What was asked, what was answered, and what was decided. Kept by the design engineer.

## Draft before the assessments (design engineer, 2026-12-29). Nothing here is settled.

Map: Start -> (unprocessed notice) -> Workflow <-> Explore. Adding metadata and regions are
two dialogs reached from either place, not steps of the path.

Path: Quality control > Normalise > Variable genes > PCA > Neighbours > UMAP, then, set apart
and optional, Clusters > Markers > Cell types. Every chevron opens at any time.

Look, two directions: A "instrument" (neutral surfaces, hairlines, one accent, data is the only
other colour); B "notebook" (warm paper, serif headings, the report as the screen). Leaning to A.

## Assessments received
UX reviewer: R1-R14, journeys, settings by step, ten checks. Frontend developer: feasibility.md.
The coordinator set five points that stay as the owner asked (R14 pop-out in the design; R5
annoy/hnsw choice under advanced; R2 wording; R9/R12 RDS and shape files in the open dialogs;
R4 a view per step, graph and UMAP may share one).

## Round 1

| # | Point | Asked by | Answers | Decision |
| --- | --- | --- | --- | --- |
| 1 | Does every open pass the "what was found" screen? | design | UX: first open of new data only; reachable from the project menu; again if a source changed or is missing | As UX. A processed project reopens where it was left |
| 2 | Path length at 1280 | design | UX: 10 fits but merge Markers and Cell types; FE: 10 fits as compact text steps, split them | Merge: one Cell types view (markers are its evidence). 9 steps: Samples, QC, Normalise, Variable genes, PCA, UMAP, Clusters, Cell types, Compare. Fewer items and one decision (what is this cluster) beats one view per backend step |
| 3 | Where naming happens | design | UX: agree; a file's own clusters must be nameable without QC or normalisation; selection bar needs "Name these cells". | As UX. Backend: naming a column of the file must not need a run |
| 4 | Explore toolbar | design | UX: Layout one menu; one search for columns and genes; pane menu keeps fit, maximise, export. FE: where do channels, cell sets, set operations go? | As UX. Channels in the tissue pane's Layers; cell sets as a folded section under the legend; stains and alignment in Samples |
| 5 | Pop-out contents | design | UX: view, colour, legend, tools, count, Clear, project name, fit. FE: buildable, M (600-800 lines); cut colour select first | All of UX's list. Colour lists columns and the gene already chosen |
| 6 | Colour per pane | UX, FE: one for all | UX put it to the owner | **Decided by the coordinator, because of R7:** one colour at first; "Colour this pane by…" in the pane menu; the pane says so, has its own small legend and a way back. Selection stays shared |
| 7 | annoy and hnsw | design | UX: show the choice. FE: not built, so do not draw "not installed"; offer automatic/pynndescent/exact | Coordinator and owner's example: show pynndescent, exact, annoy, hnsw as ordinary choices; no "not installed" state. design.md marks annoy and hnsw as new dependencies, shipped with the app if the owner says yes (open question) |
| 8 | Neighbour settings in the UMAP view | FE | They belong to the graph, which clusters read | Grouped under "Neighbour graph", with "also used by clusters" |
| 9 | Work on a copy before re-running | design | FE: does not exist; new route, S | Offered; listed as new backend work |
| 10 | Run to UMAP | design | FE: front end only, S; closing the window stops after the running step | Kept, with that limit |
| 11 | One slide or one core in the tissue view | design | FE: one slide, all cores | As FE; "zoom to core" in the pane menu |
| 12 | Cost of colouring panes differently (point 6) | design | FE: about no extra GPU memory; 8 MB, up to about 20 MB (gene or continuous), of browser memory per differing pane at 1M cells (estimates); a selection recolours each differing pane in turn; code about M. No limit needed. FE would have the side legend follow the active pane | No limit: all 4 may differ. The side legend stays the shared colouring and each differing pane carries its own small legend, as the coordinator asked. A selection is shared by all panes |

## Review of the mock-up (one round, 2026-12-30)

Stopped in between by a usage limit; resumed from the files.

**UX reviewer** ran its ten checks at 1280x800 and 1920x1080: 7 yes, 3 no (controls in Explore
with two panes: 14; "say it once"; a legend on the Clusters step).

| Point | Answer |
| --- | --- |
| Markers too thin to name a cluster by | Taken: AUC, fold change, in and out, rank by, show all, gene colours the plots |
| Renaming, then leaving without saving | Taken: names typed in the table, Enter records, undo; no Save button |
| Read-only and "new result" said everywhere | Taken: Projects, project menu and merge dialog only; no standing footer |
| Resolution chosen twice; no legend on Clusters | Taken: the table row is the choice; numbers on the clusters |
| 14 controls in Explore | Taken: no Move button, Add data in the project menu; now 12 |
| Fixed limits only for genes | Taken for counts and genes; mitochondrial limit has no genes in this panel and stays in the "not drawn" line |
| Markers of a file's clusters would set cells aside | Taken: normalise only, no cell set aside; asked of the owner |
| Zero cells hide expressing ones | Taken: cells above zero drawn last and larger |
| One grey UMAP cannot be judged | Taken: quiet colour choice, sample by default |
| Compare is a placeholder | Said plainly: not designed; asked of the owner |

**Frontend developer**, ten points (read the source, did not click through):

| Point | Answer |
| --- | --- |
| "Components to use" is the graph's `n_pcs`, not PCA's | Taken: moved to the UMAP view |
| Joins and labels do not work as one-step reruns | Design.md states the new list-of-joins step, M to L; not drawn |
| Results shown that nothing computed | Taken: marker run for a file's clusters, a run for the second UMAP, "use resolution" reworded |
| Counts matrix and raw Xenium do not open today | Marked in design.md; wording of "What was found" fixed |
| Controls of today's window with no home | Menu entries added (session, CSV, shortcuts, sample, colour range, opacity, point limit, counts layer); not working in the mock-up |
| Advanced lacks schema settings | Design.md: Advanced lists every setting of the schema; mock-up says which are not drawn |
| Cells-in-region count needs a dry run | Kept, listed as new backend work: seeing it before committing is the point (UX) |
| Transcripts differ from P1D-15 | Taken: 10 genes, quality 20, most drawn 50,000, filter in the status line |
| RDS script differs from the guide | Taken: the guide's `anndataR` script |
| New backend work incomplete | Taken |

**Coordinator**, six points: selected cells now carry a ring and zero expression has its own grey;
cells set aside are in no UMAP, PCA or cluster, asserted by a script; limits drawn on the QC
histograms with a per-core table; messages moved to the bottom line; region names have room;
R9 is "partly", and the other rows were rewritten as strictly.

## Compare conditions (designed 2026-12-30, one review round)

Design choices: one view per the accepted pattern; four basic settings; the sides table
before running; effect first and one dot per sample; no volcano plot; a paired fix for a
patient with both conditions.

**UX reviewer:** all checks yes except controls at rest with a result (12, header menus
counted).

| Point | Answer |
| --- | --- |
| A paired design reads as more replicates than it has | Taken: counted in pairs; one-sided patients named |
| "Read with care" lost after running | Taken: in the group's row and the heading |
| Low-count genes not visibly grey; bold unexplained | Taken: greyed, marked "few", bold explained (adjusted p) |
| Explore after a result was a dead end | Taken: "Show *gene* in Explore", with the group highlighted |
| Checks line below the screen with many samples | Taken: above the three columns |
| 12 controls | Taken: sort by the column heads, CSV into the `⋯` menu; now 10 |
| Folded summary left settings out | Taken |
| Direction guessed alphabetically | Taken: never guessed (the frontend developer asked too) |
| Status line stays; "column(s)" | Taken |

**Frontend developer** (read against the backend):

| Point | Answer |
| --- | --- |
| No normalised counts for untested groups or left-out samples; sums not saved | Taken: save sums and totals for all; one value, counts per 10,000 |
| Paired fix tied to column names; a combined column slips past "unmatched" | Taken in design.md (any condition; backend must carry unmatched). The mock-up shows it for tissue |
| CSV is per group | Taken: "this group", off when not tested. All groups not added |
| No group checked would test all | Taken: Run off |
| Sample and direction defaults guessed from names | Taken: direction never; sample from a dry-run suggestion; any categorical column |
| Mean count is base mean; genes route lacks SE and p; dash needs a reason | Taken |
| Left-out cells, "nothing testable", notes not in "To build" | Taken: in the dry run, wording from Python |
| PyDESeq2 notes, reviews, PCA colour, code, report, colouring by gene had no place | Taken: listed in design.md; "Show in Explore" colours the cells |

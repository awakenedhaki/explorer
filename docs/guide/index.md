# Tessellum

Tessellum opens single-cell and spatial transcriptomics data in your
browser. It runs entirely on your own machine and never changes your data.

![Tessellum showing an embedding beside the tissue positions of the same cells](images/interface.png)

With it you can:

- view any stored embedding beside the tissue, coloured by a gene or a cell
  column;
- select cells in either view and see the same cells in the other;
- summarise a selection: composition, expression by group, and an exploratory
  gene ranking;
- pick up where you left off, and export selections and figures.

It also has a [guided analysis](workflow/index.md), from raw counts through quality
control, clustering and cell labels to differential expression. Every step records what it
did, and a run can be exported as a report or as a script that repeats it.

It reads AnnData (`.h5ad` and `.zarr`) and SpatialData (`.zarr`) files.

Start with [Install](install.md), then the [Quick start](quick-start.md). If
your data is in R, see [From R](from-r.md).

## Privacy

The server listens on `127.0.0.1`, so other machines cannot reach it, and each
launch creates a new random token that every request must carry. Tessellum sends
nothing over the network. [On a server](server.md) you can choose to let other computers
connect.

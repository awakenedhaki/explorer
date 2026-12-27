# Neighbour graph

## What it shows

How many links there are between cells, and whether the graph is in one piece.

## How to read it

- Several pieces mean that some cells have no path to the others. This happens with cell types that differ strongly, and with batches that were not corrected.
- A very small piece can be a rare cell type, doublets or damaged cells. Its marker genes will tell.
- Euclidean distance is the usual choice. Cosine and correlation compare the direction in which cells differ and not how far, which can bring together cells of one type at different strengths. A group that appears under one distance only depends on that choice.
- More neighbours give a smoother graph and larger clusters. Fewer keep small groups apart, and follow noise more.

## What it cannot tell

Every cell gets neighbours, also when none is really alike. The graph does not say how close they are.

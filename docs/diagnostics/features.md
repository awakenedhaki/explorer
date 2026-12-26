# Feature selection

## What it shows

The mean of each gene against the score it was ranked by, with the selected genes in blue and the highest named.

## How to read it

- Look for genes you know from the tissue among those named. Their absence is a reason to look again at the earlier steps.
- Names that belong to stress, the cell cycle, haemoglobin or ribosomes show what else will shape the clusters.
- If the selected genes reach far into the cloud of the others, fewer would do. If they stop well above it, more could be used.
- With a batch column, genes that vary in more batches come first, so that differences within one batch count for less.

## What it cannot tell

A gene that is not selected can still differ between groups. Markers and differential expression use every gene that passed, not only these.

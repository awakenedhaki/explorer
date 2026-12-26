# Cluster markers

## What it shows

The genes that best separate each group from the others, by effect size, with the share of cells in which each gene is found.

## How to read it

- AUC is the chance that a random cell of the group has more of the gene than a random cell outside it. 0.5 is no difference and 1 is a perfect marker.
- The mean over the other groups finds genes that are high in general. The smallest finds genes that separate the group from the one most like it.
- Prefer genes found in many cells of the group and few others. A high fold change in detection alone can rest on a few cells.
- A group without any good marker may be part of another one.

## What it cannot tell

There are no p-values, on purpose. The groups were found from the same genes, so a test between them would give small p-values even in noise.

# Quality control

## What it shows

How many cells fail in each sample and why, the distribution of each measure with its limits, and counts against genes detected for all cells.

## How to read it

- Dashed lines are the limits. A limit in the gap between two peaks separates two kinds of cell. A limit that cuts through a single peak removes cells much like those it keeps.
- With the MAD method, limits follow each sample. If most cells of a sample are poor, its limits will be too loose.
- In the last plot, cells with few genes, few counts and a high mitochondrial share are probably damaged. Cells with a high share but many genes can be healthy, as in heart or kidney.
- Many counts and genes can mean two cells in one droplet, or a large cell.

## What it cannot tell

A cell type that is small or has little RNA can fail for being what it is. Compare the cells that fail with your clusters before relying on the limits. Doublets and ambient RNA are not looked for.

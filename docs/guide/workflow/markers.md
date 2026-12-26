# Cluster markers

This step finds the genes that mark each cluster. Choose the column with the
groups, such as `leiden_r1`. Every group is compared with each other group, gene
by gene, with four effect sizes:

- **AUC**: the chance that a cell of the group has a higher value than a cell of
  the other. 0.5 means no difference and 1 a perfect marker.
- **Cohen's d**: the difference in mean, in standard deviations.
- **Difference in mean**, of log-normalised values.
- **Detection**: the log2 fold change in the fraction of cells with the gene.

**Sort by** sets how a gene's comparisons are summarised. The mean suits most
cases. The smallest finds genes that set the group apart from every other one,
even the closest. The best rank finds genes that set it apart from at least one.

Choose a gene in the table to colour the cells by it. **Download CSV** saves every
gene with every summary. **Show all groups** opens a dot plot and a heatmap of the
top 5 genes of each group.

There are no p-values. The clusters were found from the same data, so a test would
call genes significant even between clusters that mean nothing. To compare
conditions, do not use this step: cells of one sample are not independent.

The effect sizes are those of `scoreMarkers` in the R package scran. From groups
with over 5,000 cells, the AUC uses 5,000 drawn at random, and a note says so.

## Parameters

{{ parameters: markers }}

## How to read the result

{{ notes: markers }}

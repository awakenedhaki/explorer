# Principal components

This step sums up the selected genes in a few numbers per cell, 50 unless you
change it. Later steps compare cells by these.

**Scale genes** divides each gene by its standard deviation, so that highly
expressed genes do not dominate. It applies to log-normalised values only. Many
tutorials also limit scaled values to 10; this step does not.

- **Variance explained** shows how much each component adds. Where the bars level
  off, further components add little.
- **Genes with the largest loadings** shows which genes make up each of the first
  10 components.
- **Correlation with cell quality** compares the first 20 components with counts,
  genes detected, mitochondrial percentage and size factor. A note appears when
  one of the first 5 follows any of these closely (above 0.5): it may reflect
  sequencing depth or damaged cells as well as biology.

The first two components appear in the embedding view as **PCA (this analysis)**. Cells that
failed quality control have no position there, so they are not drawn; the spatial
view still shows them.

## Parameters

{{ parameters: pca }}

## How to read the result

{{ notes: pca }}

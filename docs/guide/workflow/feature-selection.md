# Feature selection

Most genes say little about how cells differ. This step picks those that vary
most, 2,000 unless you change it, for later steps to work with.

- **seurat** compares each gene's variation with genes of similar expression.
- **pearson_residuals** takes the genes with the largest residual variance. It
  suits data normalised the same way.

With several samples or batches, choose their column under **Batch column**.
Genes are then ranked within each, and those selected in most come first, so
differences between batches do not drive the choice.

The plot shows the selected genes in blue, with the best ones named. A note
appears if more than 5% of them are mitochondrial or ribosomal: the selection may
then follow cell quality more than cell type.

## Parameters

{{ parameters: features }}

## How to read the result

{{ notes: features }}

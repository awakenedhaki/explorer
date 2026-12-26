# Validation: name of the dataset

- Date, and version of tessellum:
- Dataset, platform, cells, genes, samples:
- R analysis: packages and versions:
- The run's HTML report and script are kept in:

Do not commit data, or names that identify a person.

## How to compare

Use the same cells, the same parameters and the same genes in both. Where they differ by
design, say so. Some differences are expected and are not faults:

- UMAP positions, cluster numbers and the signs of components differ between programs.
- Seurat limits scaled values to 10, and by default ranks variable genes by another
  method (`vst`).
- Seurat scales to 10,000 counts per cell; the default here is the median cell.
- DESeq2 in R and PyDESeq2 differ slightly in the estimated dispersions.

## Results

| Step | Compare | Expect | Found |
| --- | --- | --- | --- |
| Quality control | Cells kept by both, with the same thresholds | The same cells | |
| Normalisation | Correlation of log values, for 100 genes | Over 0.999 with the same target | |
| Feature selection | Genes selected by both | Most, if the method is the same | |
| Principal components | Correlation of the first 10, whatever the sign | Over 0.95 for the leading ones | |
| Clustering | Adjusted Rand index at a similar number of clusters | Judge with the marker genes | |
| Cluster markers | Top 20 of each cell type against `scran::scoreMarkers` | The same genes, for the same clusters | |
| Cell labels | Known marker genes in each label | As in your analysis | |
| Differential expression | Fold changes and p-values against DESeq2 on the same sums | Correlation over 0.99 | |

For a tissue microarray, also:

| Step | Compare | Expect | Found |
| --- | --- | --- | --- |
| Regions | Cells in each core against your own assignment | The same, but for cells on an edge | |
| Regions | Core names, at three cores you recognise | Right | |
| Registration, if used | Error without each landmark | Under one cell's width | |

## What differed, and why

## What the interface made hard

## Conclusion

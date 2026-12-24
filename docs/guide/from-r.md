# From R

Tessellum reads AnnData files, so convert Seurat and SingleCellExperiment objects
first. The original object is not changed.

Two things matter whichever package you use:

- **Name the main matrix.** Tessellum shows the main matrix, `X`, unless you
  choose a layer. Log-normalised values are usually the ones to look at.
- **Make groups factors.** Turn cluster, sample and condition columns into
  factors, especially when clusters are numbers. Numeric columns are coloured as
  a continuous scale.

## With anndataR

[anndataR](https://anndatar.scverse.org/) converts both kinds of object and does
not need Python. It needs R 4.5 or later.

```r
install.packages("BiocManager")
BiocManager::install(c("anndataR", "rhdf5"))
```

By default it copies every assay or layer but leaves `X` **empty**, so set
`x_mapping`.

For a Seurat object:

```r
library(anndataR)

seurat_obj$seurat_clusters <- factor(seurat_obj$seurat_clusters)
write_h5ad(
  seurat_obj,
  "my_data.h5ad",
  assay_name = "RNA",
  x_mapping = "data"
)
```

`data` is Seurat's log-normalised layer. Only one assay is converted at a time.
If the layers are split by sample, as `data.1`, `data.2` and so on, first run
`seurat_obj <- JoinLayers(seurat_obj)`. Images in a Seurat object are not
converted.

For a SingleCellExperiment:

```r
library(anndataR)

write_h5ad(sce, "my_data.h5ad", x_mapping = "logcounts")
```

## With zellkonverter

[zellkonverter](https://bioconductor.org/packages/zellkonverter/) converts
SingleCellExperiment objects. It installs its own copy of Python the first time
it runs.

```r
BiocManager::install("zellkonverter")

library(zellkonverter)
writeH5AD(sce, "my_data.h5ad", X_name = "logcounts")
```

Without `X_name`, the first assay is used, which is often the raw counts.

## Spatial positions

Tessellum looks for positions in a reduced dimension called `spatial`. For a
SpatialExperiment object, before writing:

```r
reducedDim(spe, "spatial") <- spatialCoords(spe)
```

## Check the result

```sh
tessellum info my_data.h5ad
```

If a cluster column is listed as continuous, make it a factor and write the file
again.

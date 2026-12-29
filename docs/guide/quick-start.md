# Quick start

## 1. Look at the file

```sh
tessellum info my_data.h5ad
```

This lists the cells, genes, layers, embeddings, samples and cell columns that
Tessellum can use. For one of the project's test files it prints:

```text
benchmarks/fixtures/spots.h5ad
  type        AnnData
  cells       1,000
  genes       200
  layers      normalised
  embeddings  X_pca, X_umap
  samples     s1 (500), s2 (500)
  columns
    sample               categorical, 2 categories
    condition            categorical, 2 categories
    cluster              categorical, 8 categories
    array_row            continuous
    array_col            continuous
    n_counts             continuous
  note        stored by cell; `tessellum prepare` makes gene reads fast
```

## 2. Prepare it

```sh
tessellum prepare my_data.h5ad
```

This writes `my_data.tessellum.zarr` beside the file, arranged so that each gene
is one fast read. Your file is not changed. You can skip this step for a small
dataset, but colouring by a gene is slower without it. See
[Preparing data](preparing-data.md).

## 3. Open it

```sh
tessellum launch my_data.tessellum.zarr
```

Your browser opens with the first embedding, or `X_umap` if there is one,
coloured by the column `cluster` if there is one. If no browser opens, use the
address printed in the terminal. Press Ctrl+C there to stop.

## 4. Try it

1. Type a gene symbol in **Gene**, in the toolbar.
2. Choose **Lasso**, then draw around some cells in either view.
3. Choose **Both** in the toolbar and open the **Composition** tab to see what you selected.

[The interface](interface.md) describes everything on the screen.

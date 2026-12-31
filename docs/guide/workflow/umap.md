# UMAP

UMAP places cells in two dimensions so that linked cells are close. There are two
UMAP steps, **A** and **B**, so that you can try two settings on the same graph.
A runs with the settings as they are, and B once you change one of its own. With both
done, press **Compare A and B** to see them side by side in the same
colours. The embedding view shows a layout when its run is done, and lists both as
**UMAP A (this analysis)** and **UMAP B (this analysis)**. In the file of the analysis
they are `X_umap_a` and `X_umap_b`.

- **Minimum distance**: lower values draw tighter groups.
- **Spread**: how far apart cells are drawn overall.
- **Start from**: *spectral* is scanpy's default. For many cells it needs a lot of
  memory: about 5 GB for 500,000 cells and 9 GB for a million. *pca* starts from
  the first two principal components instead, needs about 2 GB for a million cells,
  and is faster. The step tells you if *spectral* does not fit.

Distances between groups in a UMAP are not meaningful, nor are the sizes of
groups. If a pattern shows in only one of the two settings, do not rely on it.

The same random seed gives the same picture on the same computer. It can differ
slightly on another computer, or with other versions of the packages, which each
record lists.

## Parameters

{{ parameters: umap_a }}

## How to read the result

{{ notes: umap }}

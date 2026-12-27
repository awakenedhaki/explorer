# Neighbour graph

This step links each cell to the 15 cells most like it, comparing them by the
first 30 principal components. UMAP and clustering both start from this graph.

- **Components to use**: the plot of variance explained in the previous step shows
  where more add little.
- **Neighbours**: fewer show finer detail; more show broader structure.
- **Distance**: how the difference between two cells is measured. Both UMAPs and the
  clustering use the graph, so changing it changes all three. To compare two distances,
  make a run for each.

## Parameters

{{ parameters: neighbours }}

## How to read the result

{{ notes: neighbours }}

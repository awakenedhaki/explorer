# Clustering

This step groups cells that are closely linked in the neighbour graph. It does so
at several resolutions at once; each gives a cell column, such as `leiden_r1`,
that you can colour by. Higher resolutions give more, smaller clusters. When the step
is done, the map is coloured by the resolution open under **Look closer at**, which is 1
at first if you ran it. That shows one resolution; it does not choose it.

**Leiden** gives the same clusters as scanpy's igraph version. **Louvain** is the
older method, and slower.

Choose the **Sample column** to see which samples each cluster comes from. It does
not change the clusters.

The report shows the number of clusters and the modularity at each resolution.
Pick one under **Look closer at**, then:

- **Least separated clusters** lists the pairs with the most links between them.
  A value near 1 means as many links as chance would give: consider whether the two
  are really different, or try a lower resolution.
- **Show details** opens the links between every pair of clusters, the neighbourhood
  purity, and the samples in each cluster. Purity near 1 means that a cell's
  surroundings are in its own cluster; lower values mean clusters that mix.

With 3 or more samples, a note names clusters with over 80% of cells from one
sample. This can be a technical artefact, such as a batch effect, or real biology.

None of these says which resolution is right. Compare them with what you know of
the tissue, and with the marker genes.

## Parameters

{{ parameters: clustering }}

## How to read the result

{{ notes: clustering }}

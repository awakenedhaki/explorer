# Clustering

## What it shows

For each resolution, how many clusters there are and how large they are, how strongly they are linked to each other, how pure the surroundings of their cells are, and which samples they come from.

## How to read it

- Two clusters with an observed over expected ratio near 1 or above are barely separated. Merge them, unless their marker genes tell them apart.
- Purity near 1 means that a cell's surroundings are in its own cluster. A low median means that the cluster runs into others, as along a gradient of cell states.
- A cluster from one sample can be a batch effect, or a cell type that only that sample has.
- A higher resolution always gives more clusters. Choose the one whose clusters you can name.

## What it cannot tell

Clustering finds groups in any data, also where there are none. No number here says which resolution is right.

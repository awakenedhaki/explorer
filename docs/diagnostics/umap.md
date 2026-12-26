# UMAP

## What it shows

The neighbour graph laid out in two dimensions. Cells that are alike are near each other.

## How to read it

- Trust a group that stays together under both A and B. A pattern that only one of them shows depends on the settings.
- Colour by sample. Samples that form islands of their own can be a batch effect, or a real difference.
- Colour by total counts and mitochondrial share, to see groups that quality explains.

## What it cannot tell

The distance between two groups, the size of a group and the space inside it have no meaning. Two groups that touch need not be related. Do not find clusters by eye here: the clustering step uses the graph itself.

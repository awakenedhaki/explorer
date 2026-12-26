# Normalisation

## What it shows

The size factor of each cell, which is its count total divided by the target, and how it goes with the number of genes detected. With Pearson residuals, also the variance of each gene's residuals.

## How to read it

- Size factors within a sample usually form one peak around 1. A second peak can be a cell type with more RNA, or a group of poor cells.
- Samples whose peaks lie far apart were sequenced to different depths. Dividing by the size factor corrects the average, but not the genes that were missed at low depth.
- In the plot of residual variance, a gene that varies only by chance lies near 1. Those well above it carry the differences between cells.

## What it cannot tell

Library size normalisation assumes that cells have similar amounts of RNA. When they do not, part of a real difference is removed, and this plot does not show it.

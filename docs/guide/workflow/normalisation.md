# Normalisation

Cells differ in how many counts they have, mostly for technical reasons. This
step makes them comparable, using only cells and genes that passed quality
control. Your counts are not changed: values are worked out when they are
needed.

- **log_library_size** divides each cell's counts by its **size factor**, its
  total compared with the median cell, and takes the logarithm (`log1p`). To
  scale to a fixed total instead, such as 10,000, set **Counts per cell**.
- **pearson_residuals** measures how far each count lies from what the totals of
  its gene and cell would give by chance. **Theta** says how much counts vary
  beyond chance; 100 is usual.

The choice decides what later steps compute distances from. Cluster markers and
cell identification use the log-normalised values either way.

## Reading the report

- **Size factors** should be spread in a similar way in every sample. A sample
  far from the others was sequenced deeper or less deeply.
- **Size factor and genes detected** should rise together. Cells off the main
  band may be damaged, or two cells in one.
- **Residual variance and expression**, for residuals: most genes should lie near
  the line at 1, varying only by chance. Those far above it differ between cells.

## Parameters

{{ parameters: normalise }}

## How to read the result

{{ notes: normalise }}

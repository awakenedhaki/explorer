# Quality control

This step measures every cell and marks those that look damaged or empty. It
removes nothing from your file: cells that fail are marked, and later steps
leave them out.

It needs **raw counts**. If the main matrix is normalised, choose the layer with
the counts under **Counts**. A prepared store holds one matrix, so prepare it
from the counts: `tessellum prepare data.h5ad --layer counts`.

Choose the column that holds the **sample**, so that each sample is judged by
its own cells. Then choose how:

- **mad** finds each sample's median, and how far its cells usually lie from it
  (the median absolute deviation). A cell fails if its counts or genes detected
  are more than 3 deviations below the median, on a log scale, or its
  mitochondrial percentage is more than 3 above it. Change the 3 under
  **Deviations allowed**; a larger number keeps more cells.
- **fixed** uses the limits you type under **Fixed limits**, for all samples.

These are conventions, not proof that a cell is bad. Some healthy cell types
have few genes or many mitochondrial counts, so look before you go on: colour
the views by `qc_pass`, or by a reason such as `qc_fail_high_mt`. If a whole
cluster fails, the thresholds may be removing a cell type.

## Bringing cells back

Run the step again with other thresholds. To keep particular cells whatever
their values, select them, save the selection, and choose it under **Always
keep**.

## What it adds

| Column | Meaning |
| --- | --- |
| `total_counts` | Counts in the cell |
| `n_genes` | Genes with at least one count |
| `percent_mt` | Percentage of counts from mitochondrial genes |
| `percent_ribo` | The same for ribosomal genes, if you ask for it |
| `qc_fail_…` | Whether the cell fails for this reason |
| `qc_pass` | Whether the cell is kept |

Mitochondrial genes are those whose names start with `MT-` or `mt-`. If yours
are named otherwise, change the expression, or add a table that lists them. The
report says how many were found.

## Parameters

{{ parameters: qc }}

## How to read the result

{{ notes: qc }}

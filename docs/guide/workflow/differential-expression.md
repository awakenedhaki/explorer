# Differential expression

This step finds genes that differ between two conditions, within each cell group.
The counts of a group's cells are added up by sample, and the samples are compared
with PyDESeq2. Samples are the replicates: cells of one sample are not independent,
and treating them as replicates gives far too many significant genes.

Choose the columns with the groups, the sample and the condition, then the
**Reference level** and the **Test level**. A positive fold change is higher in the
test level. A **Covariate** accounts for one more difference between samples, such
as batch or donor. If it is a measurement, such as age, set **Covariate type** to
number; otherwise each value counts as a category, also batch 1, 2 and 3.

Each sample has one condition. If a donor gave a sample in each, use a column that
tells the samples apart, with the donor as the covariate.

| Samples in a condition, with enough cells | What happens |
| --- | --- |
| 1 | The group is not tested |
| 2 | Tested, with a warning |
| 3 or more | Tested |

Samples with under 10 cells in a group are left out of its test. A covariate that
goes along with the condition, such as one batch for each, cannot be told apart from
it, so the group is not tested.

## What to check

The **p-values** of genes that do not change are spread evenly, with a peak near 0
if some do change. These shapes raise a flag:

- **A rise toward 1**, or toward both ends: a sample unlike the others, or a source
  of variation that the design leaves out.
- **A hump in the middle**: samples that are not independent, or a missing batch.
- **Few genes**: the shape says little.

The histogram shows only genes with a mean count of 5 or more. Genes with hardly any
counts have p-values near 1 in any design. They are still tested and in the table.

A flag is a reason to look further, not a verdict, and the absence of one is not
proof. In simulated data with a hidden batch, these checks seldom noticed it.
**Show plots** helps more: look for samples that group by something other than the
condition, or one that lies far from the rest.

**Download CSV** saves every gene, with the design and samples at the top.

If the groups are clusters, remember that a condition can also change which cells
fall in a cluster.

## Parameters

{{ parameters: de }}

## How to read the result

{{ notes: de }}

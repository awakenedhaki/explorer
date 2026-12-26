# Sample metadata

This step gives every cell what you know about its sample, such as condition,
donor or batch, from a table with one row per sample:

```text
sample,condition,donor
s1,control,D1
s2,treated,D1
```

1. Turn on **Use sample table** and add the file. It is copied into the run.
2. Choose the table's column of **sample identifiers**.
3. Under **Match with cell column**, choose the column of your dataset that
   holds the same identifiers.
4. Choose **Run**.

If your dataset does not say which sample each cell came from, as when
demultiplexing was done elsewhere, also turn on **Use cell table**. It has one
row per cell, with the cell's identifier and its sample. The sample table is
then matched with the samples it assigns.

## Reading the report

- **Cells without a match** get a missing value.
- **Rows that match no cell** are listed. In a table of samples this often means
  a misspelt name; in a table of cells, that those cells were filtered out.
- Values such as `Doublet` or `Negative` that are not in the sample table stay,
  as samples without metadata.

If nothing matches, the step stops and shows identifiers from both sides, so
you can see how they differ. Two rows with the same identifier are an error.

## How values are read

- A column of numbers becomes a scale. If the numbers are names, such as donors
  1, 2 and 3, add the column to **Numbers that are names**. Numbers with leading
  zeros always are names.
- Empty, `NA`, `N/A` and `NaN` mean missing. `None` does not: it can be a
  treatment.
- Files must be UTF-8. In Excel, save as **CSV UTF-8**.

## Parameters

{{ parameters: sample_metadata }}

## How to read the result

{{ notes: sample_metadata }}

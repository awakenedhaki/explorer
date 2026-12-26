# Three limits

The workflow keeps to three rules that cannot be switched off. Each stops a common way of
getting a result that looks strong and is not.

## 1. Cluster markers have no p-values

Clustering puts cells with similar expression together. A test of whether expression
differs between those clusters then uses the same data twice. It answers "yes" even when
the data is pure noise that was cut in two, and with thousands of cells the p-values are
tiny.

[Cluster markers](markers.md) therefore gives effect sizes: how large the difference is,
and in how many cells. They rank genes for naming a cluster. They do not prove that the
cluster exists.

**What to do instead.** Look for the same markers in another dataset, or in samples that
were not used for clustering.

## 2. Conditions are compared by sample, not by cell

Cells of one sample share a donor, a dissociation and a library, so they are alike for
reasons that have nothing to do with the condition. A test that counts every cell as a
replicate takes those differences for effects and finds far too many genes.

[Differential expression](differential-expression.md) therefore adds up the counts of
each sample's cells within a group (pseudobulk) and compares the samples with PyDESeq2.
Its number of replicates is the number of samples. More cells per sample make each sum
more precise, but they are not more replicates.

**What to do instead.** Add samples. If a donor gave several, use the donor as the
covariate. If a patient has several cores on a microarray, the patient is the replicate.

## 3. A condition with one sample is not tested

With one sample, nothing shows how much samples of that condition differ from each other,
so a difference between conditions cannot be told from a difference between two people.
No method can recover that from the data.

| Samples in a condition, with enough cells | What happens |
| --- | --- |
| 1 | The group is not tested |
| 2 | Tested, with a warning |
| 3 or more | Tested |

This is decided for each cell group. Samples with too few cells in a group do not count
for it, so a rare cell type can go untested in a study with plenty of samples.

**What to do instead.** Describe the difference without a p-value: colour the cells by the
gene, or summarise a selection in each condition.

## Notes and warnings are advice

They never stop a step, and never say that a result is valid. No note only means that
none of the checks noticed anything.

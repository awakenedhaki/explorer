# Differential expression

## What it shows

For each group, the samples that were compared, the histogram of p-values, the genes with the lowest ones, and plots of fold change and of the variation between samples.

## How to read it

- Start with the samples. In the plot of samples, look for one that lies far from the others of its condition, and for groups that the design does not name.
- The histogram should be flat, with a peak near 0 if genes differ. A flat one without a peak means that few or no genes were found to differ.
- A rise toward 1 or a hump in the middle is a warning about the samples or the design. It is not solved by a stricter threshold.
- Read the fold change with the adjusted p-value. A large change in a gene with few counts is uncertain.

## What it cannot tell

A histogram that looks normal does not prove that the design is valid. If a batch and the condition go together, no test can tell them apart. A gene that is not significant may still differ, above all with few samples.

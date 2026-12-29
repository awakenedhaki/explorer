# Selections and summaries

## Selecting cells

Choose **Lasso** or **Box** and draw in either view. Choose **Move** to move
around again. The selected cells stay bright in both views, and a bar below them counts
how many are selected, how many of them the embedding shows, and how many are in
the current sample.

**Mode**, in the toolbar while a lasso or box is chosen, decides what happens to the cells you draw around:

| Mode | Key to hold | Result |
| --- | --- | --- |
| New | | Replaces the selection |
| Add | Shift | Adds them |
| Subtract | Alt | Removes them |
| Intersect | Shift+Alt | Keeps only cells in both |

A selection in the spatial view covers the current sample only. Cells of hidden
categories are never selected.

Give a selection a name and choose **Save as cell set** to keep it, up to 50 sets.
Choose a saved set in the **Cell sets** tab to select its cells again. **Clear**, or the
Esc key, ends the selection.

## Summaries

Open **Cell sets** in the left panel, and choose **Plots** or **Both** in the toolbar, for
summaries of your selection.

**Composition** compares the selection with all cells, by any categorical
column.

**Expression** shows up to 50 genes across the groups of a column, for all cells
or only the selected ones. In the dot plot, size is the fraction of cells with a
value above zero and colour is the mean. The violins show the distribution.

**Ranking** compares two groups of cells, A and B, gene by gene. A is the
current selection or a saved set. B is another set, or all other cells. The two
cannot share cells. Each gene gets:

- the mean in A and in B, and the difference;
- the fraction of cells above zero in A and in B, and the difference;
- the AUC, which is the chance that a random cell from A has a higher value than
  one from B, counting ties as half. A value of 0.5 means no difference.

The table shows the top 100 genes in each direction. The CSV has them all.

!!! warning "The ranking is exploratory"
    Cells from one sample are not independent replicates, so these numbers are
    not evidence of differential expression. Tessellum gives no p-values here on
    purpose.

    Take care with groups that were defined from the same expression values,
    such as clusters. Some genes will always differ between them, because that
    is how the groups were made.

    To compare conditions, use a method that treats samples as the replicates,
    such as a pseudobulk analysis.

Ranking reads every gene, so it can take a minute or more on a million cells. It
shows its progress and can be cancelled.

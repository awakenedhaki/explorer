# Cell labels

This step names the cells. Choose the column with the groups, then **Edit labels**.
If Cluster markers has been run for the same column, each group's top genes and the
dot plot are beside the labels. Groups may share a label. Leave a label empty when
you are not sure: those cells stay without one.

To name some cells apart from their group, save them as a selection and add it
under **Labels of selections**.

Nothing changes until you run the step. It writes the column `cell_label`, for the
cells that passed quality control, and the map is then coloured by it. **Show changes**
lists every label that was given, altered or removed when the step was run, with the time.

Labels belong to the groups of one column. If you run the clustering again, group 3
may hold other cells than before. The labels are then marked out of date, and when you run
the step again a warning names the groups whose cells changed. Check those labels.

## Parameters

{{ parameters: labels_manual }}

## How to read the result

{{ notes: labels_manual }}

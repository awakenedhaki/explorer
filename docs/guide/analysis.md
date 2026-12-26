# Analysis

The **Workflow** tab, beside the view controls, holds analysis steps. So far
there are four: sample metadata, quality control, normalisation and feature
selection. More follow in later versions.

## Runs

A run is one analysis of one dataset. Type a name under **New run** and choose
**Create**. Your data file is never changed: everything a run makes is kept in a
folder of its own, whose path is shown under the run's name. Start the app with
`--workspace` to keep runs somewhere else.

```bash
tessellum launch pbmc.tessellum.zarr --workspace ~/analyses
```

Each step keeps a record of its parameters, the versions of the packages used
and when it ran. Results appear in the lists of columns and embeddings like
those of your file. When an earlier step is run again, results that depended on
it are marked **(stale)** until you run their step again.

Choosing no run shows only what is in your file.

## Sample metadata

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

### Reading the report

- **Cells without a match** get a missing value.
- **Rows that match no cell** are listed. In a table of samples this often means
  a misspelt name; in a table of cells, that those cells were filtered out.
- Values such as `Doublet` or `Negative` that are not in the sample table stay,
  as samples without metadata.

If nothing matches, the step stops and shows identifiers from both sides, so
you can see how they differ. Two rows with the same identifier are an error.

### How values are read

- A column of numbers becomes a scale. If the numbers are names, such as donors
  1, 2 and 3, add the column to **Numbers that are names**. Numbers with leading
  zeros always are names.
- Empty, `NA`, `N/A` and `NaN` mean missing. `None` does not: it can be a
  treatment.
- Files must be UTF-8. In Excel, save as **CSV UTF-8**.

## Regions

This step finds the cells inside outlines on the tissue, such as the cores of a tissue
microarray or areas marked by a pathologist. Each cell gets a `region_id`.

### Import outlines

Under **Region files**, choose **Add**, then **Add a file**. The file is a GeoJSON
FeatureCollection. In QuPath, use **File > Export objects as GeoJSON** and tick
**Export as FeatureCollection**.

- **ID property** says what names each region. QuPath gives every annotation a long
  ID of its own and keeps the name you typed in `name`, so choose `name` for its files.
- **Coordinate system** says what the numbers in the file count. Use `global` if they
  are in the same units as the cell positions. If you drew on the tissue image that came
  with the dataset, choose the pixels of that image. For outlines drawn on another image,
  first say where it lies, as described below.
- **Sample** is needed if the dataset has several.

### Place another image

Regions are often drawn on another image of the tissue, such as an H&E slide made after
the experiment. Under **Other images**, give the full path of its TIFF or OME-TIFF and
choose **Add**. A copy is kept with the run. Then say where it lies, in one of two ways.

**Place by landmarks.** The image opens beside the spatial view.

1. Click a place you recognise in one view, then the same place in the other. Two pairs
   are needed; use six or more, spread out to the edges of the tissue.
2. Drag a landmark to adjust it, or use the arrow keys. **Delete** removes it.
3. Turn on **Show it under the cells** to check the result, then choose **Save**.

- **Off by** is how far each landmark is from where the fit puts it. **Without it** is how
  far it is from where the other landmarks put it, and is the more honest number.
- **Check pair** names a landmark that disagrees with the rest.
- Slides are sometimes scanned face down. If the landmarks fit much better as a mirror
  image, you are told so. This takes at least three pairs.
- **Also stretch and shear** follows the landmarks more closely, and their mistakes too.
  Use it only when the two images are truly out of proportion.
- No choice here corrects tissue that is torn or folded.

**Place by a matrix.** Choose a file with a 3 × 3 or 2 × 3 matrix, as CSV or JSON. For the
alignment file that Xenium Explorer saves, set **Pixel size** to 0.2125 if your cells are in
micrometres. Look at the image under the cells: if it is not there, choose **Invert**.

You can use a matrix without its image: choose **Add only its matrix**. The regions can then
be used, but you cannot check the placement by eye.

Then choose the pixels of the image as the **Coordinate system** of its region file. If you
place the image again later, the step is marked as out of date until you run it again.

### Draw regions

Choose a **Drawing tool**, then work in the spatial view:

- **Draw a region**: click for each corner, and double-click the last.
- **Cut a hole**: draw it inside a region, in the same way.
- **Move corners**: drag a corner, or drag an edge to add one. Click a corner to remove it.

Give each region an ID in the form. **Export GeoJSON** saves the drawn regions of the
sample shown. They are kept with the run once you run the step.

### Add what you know about each region

A **Region table** has a row per region, such as the map of a tissue microarray. Its
columns, such as patient or condition, are added to every cell.

In differential expression, choose `region_id` as the sample if each region is a
separate replicate. If a patient has several cores, the patient is the replicate:
choose that column instead.

### What to check

- **Cells in no region** have no `region_id`. If that is every cell, the coordinate
  system or the sample is probably wrong.
- **Cells in two regions** are marked `ambiguous` and belong to neither. This also
  happens when one outline lies inside another, such as a tumour inside a tissue
  outline. Import only the level you need.
- Compare the outlines with the cells in the spatial view.

## Quality control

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

### Bringing cells back

Run the step again with other thresholds. To keep particular cells whatever
their values, select them, save the selection, and choose it under **Always
keep**.

### What it adds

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

## Normalisation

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

### Reading the report

- **Size factors** should be spread in a similar way in every sample. A sample
  far from the others was sequenced deeper or less deeply.
- **Size factor and genes detected** should rise together. Cells off the main
  band may be damaged, or two cells in one.
- **Residual variance and expression**, for residuals: most genes should lie near
  the line at 1, varying only by chance. Those far above it differ between cells.

## Feature selection

Most genes say little about how cells differ. This step picks those that vary
most, 2,000 unless you change it, for later steps to work with.

- **seurat** compares each gene's variation with genes of similar expression.
- **pearson_residuals** takes the genes with the largest residual variance. It
  suits data normalised the same way.

With several samples or batches, choose their column under **Batch column**.
Genes are then ranked within each, and those selected in most come first, so
differences between batches do not drive the choice.

The plot shows the selected genes in blue, with the best ones named. A note
appears if more than 5% of them are mitochondrial or ribosomal: the selection may
then follow cell quality more than cell type.

## Principal components

This step sums up the selected genes in a few numbers per cell, 50 unless you
change it. Later steps compare cells by these.

**Scale genes** divides each gene by its standard deviation, so that highly
expressed genes do not dominate. It applies to log-normalised values only. Many
tutorials also limit scaled values to 10; this step does not.

- **Variance explained** shows how much each component adds. Where the bars level
  off, further components add little.
- **Genes with the largest loadings** shows which genes make up each of the first
  10 components.
- **Correlation with cell quality** compares the first 20 components with counts,
  genes detected, mitochondrial percentage and size factor. A note appears when
  one of the first 5 follows any of these closely (above 0.5): it may reflect
  sequencing depth or damaged cells as well as biology.

The first two components appear in the embedding view as `X_pca`. Cells that
failed quality control have no position there, so they are not drawn; the spatial
view still shows them.

## Neighbour graph

This step links each cell to the 15 cells most like it, comparing them by the
first 30 principal components. UMAP and clustering both start from this graph.

- **Components to use**: the plot of variance explained in the previous step shows
  where more add little.
- **Neighbours**: fewer show finer detail; more show broader structure.

## UMAP

UMAP places cells in two dimensions so that linked cells are close. There are two
UMAP steps, **A** and **B**, so that you can try two settings on the same graph.
Run both, then press **Compare A and B** to see them side by side in the same
colours. The results appear in the embedding view as `X_umap_a` and `X_umap_b`.

- **Minimum distance**: lower values draw tighter groups.
- **Spread**: how far apart cells are drawn overall.
- **Start from**: *spectral* is scanpy's default. For many cells it needs a lot of
  memory: about 5 GB for 500,000 cells and 9 GB for a million. *pca* starts from
  the first two principal components instead, needs about 2 GB for a million cells,
  and is faster. The step tells you if *spectral* does not fit.

Distances between groups in a UMAP are not meaningful, nor are the sizes of
groups. If a pattern shows in only one of the two settings, do not rely on it.

The same random seed gives the same picture on the same computer. It can differ
slightly on another computer, or with other versions of the packages, which each
record lists.

## Clustering

This step groups cells that are closely linked in the neighbour graph. It does so
at several resolutions at once; each gives a cell column, such as `leiden_r1`,
that you can colour by. Higher resolutions give more, smaller clusters.

**Leiden** gives the same clusters as scanpy's igraph version. **Louvain** is the
older method, and slower.

Choose the **Sample column** to see which samples each cluster comes from. It does
not change the clusters.

The report shows the number of clusters and the modularity at each resolution.
Pick one under **Look closer at**, then:

- **Least separated clusters** lists the pairs with the most links between them.
  A value near 1 means as many links as chance would give: consider whether the two
  are really different, or try a lower resolution.
- **Show details** opens the links between every pair of clusters, the neighbourhood
  purity, and the samples in each cluster. Purity near 1 means that a cell's
  surroundings are in its own cluster; lower values mean clusters that mix.

With 3 or more samples, a note names clusters with over 80% of cells from one
sample. This can be a technical artefact, such as a batch effect, or real biology.

None of these says which resolution is right. Compare them with what you know of
the tissue, and with the marker genes.

## Cluster markers

This step finds the genes that mark each cluster. Choose the column with the
groups, such as `leiden_r1`. Every group is compared with each other group, gene
by gene, with four effect sizes:

- **AUC**: the chance that a cell of the group has a higher value than a cell of
  the other. 0.5 means no difference and 1 a perfect marker.
- **Cohen's d**: the difference in mean, in standard deviations.
- **Difference in mean**, of log-normalised values.
- **Detection**: the log2 fold change in the fraction of cells with the gene.

**Sort by** sets how a gene's comparisons are summarised. The mean suits most
cases. The smallest finds genes that set the group apart from every other one,
even the closest. The best rank finds genes that set it apart from at least one.

Choose a gene in the table to colour the cells by it. **Download CSV** saves every
gene with every summary. **Show all groups** opens a dot plot and a heatmap of the
top 5 genes of each group.

There are no p-values. The clusters were found from the same data, so a test would
call genes significant even between clusters that mean nothing. To compare
conditions, do not use this step: cells of one sample are not independent.

The effect sizes are those of `scoreMarkers` in the R package scran. From groups
with over 5,000 cells, the AUC uses 5,000 drawn at random, and a note says so.

## Cell labels

This step names the cells. Choose the column with the groups, then **Edit labels**.
If Cluster markers has been run for the same column, each group's top genes and the
dot plot are beside the labels. Groups may share a label. Leave a label empty when
you are not sure: those cells stay without one.

To name some cells apart from their group, save them as a selection and add it
under **Labels of selections**.

Nothing changes until you run the step. It writes the column `cell_label`, for the
cells that passed quality control. **Show changes** lists every label that was given,
altered or removed when the step was run, with the time.

Labels belong to the groups of one column. If you run the clustering again, group 3
may hold other cells than before. The labels are then marked stale, and when you run
the step again a warning names the groups whose cells changed. Check those labels.

## Differential expression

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

### What to check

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

## Read and share a run

Each result has a note, **How to read this**, that says what it shows, what to look
for and what it cannot tell.

**Export run**, below the name of the run, has two choices:

- **HTML report**: one file with every result, its notes and warnings, and every
  parameter and seed. It opens in any browser, without the app or a network, and
  can be printed. Results that are out of date are marked. It holds the names
  of your samples and genes and their results, so share it with care.
- **Python script**: see below.

## Repeat a run

The script of a run, from **Export run**, holds every step that is up to date, with every parameter and
seed. It makes a new run, so the first one stays as it is.

```bash
python first.py              # makes first-rerun
python first.py second-try   # or another name
```

It first checks that the dataset, the tables and the region files are the same as
they were, and stops if one is not. It reads those files from the first run's
folder, so keep that folder. If other package versions are installed it says so,
because results can then differ slightly. On the same computer, with the same
versions, they are identical.

Where scanpy has the same step, a comment beside it gives the call.

## From Python

The same steps, with the same records:

```python
from tessellum.workflow import api

run = api.create_run("pbmc.tessellum.zarr", "first")
table = api.add_table(run, "samples.csv")
api.sample_metadata(
    run,
    samples=api.SampleTable(file=table, key="sample", dataset_key="sample"),
)
run.column("sample_metadata", "condition")

api.qc(run, api.QcParams(sample_column="sample", mads=3))
run.column("qc", "qc_pass")

api.normalise(run)
api.features(run, api.FeaturesParams(n_top_genes=2000, batch_key="sample"))
run.mask("features", "highly_variable", "var")

api.pca(run, api.PcaParams(n_comps=50))
run.embedding("pca", "X_pca")  # a row per cell; NaN for cells that failed
run.array("pca", "loadings")  # a row per gene in run.array("pca", "genes")

api.neighbours(run, api.NeighboursParams(n_pcs=30, n_neighbors=15), seed=0)
api.umap(run, api.UmapParams(min_dist=0.5), label="a", seed=0)
api.umap(run, api.UmapParams(min_dist=0.1), label="b", seed=0)

api.clustering(
    run,
    api.ClusteringParams(resolutions=(0.5, 1, 2), sample_column="sample"),
    seed=0,
)
run.column("clustering", "leiden_r1")

api.markers(run, api.MarkersParams(group_column="leiden_r1"), seed=0)
api.marker_table(run, "0").sort_values("auc_mean", ascending=False)

labels = {"0": "T cells", "1": "B cells", "2": "T cells"}
api.labels_manual(
    run,
    api.LabelsManualParams(groups=api.GroupLabels(column="leiden_r1", labels=labels)),
)
run.column("labels_manual", "cell_label")

api.add_regions(run, "cores.geojson")
api.add_table(run, "core_map.csv")
api.regions(
    run,
    api.RegionsParams(
        files=[api.RegionFile(file="cores.geojson", id_property="name")],
        table=api.RegionTable(file="core_map.csv", key="core_id"),
    ),
)

# Outlines drawn on another image: say where that image lies on the sample first.
he = api.matrix_file("he_imagealignment.csv", pixel_size=0.2125)
api.place_image(run, "he", sample="s1", origin=he)
# Then: api.RegionFile(file="tumour.geojson", coordinate_system="image:he")

api.de(
    run,
    api.DeParams(
        group_column="cell_label",
        sample_column="sample",
        condition_column="condition",
        reference="control",
        test="treated",
    ),
)
api.de_table(run, "T cells")
```

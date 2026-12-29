# The workflow

The **Workflow** tab, in the left panel, takes a dataset from raw counts to
differential expression, one step at a time:

| Group | Steps |
| --- | --- |
| Prepare | [Sample metadata](sample-metadata.md), [Regions](regions.md), [Quality control](quality-control.md), [Normalisation](normalisation.md), [Variable genes](feature-selection.md) |
| Structure | [Principal components](principal-components.md), Graph and clusters ([neighbour graph](neighbour-graph.md) and [clustering](clustering.md)), [UMAP](umap.md) |
| Interpret | Markers and labels ([cluster markers](markers.md) and [cell labels](labels.md)), [Compare conditions](differential-expression.md) |

Sample metadata and regions are optional. Each later step uses the ones before it, and
says which. Every parameter is shown, can be changed and is recorded.

## Run a step

Choose a step to open it. Its settings are on the right, in the **Step** tab, and its results
in the centre. Any step can be opened at any time. To run one, the steps it needs must be up to
date: if one is not, **Run** cannot be pressed, and a link opens the step to run first.

The list says how each step stands:

| State | What it means |
| --- | --- |
| not run | There are no results yet |
| settings changed | The results come from earlier settings. **Go back to those settings** undoes your changes |
| running | You can keep using the rest of the window. **Cancel** stops it, and changes nothing |
| done | The results are up to date |
| out of date | Something it uses was made again since. The old results stay until you run the step again |
| failed | The reason is under the button. Earlier results, if any, are kept |

The number of flags beside the state counts the notes and warnings in its results.

Some entries hold two steps, such as the graph and its clusters. Their button runs those whose
settings you changed and those that read them, in order, and says which. If the first fails, the
second does not start. Of the two UMAPs, only A runs at first; change a setting of B to have both.

### Checks

Once a step is done, **Checks** in the **Step** tab lists everything that was looked at in its
results. What was flagged comes first, with the number and what to do next. Choose one of the
others to see its number too.

Checks advise. They never stop you, and *Not flagged* does not show that a result is right: it
says only that these particular limits were not crossed. Look at the plots as well.

**Mark as reviewed** notes that you have considered the flags, and when. It changes no result,
and is kept with the analysis. **Take back** removes it, and so does running the step again,
because the results are then new. A step that reads results with flags you have not reviewed
says so in one line. You can go there with **Review**, or put the line away with **Dismiss**.

### Memory and seed

Under **Advanced** are the memory a step plans for and the random seed. Their values show
while it is closed.

On a laptop with an M1 Pro chip and 16 GB of memory, all steps with default settings took
6 minutes for 100,000 cells. For 1 million cells they took 34 minutes, with both UMAPs
started from *pca*.

The workflow leaves some things out on purpose. Read [Three limits](limits.md) before you
rely on markers or on differential expression. It does not look for doublets, remove
ambient RNA or correct batches: do that before, if your data needs it.

## Analyses

A dataset can have several analyses, each with its own settings and results. In the
**Project** tab, type a name under **New analysis** and choose **Create**. Your data file is
never changed: everything an analysis makes is kept in a folder of its own, whose path is
shown under its name. Start the app with `--workspace` to keep analyses somewhere else.

```bash
tessellum launch pbmc.tessellum.zarr --workspace ~/analyses
```

Each step keeps a record of its parameters, the versions of the packages used
and when it ran. Results appear in the lists of columns and embeddings like
those of your file. When an earlier step is run again, results that depended on
it are marked **(out of date)** until you run their step again.

Choosing no analysis shows only what is in your file.

The steps are in the **Analyse** menu too, which opens the one you choose.

## Read and share an analysis

Under its settings, each step has a note, **How to read this**, that says what it shows,
what to look for and what it cannot tell.

**Save report**, in the **File** menu, gives one HTML file with every result, its checks and
whether you reviewed them, and every parameter and seed. It opens in any browser, without the app or a
network, and can be printed. Results that are out of date are marked. It holds the names of
your samples and genes and their results, so share it with care.

## Repeat an analysis

**Save script**, in the **Script** menu, gives a Python script with every step that is up to
date, and every parameter and seed. It makes a new analysis, so the first one stays as it is.

```bash
python first.py              # makes first-rerun
python first.py second-try   # or another name
```

It first checks that the dataset, the tables and the region files are the same as
they were, and stops if one is not. It reads those files from the first one's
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
# Or repeat a placement from landmarks that the interface exported:
#   api.place_image(run, "he", "s1", api.read_landmarks("he-landmarks.json"))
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

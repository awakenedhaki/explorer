# Phase 1B: analysis workflow

## Context for every Phase 1B step

Phase 1B adds a guided workflow to the same package, from cell-level quality control to pseudobulk differential expression, plus sample and region metadata tools. Every step shows its own diagnostic, records its parameters, and writes to a separate analysis store. It ends with version 0.2.0.

### What the workflow needs from the data

- Raw integer counts in `X` or a named layer. Users prepare with `tessellum prepare --layer counts` when counts are not in `X`. P1B-04 checks a sample of values and refuses non-integer input.
- A sample column for anything done per sample (quality-control thresholds, pseudobulk). P1B-03 joins one when it is missing.
- The prepared store from Phase 1A. Raw `.h5ad` files must be prepared first.

### Memory model

Counts for 1 million cells and 20,000 genes hold about 2 billion non-zero values, roughly 16 GB in memory, so they are never loaded whole.

- Steps that touch every gene read the gene-major store in blocks and accumulate per-cell or per-gene statistics: quality metrics, size factors, gene means and variances, residual variances, marker statistics and pseudobulk sums.
- Only the selected genes (2,000 by default) are loaded as a cell-major sparse matrix, for PCA.
- Every step receives a memory budget (4 GB by default, a setting) and sizes its chunks from it.

### Runs and the analysis store

A run is one analysis of one dataset, stored at `<workspace>/<dataset name>/<run name>.analysis.zarr`. The workspace defaults to the user data directory and can be set with `--workspace`.

```text
<run>.analysis.zarr/
  run.json                   dataset path and checksum, created, app version
  steps/<step>/record.json   method, parameters, seed, versions, times, flags, inputs
  steps/<step>/obs/<column>  per-cell outputs (qc_pass, size_factor, leiden_r1.0, ...)
  steps/<step>/var/<column>  per-gene outputs (gene_pass, highly_variable, ...)
  steps/<step>/obsm/<name>   embeddings (X_pca, X_umap_a, ...)
  steps/<step>/uns/          graphs, loadings, diagnostic data, result tables
  tables/                    uploaded sample and region tables
  regions/                   GeoJSON regions and transforms
```

- Writes are atomic: a step writes to `steps/<step>.tmp-<uuid>` and renames it on success. A failed or cancelled step leaves nothing behind.
- Re-running a step marks every step downstream of it stale. Stale outputs stay visible, labelled, until rerun.
- `OverlayDataset(source, run)` implements the Phase 1A `Dataset` protocol by adding run outputs to the source's columns and embeddings, so the explorer views show analysis results with no changes.

### The step contract

```python
class StepContext:
    dataset: Dataset          # read-only source
    run: AnalysisRun          # earlier outputs to read; this step's outputs to write
    seed: int
    memory_budget_bytes: int
    def progress(self, fraction: float, message: str) -> None: ...
    def check_cancelled(self) -> None: ...   # raises Cancelled

@dataclass(frozen=True)
class Step:
    name: str                                # "qc", "normalise", ...
    params: type[pydantic.BaseModel]         # every field has a default and a description
    depends_on: tuple[str, ...]
    run: Callable[[StepContext, pydantic.BaseModel], None]
    diagnostics: Callable[[AnalysisRun], DiagnosticSet]
```

- One module per step in `workflow/steps/`, registered in `workflow/registry.py`.
- The interface builds each step's form from the JSON schema of its parameter model, so no parameter can be hidden. Field descriptions become help text.
- Diagnostics return data (tables and arrays) and `Flag` objects with `code`, `level` (`info` or `warning`) and `message`. The front end draws the data; flags are copied into `record.json`. Flags never block a step.
- `tessellum.workflow.api` exposes one function per step plus `open_run` and `create_run`, on the same code path as the interface.

### Jobs

- Each workflow step runs in its own worker process (`multiprocessing` with `spawn`). Cancel terminates the process at once, and the server stays responsive whatever the libraries do with the GIL. This replaces the P1-11 thread runner for workflow steps; tessellum summaries keep using threads.
- Workers exit if the server process disappears (parent check every 2 s).
- Progress travels over a queue. `GET /api/jobs/{id}` returns state, progress, message and the last 50 log lines.
- One workflow step runs at a time per run; the explorer views keep working meanwhile.

### Step dependencies

&#91;embedded content: workflow step dependencies · 13 steps\]

Pseudobulk DE takes passing cells from QC, groups from clusters or labels, and samples and conditions from the metadata steps; a region can act as the sample. UMAP is for viewing only, and no later step uses it.

### HTTP routes added in Phase 1B

| Route | Purpose |
| --- | --- |
| `GET /api/workflow/steps` | Step list with parameter JSON schemas and dependencies |
| `GET`, `POST /api/runs` | List and create runs |
| `GET /api/runs/{run}` | Status per step (not run, running, done, stale, failed) and its flags |
| `POST /api/runs/{run}/steps/{step}` | Start a step with parameters; returns a job ID |
| `GET /api/runs/{run}/steps/{step}/diagnostics` | Diagnostic data, with query options such as `resolution` |
| `GET /api/runs/{run}/steps/{step}/record` | The step's record |
| `POST /api/runs/{run}/tables` | Upload a sample or region table into the run |
| `GET /api/runs/{run}/script` | Exported script (P1B-14) |

### Front-end additions

```text
frontend/src/
  views/WorkflowPanel.tsx      step list with status, flags and stale markers
  components/ParamForm.tsx     form generated from a JSON schema, Carbon inputs
  components/JobProgress.tsx   progress, message, cancel
  diagnostics/<step>/          SVG chart components for each step
```

## Steps P1B-01 to P1B-05: foundations, quality control, normalisation

### P1B-01 Analysis store, jobs and workflow shell (high-risk)

Branch `p1b/01-analysis-store-jobs`. Depends on P1-15. Covers WF-F24, WF-F25, WF-F29.

**Goal.** The machinery every workflow step uses: runs, atomic outputs, records, worker processes, and the workflow panel.

**Build.**

- `workflow/run.py`: `AnalysisRun` with create and open, atomic step writes, stale propagation, and the record writer. A record holds method, parameters, seed, versions of `numpy`, `scipy`, `scanpy`, `anndata`, `python-igraph`, `pydeseq2` and the package (from `importlib.metadata`), start and end times, hashes of input step records, and flags.
- `workflow/overlay.py`: `OverlayDataset`.
- `workflow/jobs.py`: the process runner described in the context, with progress queue, terminate on cancel and the parent check.
- `workflow/registry.py`, plus a `noop` step with two parameters and a fake diagnostic, used only in tests.
- The routes from the context table, except the script route.
- Front end: `WorkflowPanel`, `ParamForm`, `JobProgress`, and a run picker (create, open). Run outputs appear in the existing column and embedding pickers through the overlay.
- `tessellum.workflow.api`.

**Tests.** Killing a worker mid-write leaves no step group. Stale marks propagate along a chain of `noop` steps. Cancel completes within 2 s. Record contents are complete. The overlay exposes outputs. Vitest: `ParamForm` renders every field type in a schema, including nested models, lists and enums. Playwright: run `noop`, watch progress, cancel, rerun, and see statuses update. The source checksum is unchanged.

**Done when.** A dummy step runs, cancels and records from both the interface and the Python API, and the source checksum is unchanged.

As built (P1B-01), in parts, because the whole is well over 600 lines:

1. The store: runs, the step contract, records, stale marks, `noop`.
2. The overlay, worker processes and `tessellum.workflow.api`.
3. The routes.
4. The interface.

Part 1:

- A step writes through `context.out`, so it can only reach its own temporary folder; `context.run` is for reading. There is no `check_cancelled`, because cancelling ends the worker process.
- Stale marks are not stored. Each record holds the hash of the records it was made from, and a step is stale when one no longer matches, or is itself stale. Nothing can be left half marked.
- One step at a time per run is enforced by a lock file, which the operating system releases if a process dies. It also holds between two copies of the app, and between the app and a notebook. This adds the dependency `filelock`.
- A step cannot start on a missing or stale input.
- A step interrupted while replacing its outputs gets its previous ones back when the run is next opened.
- `noop` is available only when `TESSELLUM_TEST_STEPS` is set.
- Records name `igraph`, not `python-igraph`: the package was renamed, and the old name is no longer installed with it.

Part 2:

- Progress and log lines travel through one pipe per job rather than a shared queue: ending a process while it writes can break a shared queue for every other job, but not a pipe of its own.
- A job is `cancelled` only once its process is gone and its folder removed, so the step can be started again at once.
- Library warnings and log messages from the worker appear in the job's last 50 lines. A process that dies by itself, as when memory runs out, is reported as `failed` with its exit code.
- Outputs are added to the overlay as each step finishes. An output that shares a name with a source column is shown as `name (step)`, so neither is hidden.
- `api.run_step(run, step, params)` runs any step in the current process; Ctrl+C cancels it. Each later step adds a function of its own on top.
- An unknown parameter is an error, not ignored, and a run records which SpatialData table it is for.

Part 3:

- The overlay is chosen per request with `?run=<name>`, on the routes that read columns or embeddings. The server keeps no "current run", so two browser tabs can look at two runs. Without it, every route answers as before.
- A step's state has both `status` and `outputs`, because earlier outputs stay in place while a step runs again or after a rerun fails.
- Errors: 404 for no such run or step, 409 for a name in use or a step already running, 422 for a parameter or an input that will not do, naming the parameter.
- An uploaded table is never replaced by a different one of the same name, because a record may refer to it.
- Query options for diagnostics are left to the first step that needs them (P1B-08), since the step contract has none.

Part 4:

- The panel is a Workflow tab beside the view controls. It shows only when the server offers steps, so nothing changes for users until P1B-03 adds the first.
- Columns and embeddings now say which step wrote them. The pickers use this to mark stale outputs, as in `leiden (stale)`; the name itself does not change, so a chosen colouring survives.
- When a step finishes, a view that shows one of its outputs loads it again and keeps its camera.
- A form opens with what the step last ran with in that run, otherwise with the defaults. Every step also has a seed.
- `ParamForm` covers numbers, text, switches, choices, optional values, nested models and lists. A type it cannot edit is shown with its value and a note, so no parameter is hidden. A choice between different models is not covered yet.
- The memory budget is one setting in the panel. It is not in the records, because it must not change results.
- Sessions hold the open run. The session format stays at version 1: older files still open, but 0.1.0 cannot open a session saved by a later version.
- Diagnostic charts are left to the steps; the panel shows flags. The stale label is tested in the browser with an altered response, since `noop` reads no other step.

### P1B-02 R reference outputs

Branch `p1b/02-r-reference-outputs`. Depends on P1-02. Covers WF-N2, WF-N3. Needs you to run R.

**Goal.** Reference values from `scran` and `bluster` that the Python diagnostics are tested against.

**Build.**

- `benchmarks/r_reference/export_inputs.py`: from the small fixture, with `scanpy` called directly at fixed parameters, write counts (Matrix Market), log-normalised values, cluster labels, PCA coordinates, and the neighbour graph as a weighted edge list. Later tests feed these same inputs to the package's functions, so each comparison tests only the diagnostic code.
- `benchmarks/r_reference/make_reference.R`: read the inputs; compute `scran::scoreMarkers` (default effect sizes and summaries, no blocking), `bluster::neighborPurity` on the PCA coordinates, `bluster::pairwiseModularity` on the exported graph (as ratio and as raw weights), and `igraph::modularity`. Write CSV files to `benchmarks/r_reference/out/` and `sessionInfo()` to `session_info.txt`. Every argument is written out explicitly, including those left at their defaults, so the Python side can match them.
- `renv.lock` pinning the R packages.
- `backend/tests/reference.py`: loaders and comparison helpers, with tolerances of 1e-6 relative for modularity and 1e-4 absolute for effect sizes and purity.

**Tests.** Loader tests on the committed outputs.

**Done when.** You have run the R script, checked the outputs look sensible, and committed them with the session information.

As built (P1B-02):

- Run with R 4.6.2, scran 1.42.0, bluster 1.24.1 and igraph 2.3.4. The packages and their cache live in `benchmarks/r_reference/renv`, not in the user's R library.
- Clusters are Leiden at resolution 2, giving 13 from the fixture's 8 planted groups. The planted groups are perfectly separated, so they would give a purity of 1 everywhere.
- Labels, coordinates and graph are committed in `inputs/`, because they can differ between platforms. The counts and log-normalised matrices are not: they follow from the fixture, and `reference.py` makes the latter with the same function.
- `scoreMarkers` runs with `full.stats = TRUE`, which only adds the pairwise effects. They are written for every tenth gene; the summaries cover every gene.
- Recomputed in Python from the documented definitions, Cohen's d, purity and modularity agree to about 9 digits and the AUC to 2e-6. Cohen's d is 0, not missing, when a gene has no spread in either cluster.
- scran marks its helper functions as deprecated in favour of `scrapper`. The pinned versions keep these references reproducible.

### P1B-03 Sample metadata

Branch `p1b/03-sample-metadata`. Depends on P1B-01. Covers WF-F15.

**Goal.** Attach sample identity and sample-level metadata to every cell, including for multiplexed experiments.

**Build.**

- Step `sample_metadata`, recorded like any other step, with two table types:
  - **Cell assignment table**, keyed by cell ID, with a sample column. Used when demultiplexing calls live outside the dataset.
  - **Sample table**, keyed by sample ID, adding columns such as condition, donor or batch to every cell through its sample.
- Parameters: uploaded file (CSV or TSV, copied into the run's `tables/`), key column in the table, key in the dataset (an `obs` column or cell IDs), an ignore-case option, and column types (strings become categorical).
- Keys are trimmed of surrounding whitespace before matching.
- Validation: duplicate keys in the table are an error that lists them. Cells with no match get a missing value and are counted. Table rows with no match are listed.
- Assignment values with no row in the sample table, such as `Doublet` or `Negative`, stay as their own categories, are listed in the diagnostic, and are excluded from pseudobulk by default (P1B-11).
- Diagnostic: a match report table and a bar chart of cells per sample.

**Tests.** Matching; duplicate keys; unmatched keys on both sides; ignore-case; whitespace; joined columns visible through the overlay.

**Done when.** Join tests pass, including duplicate and missing keys.

As built (P1B-03), in two parts, backend then interface:

- Either table can be used alone. With both, the sample table joins through the samples the cell table assigned, unless a cell column is chosen.
- Columns of numbers become numbers; everything else is categorical, in order of appearance. `name_columns` lists number columns that are names, such as donors 1, 2 and 3. Numbers with leading zeros, and whole numbers too long for `float32`, stay names without being asked.
- Empty, `NA`, `N/A` and `NaN` are missing. `None` is not, since it can be a treatment.
- A table where no key matches is an error that shows keys from both sides, not a run with every value missing.
- Of the cell table, only the sample column is added. It can have at most 1,000 samples.
- Tables must be UTF-8, with the same number of values on every line; an error names the line.
- Outputs can now have any name, as a table's columns do. A joined column named like one in the source is shown as `condition (sample_metadata)`.
- A step can say that it uses no random numbers, and the interface then does not ask for a seed.
- One million cells join in 2.2 s with a peak of 0.7 GiB on the reference machine.
- Parameters that name a table or a column say so in their schema (`widget`), and `ParamForm` offers a list to choose from. Later steps can use the same.

### P1B-04 Cell-level quality control

Branch `p1b/04-cell-qc`. Depends on P1B-03. Covers WF-F1.

**Goal.** Per-cell quality metrics, per-sample thresholds, and a clear record of which cells were excluded and why.

**Build.**

- Step `qc`, computing in one pass over the store: total counts, genes detected, percent mitochondrial (genes matching a regular expression, default `^(MT|mt)-`, or an uploaded gene list), and optionally percent ribosomal (default `^(RPS|RPL|Rps|Rpl)`).
- Integer check on a random sample of 100,000 non-zero values; non-integer input is refused with a message to choose the counts layer.
- Thresholds per sample, mode `mad` (default) or `fixed`:
  - `mad`: a cell fails when log10 total counts or log10 genes detected falls more than k median absolute deviations below the sample median, or percent mitochondrial lies more than k above it. k defaults to 3, and the deviation is scaled by 1.4826 as R's `mad()` does, matching `scater::isOutlier`.
  - `fixed`: explicit lower and upper bounds per metric.
- Gene filter: genes detected in fewer than `min_cells` passing cells (default 3) get `gene_pass = False`.
- Optional `force_keep`: a selection set whose cells pass regardless, recorded by name and size.
- Outputs: the metrics, one `qc_fail_<reason>` boolean per reason, `qc_pass`; per gene `n_cells` and `gene_pass`.
- Flag then exclude: after the step, users colour the explorer views by the flags before continuing. Downstream steps use only `qc_pass` cells. Restoring cells means rerunning with different thresholds or a `force_keep` set.
- Diagnostics: per-sample histograms of the three metrics on log scales with threshold lines; a 2D histogram of counts against genes detected (200 by 200 bins computed in the backend), each bin coloured by median percent mitochondrial; a table of cells removed per sample by reason and in total.
- Flag (warning): a sample losing more than 30% of its cells.

**Tests.** Metrics equal `scanpy.pp.calculate_qc_metrics` on the small fixture; thresholds equal an independent numpy calculation; per-sample thresholds differ where samples differ; `force_keep` works; the flag fires on a constructed bad sample and not otherwise.

**Done when.** Metrics equal scanpy, and excluded cells can be restored.

As built (P1B-04), in two parts, backend then interface:

- Every stored value is checked for whole numbers, not a sample of 100,000: each is read anyway.
- The matrix is read twice, once for cells and once for genes, since a gene's count of passing cells depends on the thresholds. It is read as stored, by gene or by cell, so an `.h5ad` file needs no preparation first. One million cells (2 billion values) take 73 s with a peak of 2.2 GiB on the reference machine.
- Thresholds are compared on the log scale, as `isOutlier` does, so that rounding never removes a cell that lies on one. Cells removed on the small fixture are the same as with `scuttle::isOutlier`, for each reason.
- A reason is written only when it has a limit: `low_counts`, `low_genes` and `high_mt` for `mad`; any of six for `fixed`. A cell at a fixed limit passes.
- A cell without counts fails `low_counts` with `mad`, and has no percentages. A sample where half the cells or more are empty is refused.
- Without a sample column, all cells are one sample, and a flag says so. Cells without a sample have thresholds of their own, and a flag says so.
- Cells in `force_keep` keep their `qc_fail_` reasons.
- Ribosomal percentage has no threshold.
- A step can read a column written by an earlier step, as with samples from `sample_metadata`. That step is then recorded as an input, so running it again makes this one stale. Only steps earlier in the workflow can be read.
- The report shows one sample's histograms at a time, starting with the sample that lost the largest share. The counts against genes plot covers all samples.

### P1B-05 Normalisation and feature selection (high-risk)

Branch `p1b/05-normalisation-features`. Depends on P1B-04. Covers WF-F2, WF-F3, WF-N5.

**Goal.** Library-size or Pearson-residual normalisation, and a visible gene selection, in bounded memory.

**Build.**

- Step `normalise`, method `log_library_size` (default): size factor equals the cell's total count divided by a target, where the target is the median total of passing cells or a fixed value. Values are `log1p(count / size_factor)`. Only size factors are stored; the transform is applied on read.
- Method `pearson_residuals`: analytic residuals with `theta` (default 100) and clipping (default square root of the number of cells), computed on the fly from counts, gene totals and cell totals, never stored in full.
- Library-size factors are always computed, because markers and cell identification use log-normalised values whichever method feeds PCA. The record says so.
- Step `features`, flavour `seurat` (dispersion of log-normalised values, binned by mean, as `scanpy.pp.highly_variable_genes(flavor="seurat")`) or `pearson_residuals` (residual variance per gene, as scanpy's experimental Pearson-residual selection). `n_top_genes` defaults to 2,000. Optional `batch_key` follows scanpy's per-batch behaviour.
- Both steps stream over gene blocks of passing cells and genes only.
- Diagnostics: size-factor histograms per sample on a log scale; size factor against genes detected as a 2D histogram; for residuals, residual variance against mean expression (log scales) with a reference line at 1; for features, the mean-dispersion or mean-residual-variance plot with selected genes highlighted, the top 20 labelled, and the number selected.
- Flag (info): more than 5% of selected genes are mitochondrial or ribosomal, which suggests technical variation is driving the selection.

**Tests.** Size factors and log-normalised values equal `scanpy.pp.normalize_total` followed by `log1p`; residuals equal `scanpy.experimental.pp.normalize_pearson_residuals` on the small fixture; the selected gene set equals scanpy's for both flavours, with and without `batch_key`. Memory: peak resident memory on the large fixture stays within the budget plus the dataset's baseline.

**Done when.** Results equal scanpy, and memory stays bounded on the large fixture.

As built (P1B-05), in two parts, backend then interface:

- Totals are over passing genes, as scanpy gives after filtering. The counts layer is the one quality control used.
- A zero count's residual depends only on its gene's and cell's totals, so cells with the same total are summed together and one pass over the stored counts corrects the sums. Residual variances are exact and residuals are never held.
- Feature selection has its own `theta` and `clip`, since it can rank by residuals whichever method feeds PCA.
- With batches and no `clip`, scanpy limits residuals by the size of the first batch, in alphabetical order, for every batch. This does the same, to give the same genes; set `clip` to choose otherwise.
- `seurat` can select a few more genes than asked when scores tie, as scanpy does. Cells without a batch are a batch of their own. A batch with one passing cell is refused.
- The feature plot shows the score genes are ranked by, normalised dispersion or residual variance, against mean expression.
- The best 20 genes are listed under the plot. On it, a name that would cover a better gene's is left out.
- Quality control also records which genes are mitochondrial and ribosomal, for the flag.
- A flag (warning) counts passing cells without counts. Another (info) says when fewer genes than asked could be selected.
- On one million cells (2 billion values), peak memory is 2.3 GiB for either step. Normalisation takes 62 s, or 151 s with residuals; feature selection takes 92 s, or 143 s with residuals and six batches.

## Steps P1B-06 to P1B-10: PCA, UMAP, clustering, markers, identification

### P1B-06 PCA

Branch `p1b/06-pca`. Depends on P1B-05. Covers WF-F4.

**Goal.** Principal components of the selected genes, with diagnostics that show how many to keep and whether technical factors drive them.

**Build.**

- Step `pca`. Input: selected genes of passing cells, loaded as a cell-major `float32` CSR matrix of log-normalised values, or residual chunks.
- Log-normalised path: optional `scale` (default true) divides each gene by its standard deviation without centring or clipping, which keeps the matrix sparse. PCA then centres implicitly through `scanpy.pp.pca` on the sparse matrix. This equals `sc.pp.scale(adata, zero_center=False)` followed by `sc.pp.pca`. The help text notes that common tutorials also clip scaled values at 10, which this path cannot do without densifying.
- Residual path: dense in-memory PCA when the residual matrix fits the memory budget; otherwise `sklearn.decomposition.IncrementalPCA` over cell chunks, recorded as approximate.
- `n_comps` defaults to 50; the seed is recorded.
- Outputs: `X_pca`, gene loadings, variance and variance ratio.
- Diagnostics: scree plot (variance ratio per component with a cumulative line); the top 10 positive and negative loading genes for components 1 to 10; a heatmap of Spearman correlations between components 1 to 20 and log total counts, genes detected, percent mitochondrial and size factor.
- Flag (info): any of the first 5 components correlates with a quality metric at an absolute value above 0.5.

**Tests.** On the small fixture's in-memory path, each component equals scanpy's up to sign (absolute correlation above 0.9999). The incremental path against the in-memory path on the same data: explained variance within 1% and principal angles under 1 degree for the first 10 components.

**Done when.** Components equal scanpy up to sign.

**As built (P1B-06).**

- Both kinds of value go through the covariance of the selected genes, summed over 1,024 cells at a time and solved exactly. This replaces `scanpy.pp.pca` and `IncrementalPCA`. On 1 million cells and 2,000 genes, scanpy's default solver had not finished after 15 minutes on one core and could not report progress or be cancelled; this step takes 115 s within 3.1 GiB, or 403 s within 3.8 GiB when Pearson residuals select genes with 1.2 billion stored counts. Nothing is approximate, so the incremental path and its test are not needed, and nothing is random, so the interface does not ask for a seed.
- The tests compare components, loadings, variance and variance ratio with `sc.pp.scale(zero_center=False)` and `sc.pp.pca`, and with `sc.experimental.pp.normalize_pearson_residuals` and `sc.pp.pca`.
- Standard deviations for scaling are over passing cells.
- When the selected genes do not fit 40% of the memory budget, cells are taken in groups and the source is read twice per group: slower, with the same result. The step refuses only when the covariance itself does not fit, above about 9,400 genes at 4 GB.
- Cells that failed quality control have no position (NaN) in `X_pca`. The embedding view leaves them out; the spatial view still shows them.
- Correlations are Spearman's, so counts and log counts give the same value. A metric that is equal in every cell shows a dash.

### P1B-07 Neighbour graph and UMAP

Branch `p1b/07-umap`. Depends on P1B-06. Covers WF-F5.

**Goal.** A neighbour graph for clustering, and UMAP embeddings that can be compared side by side.

**Build.**

- Step `neighbours`: `scanpy.pp.neighbors` on `X_pca` with `n_pcs` (default 30; the help text points to the scree plot), `n_neighbors` 15, Euclidean metric, and the run seed. Stores connectivities and distances.
- Step `umap`: `scanpy.tl.umap` with `min_dist` 0.5, `spread` 1.0 and the run seed. A `label` parameter (`a`, `b`, ...) lets the step run more than once with different settings; each result is `X_umap_<label>` with its own record.
- Diagnostics: two UMAP results side by side, coloured by the same chosen column, reusing the embedding view in compact mode.
- Flag (info), shown once per run: distances between clusters in a UMAP are not meaningful.
- New embeddings appear in the explorer through the overlay.

**Tests.** The graph equals a direct scanpy call with the same arguments. The same seed reproduces an identical embedding twice on one machine; if numba threading prevents exact equality, the test uses a stated tolerance and the record notes it. Embeddings appear in `/api/dataset`.

**Done when.** The same seed reproduces the embedding, and it appears in the embedding view.

**As built (P1B-07).**

- Instead of one `umap` step with a `label`, there are two steps, `umap_a` and `umap_b`. Each has its own settings, record and stale state, which the run store already gives every step; the outputs are `X_umap_a` and `X_umap_b`.
- `start` is added: `spectral` (scanpy's default) or `pca`. The spectral start keeps √n vectors of n numbers, so it is refused above 50,000 cells when it does not fit the memory budget, and the message suggests `pca`.
- Measured on the reference machine with default settings: the graph takes 42 s for 500,000 cells and 70 s for 1 million, within 3.0 GiB. UMAP takes 418 s and 5.1 GiB for 500,000 cells from `spectral`; from `pca`, 283 s and 1.3 GiB, and 592 s and 2.2 GiB for 1 million.
- Graph and embedding equal direct scanpy calls, and the same seed gives identical positions on one machine, so no tolerance is needed. scanpy searches neighbours approximately above 8,192 cells.
- The comparison is a window opened from either UMAP's report. It draws every cell, whatever the limit on points in the main views.
- Records also list the versions of `numba`, `pynndescent` and `umap-learn`.
- `metric` is added to `neighbours` (owner, 2026-12-27): `euclidean` (default), `cosine`, `correlation` or `manhattan`. It is there and not in the UMAP steps because UMAP only draws the graph, and clustering uses the same one. Neighbourhood purity measures by the same distance.

### P1B-08 Clustering (high-risk)

Branch `p1b/08-clustering`. Depends on P1B-07 and P1B-02. Covers WF-F6, WF-N8.

**Goal.** Leiden or Louvain clusters at several resolutions, with diagnostics that show how well separated they are.

**Build.**

- Step `clustering` on the undirected, weighted graph from `neighbours`.
- Leiden through `igraph.Graph.community_leiden` with the modularity objective, matching scanpy's `tl.leiden(flavor="igraph")` defaults. Louvain through `igraph.Graph.community_multilevel` with a resolution. The seed is set through `igraph.set_random_number_generator(random.Random(seed))`.
- `resolutions` defaults to `[0.25, 0.5, 1.0, 1.5, 2.0]`; each result is `leiden_r<value>` or `louvain_r<value>`. The user then marks one as active for later steps.
- Diagnostics:
  - Modularity and number of clusters per resolution.
  - Cluster sizes per resolution.
  - For a chosen resolution: pairwise modularity as a heatmap of observed over expected edge weight between clusters (log2 scale), as `bluster::pairwiseModularity(as.ratio = TRUE)`; the five highest off-diagonal pairs are listed as the least separated.
  - For a chosen resolution: per-cell neighbourhood purity shown per cluster as violins, as `bluster::neighborPurity` with the same k and weighting as the R reference script. Exact neighbours on PCA coordinates up to 200,000 cells; approximate (`pynndescent`) above that, recorded.
  - Composition by sample for each cluster.
- Flag (info): with 3 or more samples, a cluster where over 80% of cells come from one sample. The message says this can be an artefact or real biology.
- Diagnostics for a chosen resolution are computed on request and cached.

**Tests.** Leiden labels equal `scanpy.tl.leiden(flavor="igraph", n_iterations=2, directed=False)` with the same graph, seed and resolution. Modularity equals `igraph` `modularity()`. Pairwise modularity and purity equal the P1B-02 references, computed from its exported graph and PCA inputs. The sample flag fires on a constructed case.

**Done when.** Labels match scanpy, and the diagnostics agree with the `bluster` references.

**As built (P1B-08).**

- The seed goes to igraph through a NumPy generator, as in scanpy. With `random.Random(seed)` the labels would differ from scanpy's for the same seed.
- For Leiden, igraph is given each link in both directions, as scanpy does, because the labels depend on it. Louvain gets each link once.
- Modularity is at resolution 1 for every clustering, so that they can be compared.
- `bluster::neighborPurity` counts every cell within the median distance to the 50th neighbour, not 50 neighbours, and `pynndescent` cannot search by distance. Above 200,000 cells, purity is therefore computed for a random 50,000 cells, against all cells and with exact neighbours, instead of approximately for every cell. The report says so.
- The diagnostics for every resolution are computed with the step and kept with its results, so they need no request or cache. Links between clusters are left out above 100 clusters.
- No clustering is marked as active. Later steps take the cell column to use as a parameter, so that the choice is recorded where it matters.
- `n_iterations`, `sample_column` and `purity_neighbors` are parameters.
- `igraph` and `scikit-learn`, which finds the neighbours, become run-time dependencies.
- Measured on the reference machine with 1 million cells, five resolutions and samples: Leiden 180 s and 3.3 GiB; Louvain 341 s and 2.4 GiB.

### P1B-09 Cluster markers (high-risk)

Branch `p1b/09-cluster-markers`. Depends on P1B-08. Covers WF-F7.

**Goal.** Marker genes ranked by effect sizes, modelled on `scran::scoreMarkers`, with no p-values.

**Build.**

- Step `markers`. Input: library-size log-normalised values of passing cells and genes; grouping by the active clustering or any categorical column (such as labels from P1B-10).
- For every ordered pair of groups and every gene: Cohen's d, AUC, difference in mean, and log fold change in the proportion detected, each defined as in the `scoreMarkers` documentation. The P1B-02 reference test is the arbiter of each definition.
- Per group and gene, summaries over its comparisons with every other group: mean, median, minimum, maximum and minimum rank, as `scran` reports them.
- Sufficient statistics (count, sum, sum of squares, number detected) from one pass over the gene-major store.
- AUC from per-group sorted non-zero values, with zeros handled analytically, in a `numba` kernel. Groups larger than `auc_max_cells` (default 5,000) are subsampled with the run seed for AUC only; the record says so.
- No p-values anywhere. The result schema has no p-value field.
- Diagnostics: per group, a table of top genes sorted by a chosen summary (default mean AUC), downloadable as CSV; a dot plot of the top 5 genes per group across all groups; a heatmap of mean expression of those genes.

**Tests.** Every effect size and summary equals the `scran` reference within tolerance. The AUC kernel equals `scipy.stats.mannwhitneyu` on random data with ties and zeros. Subsampling is deterministic and recorded. A schema test confirms no p-value field exists.

**Done when.** Effect sizes agree with the `scran` references, and no p-values appear.

**As built (P1B-09).**

- The groups are a parameter, `group_column`, with no default. The step reads the column, so running clustering again makes the markers stale.
- `scoreMarkers` has no difference in mean. It is tested against a plain calculation instead.
- Minimum ranks: genes that a single cell expresses have the same Cohen's d, whatever their value, and `scran` orders them by rounding error. Here they share a rank, so that the result does not depend on how the matrix is read. Ranks of 20 or better equal `scran`'s exactly; the others do within such ties.
- `min_cells` (default 2, the fewest with a variance) leaves small groups out of every comparison; a flag names them.
- One pass reads genes whole, so statistics and AUC come from the same read. A matrix stored by cell needs several passes; preparing the dataset avoids them.
- Two routes, `markers` and `markers.csv`, give one group's table. The dot plot and heatmap show the top 5 genes by mean AUC; the heatmap is scaled by gene, since the dot plot shows the means themselves.
- The number of groups is limited by memory: 100 fit in the default budget.
- `numba`, installed with scanpy, becomes a declared dependency. It compiles the AUC kernel on first use.
- Measured on the reference machine with 1 million cells and 20,000 genes: 110 s for 8 groups, 196 s for 40 and 443 s for 100, at most 2.2 GiB.

### P1B-10 Cell identification

Branch `p1b/10-cell-identification`. Depends on P1B-09. Covers WF-F8, WF-F9, WF-N7.

**Goal.** Cell labels assigned by the user from markers, with an optional reference-based prediction to compare against.

**Build.**

- Step `labels_manual`: a table mapping each group of a chosen column to a label, edited in the interface; a selection set can override the mapping for its cells. Every change is stored with a timestamp. Output column `cell_label`.
- Step `labels_celltypist`, available with the optional extra `celltypist`:
  - The model list is fetched only when the user clicks "Download models" and confirms a dialog saying what will be downloaded and from where. Models are cached in the user cache directory.
  - Prediction runs on chunks of 50,000 cells, with input normalised to 10,000 counts per cell and log-transformed, as CellTypist expects.
  - Outputs: predicted label and confidence per cell. Optional majority voting within a chosen clustering column, computed by the package after prediction.
- Diagnostics: the marker dot plot beside the label table; confidence distribution per predicted label; a heatmap of clusters against predicted labels, normalised by row.
- Flag (info): a cluster where no predicted label reaches 50% of its cells.

**Tests.** Manual mapping and overrides; change history. Predictions equal a direct `celltypist.annotate` call on the small fixture, using a small model trained on the fixture inside the test. With `pytest-socket`, no test makes a network call except the download test, which is mocked.

**Done when.** Predictions equal direct CellTypist calls, and no network use happens without consent.

**As built (P1B-10), manual labels.** `labels_celltypist` is not built: the brief still has to say whether it is wanted.

- The column and its labels are one parameter, because group 3 of one clustering is not group 3 of another. Choosing another column starts without labels.
- The step reads only passing cells. Cells without a label are missing in `cell_label`, and a flag counts them.
- A change is recorded when the step is run, not at each keystroke. The history is copied from the step's previous outputs, so it lasts as long as the run.
- The step keeps a hash of the cells behind each label. When a clustering is run again and a label stays on a group with other cells, that is recorded as a change, and the flag `groups_changed` (warning) names the group.
- The marker step also lists the top genes by group, for the label table.

## Steps P1B-11 to P1B-15: differential expression, regions, registration, export, release

### P1B-11 Pseudobulk differential expression (high-risk)

Branch `p1b/11-pseudobulk-de`. Depends on P1B-10. Covers WF-F10 to WF-F14.

**Goal.** Tests between conditions with samples as replicates, and diagnostics that raise a flag when results look suspect.

**Build.**

- Step `de`. Parameters: group column (cluster or label) and the groups to test (default all); sample column; condition column with reference and test levels; one optional covariate column; minimum cells per pseudobulk sample (default 10); whether to exclude assignment categories without sample metadata (default yes, from P1B-03); PyDESeq2 options (independent filtering on, outlier handling at defaults, log fold change shrinkage off).
- Aggregation: for each group, sum raw counts of passing cells per sample in one pass over the gene-major store, giving a samples-by-genes integer matrix per group.
- Replicate rules, applied per group after the minimum-cell filter: a condition with one sample stops that group with a message; two samples per condition run with a warning flag; three or more run without one.
- A covariate that is confounded with condition (the design is not full rank) stops the group with a message naming the columns.
- Fit with PyDESeq2, design `~ condition` or `~ covariate + condition`, Wald test of test level against reference. Results per gene: base mean, log2 fold change, its standard error, statistic, p-value and Benjamini–Hochberg adjusted p-value.
- P-value histogram: 20 bins over the nominal p-values of tested genes. Automatic checks, each a warning flag with thresholds as step parameters:
  - **Rise toward 1:** the last bin is more than 1.5 times the median of the bins from 0.2 to 0.8.
  - **U shape:** a rise toward 1 together with an elevated first bin.
  - **Hump:** the highest bin between 0.2 and 0.8 is more than 1.5 times the mean of the last 4 bins.
  - **Few genes:** fewer than 500 genes tested.
- Every flag message says what the shape can indicate and ends: "Investigate before relying on these results. A normal-looking histogram does not prove the design is valid."
- Other diagnostics: cells per pseudobulk sample with the minimum-cell line, flagging samples below it; sample-level PCA of log2 counts per million plus 1 (top 500 variable genes), coloured by condition and covariate; PyDESeq2's gene-wise, fitted and final dispersions against mean; an MA plot.
- Results per group as a table, downloadable as CSV, with the design formula and the sample list in a header comment.
- The P1-02 fixture has 6 samples across 2 conditions with planted differences in some genes of one cluster, listed in `uns["fixture"]`.

**Tests.** Aggregation equals a pandas group-by sum on a dense copy of the small fixture. Results equal a direct PyDESeq2 run on the same aggregated matrix. Replicate rules with 1, 2 and 3 samples. A confounded design is refused. Histogram checks on synthetic p-values: a good case (90% uniform, 10% from Beta(0.5, 10)) raises no flag; a rise toward 1 (20% of values in the last bin) and a hump (a Beta(3, 3) mixture) are flagged. Flag text contains the caveat sentence.

**Done when.** Results equal direct PyDESeq2, and flags fire on the bad cases only.

**As built (P1B-11).**

- The histogram, and so its checks, has only genes with a mean count of 5 or more (`checks.min_mean`; 0 for every gene, as first specified). With every gene, "rise toward 1" fired on 7 of 8 groups of the fixture, whose design is sound, because genes with hardly any counts have p-values near 1. Every gene is still tested and reported.
- "Few genes" counts the genes in the histogram.
- On simulated data with a hidden batch, the checks raised a flag in 1 of 8 runs with every gene and in none with the default. The guide says so, and points to the sample PCA.
- `covariate_type` says whether a covariate is categories (default) or a number. A batch written as 1, 2, 3 would otherwise be fitted as a slope.
- Also refused: a sample with cells of two conditions, a covariate that varies within a sample or is the same in all, and a design with as many effects as samples.
- One flag per kind of finding names its groups. A group that is not tested does not stop the others.
- Options also cover `alpha`, outlier handling and shrinkage; the defaults are PyDESeq2's.
- PyDESeq2 fits genes in up to 8 processes. They are ended with the step. A worker now leads its own process group, so that cancelling ends them too; on Windows they end after some idle minutes. The desktop app (Phase 3) must check that these processes start in a frozen build.
- Measured on the reference machine with 1 million cells, 20,000 genes, 6 samples and 8 groups: 100 s, of which 51 s to add up counts and about 6 s for each group; 3.4 GiB with the helper processes.

### P1B-12 Regions from GeoJSON

Branch `p1b/12-regions-geojson`. Depends on P1B-01 and P1-09; can run in parallel with P1B-04 to P1B-11. Covers WF-F16 to WF-F19, and the stored-transform part of WF-F20.

**Goal.** Assign cells or spots to named regions, such as tissue microarray cores, and attach region metadata.

**Build.**

- Step `regions`: import a GeoJSON FeatureCollection of Polygon and MultiPolygon features, with holes. QuPath annotation exports are the typical source.
- Region ID from a chosen property (default `id`, then the feature's own `id`, then `name`). Missing or duplicate IDs are an error that lists them.
- Coordinate system parameter: `global` (the sample's coordinates) or `image:<name>`, which needs a transform from P1B-13. Transforms already stored in a SpatialData object are applied automatically.
- Assignment per sample with a `shapely.STRtree` of the polygons and `shapely.intersects_xy` on candidate cells. Output column `region_id`. A cell inside two regions gets the value `ambiguous`, and the overlaps are listed. Cells outside every region get a missing value.
- Region metadata: a table keyed by region ID, joined with the same validation as P1B-03 (for example a tissue microarray map giving patient, tissue type and condition per core).
- `region_id`, or a joined column such as patient, can be chosen as the sample column in P1B-11.
- Drawing: `EditableGeoJsonLayer` from `@deck.gl-community/editable-layers` in the spatial view, to draw, edit and delete polygons with an ID field. Drawn regions are saved in the run and export as GeoJSON in global coordinates.
- Diagnostics: regions drawn over the spatial view, coloured by assignment; a table of cells per region with unassigned and ambiguous counts.
- Flag (warning): a region containing no cells.

**Tests.** Assignment against a brute-force check; holes; multipolygons; ambiguity; ID errors. A generated tissue microarray fixture (a grid of circular cores with cells, plus its GeoJSON) assigns every cell to the right core. Playwright: draw a region, export it, and import it back unchanged.

**Done when.** The tissue microarray fixture assigns every cell to the correct core.

**As built (P1B-12).**

- The step comes after sample metadata and before quality control, so that a region can be the sample of every later step.
- One way of naming holds for a whole file: the first of the property `id`, the feature's own `id` and the property `name` that any region has. A region without it is an error, rather than being named another way.
- IDs are unique among all files and drawn regions of the step. `prefix` tells files with the same IDs apart, such as two slides that both have a core A1. At most 999 regions, the most a column can colour.
- `image:<name>` works now for the tissue image that the sample came with, whose transform is known. P1B-13 adds other images.
- A cell on an outline is inside. A cell on the shared edge of two regions is therefore ambiguous.
- Outlines that cross themselves are repaired and flagged. Features that are not polygons are left out and flagged. Regions without a table row, and rows without a region, are flagged too.
- Cells marked `ambiguous` are left out of differential expression when `region_id` is the sample.
- Drawn regions are a parameter of the step, so its record holds them exactly. Changes that have not been run are lost when the page closes.
- Only drawn regions can be edited. Imported ones cannot.
- `@deck.gl-community/editable-layers` adds 134 packages to the lockfile, mostly Turf. It loads when a drawing tool is first chosen: 0.7 MB, 0.2 MB compressed.
- Measured on the reference machine with 1 million cells and 864 regions of 500 corners: 4.4 s, 0.6 GiB.

### P1B-13 Transforms and registration (high-risk)

Branch `p1b/13-transforms-registration`. Depends on P1B-12 and P1-12. Covers WF-F20 to WF-F23.

**Goal.** Bring regions drawn on a different image, such as an H&E taken after an imaging run, into the dataset's coordinates.

**Build.**

- `transforms.py`: 2D affine transforms as 3×3 matrices, with compose, invert, and apply to points and to GeoJSON geometries. Transforms are saved in the run under `regions/transforms/<name>.json` with source and target coordinate system names.
- Import: a 3×3 or 2×3 matrix as JSON or CSV, including the image alignment CSV exported by Xenium Explorer, with an option for pixel size in micrometres. Because tools differ in matrix direction, the overlay check below is the confirmation, and an Invert button is provided.
- External image: read TIFF or OME-TIFF with `tifffile`, build a pyramid as in P1-12 into the workspace, and show it under the spatial view through its transform.
- Landmark tool: two linked panes (external image and spatial view). Click to add point pairs, drag to adjust, delete. Fit a similarity transform (rotation, uniform scale, translation; needs 2 or more pairs) or an affine transform (least squares; needs 3 or more pairs).
- Live residual per landmark and root-mean-square error, plus leave-one-out error per landmark to expose a misplaced point.
- Overlay check: the aligned image under the cells with an opacity slider.
- Applying a transform lets P1B-12 use regions in the `image:<name>` coordinate system.

**Tests.** Compose and invert properties with `hypothesis`. Import formats, including a synthetic Xenium Explorer alignment file. A known transform applied to 10 landmarks with Gaussian noise of 0.3 pixels is recovered so that every point in the image maps within 1 pixel. Playwright: add three landmark pairs and see residuals.

**Done when.** A known transform is recovered within 1 pixel.

**As built (P1B-13).**

- A transform leads from an image's pixels to the sample's coordinates. Its file also holds how it was made: the landmarks, or the imported matrix with its pixel size and direction. The matrix can so be worked out again, and inverted without the file.
- A transform can be replaced, since landmarks get adjusted. The regions step records the transform it used and becomes stale when that changes, as does everything after it.
- The similarity fit has a Mirrored option. A slide can be scanned face down: the alignment 10x publishes for the H&E of its breast cancer sample is a mirror image. The option is suggested when it at least halves the error; two pairs fit either way and cannot tell.
- Xenium Explorer's matrix leads from the pixels of the added image to those of the morphology image (0.2125 µm). This follows from the scale of two published files and from how spatialdata-io uses them; 10x's pages do not say it. The pixel size option turns the result into micrometres.
- Errors are in the units of the sample. With the fewest pairs a fit can have, the residuals are zero whatever the pairs, so none are shown, and regions placed that way are flagged.
- The largest leave-one-out error need not be the misplaced pair, because that pair also draws the fits the others are judged by. The pair to check is instead the one without which the others agree at least three times better, and it is named only when two pairs more than the fit needs remain. In 1,000 simulated sets each of 5, 6 and 8 pairs, a pair misplaced by 60 times the placing error was always found, and with none misplaced a pair was named wrongly in 4%, 0.6% and none.
- An image is copied from a path on the computer that runs the app, not uploaded: slides are often over 1 GB. The first plane of the first series is taken. Three or four channels are a colour image; of any other number the first is shown in grey.
- The copy is kept with the run, under `images/<name>`, as 8-bit tiles. A slide of 20,511 × 27,587 pixels takes 31 s and 0.4 GB on disk; 0.7 GiB of memory when stored as JPEG tiles, and 2.1 GiB when stored uncompressed in one strip.
- The image being placed takes the place of the embedding view. The image under the cells is chosen in the Regions step or the View tab; a saved session does not keep that choice.
- An added image cannot be removed or replaced from the app; add it under another name.
- `tifffile` was installed already and is now declared. `imagecodecs` (37 MB) is new: without it compressed slides cannot be read.

### P1B-14 Script export and report

Branch `p1b/14-script-report`. Depends on P1B-11 and P1B-13. Covers WF-F26 to WF-F28.

**Goal.** Every run can be rerun outside the app and reviewed as one document.

**Build.**

- `workflow/script.py` generates a Python script from a run's records: a header with app and library versions, dataset path and checksum; then one `api.<step>(run, ...)` call per completed, non-stale step in dependency order, with every parameter and the seed written out. The script creates a new run, so it never overwrites the original.
- Where a step maps to a scanpy call, the equivalent call is written as a comment beside it.
- Uploaded tables and regions are referenced by path, with their checksums checked at the start of the script.
- HTML report: the front end renders every diagnostic of a run, with records and flags, into one self-contained HTML file with inline SVG, downloaded from the run menu.
- Reading notes: `docs/diagnostics/<step>.md`, a short guide per diagnostic, shown in each diagnostic's help panel and included in the report.

**Tests.** S10: run the whole workflow on the small fixture through the API, export the script, run it in a subprocess, and compare every output with the original run (exact, except UMAP within the tolerance set in P1B-07). The report contains every step's diagnostics and flags.

**Done when.** S10 passes.

**As built (P1B-14).** Two branches: `p1b/14-script-report` has the script, and `p1b/14b-script-report-panel` the report, the reading notes and the menu.

- S10 is exact for every array and every diagnostic, UMAP included, on one machine. Only the times in the history of label changes differ.
- The record now holds the memory a step planned for. It sets the size of the chunks, so it can change the last digits of a sum, and a step may refuse to run with less. The script gives it where it is not the default, through `api.run_step`.
- `api.create_run` takes the checksum of the original dataset and refuses another one. `api.check_files` checks the tables and region files. Other package versions are named, and do not stop the script.
- The script reads tables and region files from the original run's folder, so it needs that folder. Transforms are written out in full; images are not needed.
- Steps that are out of date are left out, and named at the top of the script.
- The scanpy comments are run by the tests, up to the principal components, and give the same selected genes and explained variance.
- The report is drawn by the same components as the panel. In a report they show every choice at once (each sample, component, group and resolution) and draw canvas plots as SVG. The file has no script, and a policy in it stops it from loading anything.
- The report also has a density plot of each UMAP, because the comparison window needs WebGL. Tables of markers and differential expression hold the first 20 genes of each group.
- Steps that are out of date are in the report, and marked. Both UMAP steps share `umap.md`.
- The reading notes use only headings, lists and paragraphs, so no Markdown library is needed.

### P1B-15 Workflow release 0.2.0

Branch `p1b/15-workflow-release`. Depends on P1B-14. Covers WF-N1 and WF-N6.

**Goal.** Version 0.2.0, with the workflow measured, documented and checked against your own analysis.

**Build.**

- Benchmarks: the whole workflow on a 100,000-cell fixture (S11, 10 minutes or less), and on the large fixture with time and peak memory reported (WF-N6, within 16 GB).
- User guide: a workflow chapter with one page per step covering parameters, defaults and how to read each diagnostic, and a page explaining the three limits: effect-size-only markers, pseudobulk-only differential expression, and the replicate rules.
- Release through the existing workflow as 0.2.0.
- Your validation: one real single-cell dataset and one real tissue microarray, compared with your own R analysis, written up in `docs/validation/`.

**Done when.** S11 is met or a deviation is agreed, and the Phase 1B acceptance in the requirements is met.

**As built (P1B-15).**

- `benchmarks/run.py --workflow` runs twelve steps, each in a process of its own as in the interface, and adds time and peak memory to the report. S11 is met: 6.1 minutes at 100,000 cells. WF-N6 is met: 4.5 GiB at 1 million cells, in 34 minutes, with UMAP started from the principal components.
- The guide's parameter tables are made from the code, and the reading notes from `docs/diagnostics/`, by `docs/hooks.py` when the guide is built. The docs workflow installs the package for this.
- `docs/validation/` has a table of requirements and their tests, the timings, and a form for the owner's two comparisons.
- Still open: the owner's validation on real data, then the version number and the tag.

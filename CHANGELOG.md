# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- The map shows what a step that you started has made: the layout of a UMAP, the clusters at
  the resolution that their report has open, or the cell labels. A choice of embedding or of
  colours made while it runs stays.
- The window has a new layout: menus, a toolbar, a left panel for the project, the workflow and
  cell sets, the views or plots in the centre, view settings on the right, and a status bar.
  Panels resize by dragging or by keyboard, and the layout is saved with the session. Themes
  can be chosen, and Cmd or Ctrl with E saves the script.
- Steps of the workflow in three groups, each with its state and number of flags. Any step can
  be opened at any time. Its settings are on the right and its results in the centre, and its
  button says which step to run first if one is missing. Changed settings can be taken back,
  and results that are out of date say what was made again. The graph and its clusters, the two
  UMAPs, and markers and labels are run together, where their settings changed.
- Every check of a step is listed, whether or not it was flagged, with its number. Flags can be
  marked as reviewed, which is kept with the analysis, shown in the report, and cleared when
  the step is run again. A step that reads results with unreviewed flags says so.
- A choice of distance for the neighbour graph, and so for UMAP and clustering:
  Euclidean, cosine, correlation or Manhattan. Purity is measured by the same one.
- Prepared stores and added images keep every channel of an image, at its original
  values and with its name. An image in one file per stain, as Xenium writes them, is read whole
  from any of its files, and refused when some are missing. So is a TIFF that does not
  say what its pages are, or whose channels are colour images themselves: until now
  only the first was kept, without a message.
- An added image is read from the file you name when a set of files holds an image each,
  and a TIFF that is cut short or lacks a channel is refused. Before, either could give
  wrong pixels without a message.
- Every tissue image of a sample can be turned on, one at a time, where only one was read
  before. Each keeps its own opacity and channel settings, and the key `I` goes back to the
  image before. Prepare a dataset again to have them all in its prepared store.
- A panel for the channels of an image: show, solo, range over a histogram, gamma, and an
  automatic range that samples share unless you choose otherwise. The keys 1 to 8 show and
  hide channels.
- A colour for each channel, from presets, a colour wheel or a hex code. By default, up to four
  channels are shown at once, in a palette friendly to colour blindness. A note names two
  channels whose colours are hard to tell apart.
- Stain separation of colour images, for H&E and H-DAB: show hematoxylin, eosin or DAB alone,
  or the residual, which is what the stains do not explain. The keys 1 to 4 choose the view.
  Separated stains are for looking at, not for measuring.
- The colour of each stain, and of the background, can be set from a box that you draw on a clean
  area, typed, or reset. A note says when two stains are too alike. Other brightfield images can
  have two or three stains that you name.
- An image that is placed by landmarks has its own channel settings, beside those of the image
  under the cells.
- Landmarks can be exported to a file and opened by another user, who gets the same placement
  to check before saving it. A file for another image is refused, and one from another dataset
  gives a warning. `api.read_landmarks` reads such a file in a script.
- The session keeps which image is on, also an added one, and the settings of every image. The
  legend of an exported figure names the image and lists each channel with its range and gamma.
- Cells in the spatial view can be shown in one neutral colour, or hidden.
- **Prepare again** in the list of datasets, which replaces the copy in the workspace.

### Changed

- A reload of the page keeps working when the page's address is on your own computer and not
  under a path prefix: the tab then keeps the access token until you close it. Elsewhere, and
  wherever access was lost, the page says to open Tessellum again from where you started it.
- The embedding picker says where each embedding is from, such as `UMAP A (this analysis)` or
  `UMAP (from the file)`.
- An image with channels is drawn from its original values, up to 16 bits, where it was
  drawn from compressed 8-bit pictures. The view, exported figures and placing by
  landmarks draw it alike. More data is sent for each part of such an image, which shows
  over a slow remote connection.
- Prepared stores have a new format, version 3, which 0.2.0 cannot open. Stores from
  0.2.0 still open; prepare the dataset again to keep all channels of its images.
- A grey image of decimals from 0 to 1 is drawn over its automatic range, like other
  images of more than 8 bits, so it may show more contrast than in 0.2.0.

### Fixed

- The **Gene** box shows the gene that colours the map, wherever it was chosen.
- Switching from one analysis to another loads its embedding, clusters and summaries, even
  where both analyses use the same names. The ones of the analysis before stayed on screen.
- While a dataset is loading, or if it could not be loaded, no view says that it has no
  coordinates.
- When an embedding cannot be loaded, its picker, sessions and exported figures keep the name of
  the one drawn. They named the new one over the positions of the one before, and could do so
  briefly while loading. A session whose embedding cannot be loaded says so when restored.
- When a cell column, a gene or a layer cannot be loaded, the legend keeps the name of what the
  colours show. It named the new one over the colours, categories and counts of the one before,
  and could do so briefly while loading.
- A slider no longer blanks the whole page when its value changes twice in quick succession
  from elsewhere, such as by a session.
- Images with fluorescent stains are no longer drawn in false colour. Of an image
  with four channels, the first three were taken for red, green and blue, and the
  fourth was dropped. Each is now a channel of its own. An image that was prepared
  or added earlier keeps its colours: prepare the dataset again, or add the image
  again under another name.
- An image that is mostly empty, such as a small area on a large slide, is no longer drawn
  all white. Its automatic range leaves the empty pixels out. Prepare the dataset again, or
  add the image again under another name, to have the new range.
- Images whose values are almost all equal can be prepared and added.
- Drawing regions: on a slow computer, corners clicked just after choosing a tool
  were lost. A tool is now chosen only once it works.

### Security

- The interface is served with a strict content security policy: the browser loads
  nothing but Tessellum's own files.

## [0.2.0] - 2026-12-27

A guided analysis workflow, from quality control to differential expression, and a
server mode with a container image. This is the first version published as a GitHub
release: 0.1.0 was tagged, but never published.

### Added

- A Workflow tab for analysis: runs kept apart from the data, steps that can be
  cancelled, and a record of how each result was made.
- Sample metadata: give each cell its sample's condition, donor or batch from a
  CSV or TSV table, with a report of what did not match.
- Quality control: counts, genes detected and mitochondrial percentage of every
  cell, thresholds per sample, and a report of which cells fail and why.
- Normalisation by library size or Pearson residuals, and selection of the most
  variable genes, equal to scanpy's, with plots of both.
- Principal components of the selected genes, equal to scanpy's, with the variance
  each explains, its leading genes and its correlation with cell quality.
- A neighbour graph and two UMAPs of it, equal to scanpy's, with a window that
  compares the two side by side.
- Leiden and Louvain clusters at several resolutions, with their modularity, the
  links between clusters, neighbourhood purity and the samples in each cluster.
- Marker genes of each cluster by effect size, equal to scran's, with a table, a
  dot plot and a heatmap. There are no p-values.
- Cell labels given to clusters or selections beside their marker genes, with the
  time of every change.
- A Python script of a run, which repeats it as a new run with the same results.
- An HTML report of a run in one file: every diagnostic, note, warning and parameter.
- A short note with each diagnostic on how to read it and what it cannot tell.
- A workflow chapter in the user guide, with a page per step and one on its limits.
- Differential expression between conditions, by sample, with PyDESeq2. It checks
  the samples and the design first, and flags suspect p-value histograms.
- Regions, such as the cores of a tissue microarray: import GeoJSON outlines or draw
  them in the spatial view, assign cells to them, and join a table that describes them.
- Other images of a sample, such as an H&E slide: add a TIFF, place it with landmarks
  or a matrix such as Xenium Explorer's, and use regions drawn on it.
- `tessellum serve` for a lab server or cluster node: a read-only folder of datasets,
  prepared when first opened, below any URL path, within a container's or job's limits.
- A page to choose a dataset from that folder, and a guide page on running on a server.
- A container image of server mode, for Intel or AMD and ARM processors, that runs without
  root rights and on a read-only root filesystem.
- Recipes for that image: Docker, Slurm with Apptainer, Open OnDemand and JupyterHub.
- The image is published with each release, scanned and tested, as
  `ghcr.io/awakenedhaki/tessellum`.

### Changed

- The environment variable for the folder of sessions, `TESSELLUM_DATA_DIR`, is now
  `TESSELLUM_WORKSPACE`. The old name is the folder of datasets for `tessellum serve`.

### Removed

- Support for Intel Macs, which numba no longer has packages for.

### Fixed

- The neighbour graph is the same with every version of scanpy, and is found on
  computers with fewer than four processors.
- On Windows, a step cancelled just as it starts no longer keeps its run busy.
- Processes that a library starts for a step end when the step is cancelled.
- `tessellum launch --workspace` chooses the folder analysis runs are kept in.

## [0.1.0] - 2026-12-24

The first release: an explorer for processed single-cell and spatial data.

### Added

- Repository scaffold: package layout, `tessellum --version`, lint, type check,
  tests and continuous integration on Linux, macOS and Windows (P1-01).
- Reproducible synthetic fixtures for single-cell, spots, bins, cells, an
  orientation L, tissue images and a tissue microarray, with content
  checksums; a benchmark harness for speed targets S1 to S4 (P1-02).
- Data layer: the `Dataset` protocol and lazy, read-only readers for AnnData
  (`.h5ad`, `.zarr`) and SpatialData stores, with a fast source checksum
  (P1-03).
- `tessellum prepare` writes a gene-major prepared store in bounded memory,
  never inside or over its input; `tessellum info` describes any dataset;
  10x Visium, Visium HD and Xenium folders with the `readers` extra (P1-04).
- HTTP API over one dataset, with a per-launch token, binary per-cell arrays
  and a committed OpenAPI schema; `tessellum launch` serves it on 127.0.0.1
  (P1-05).
- The interface shell: React and Carbon, light or dark with the system, a
  dataset summary, collapsible side panels, a generated API client; served
  by `tessellum launch` from inside the wheel (P1-06).
- Embedding view: a WebGL scatter of any stored embedding with y up, coloured
  by a categorical column (Okabe–Ito first), a legend with counts that hides
  categories, point size and opacity, and hover tooltips (P1-07).
- Expression colouring: find a gene by symbol or identifier, or choose a
  numeric cell column; viridis, cividis or magma from the minimum to the
  99th percentile, an editable range, zeros in grey, high values drawn on
  top, and a colour bar with its source (P1-08).
- Spatial view: cells, spots or bins in tissue coordinates with y down, one
  sample at a time, sized from 10x scale factors or point spacing, coloured
  as the embedding view, with a scale bar; either view can fill the screen
  (P1-09).
- Linked selection: box and lasso in either view, decided in Python with
  shapely; new, add, subtract and intersect (also by Shift and Alt); both
  views dim unselected cells together; legend toggles filter cells out of
  drawing, picking and selection; up to 50 named sets (P1-10).
- Selection summaries: composition by any category, a dot plot and violins
  for up to 50 genes, and an exploratory gene ranking between two
  selections (AUC and differences in mean and detection, no p-values)
  that runs as a cancellable job with progress and a fixed caveat; CSV
  export (P1-11).
- Tissue image under the spatial view: `prepare` writes an 8-bit image
  pyramid and its placement (store schema 2; prepare older stores again);
  tiles align rotated and scaled images to the spots; a toggle and opacity
  slider (P1-12).
- Sessions: views, colouring, filters and selection sets save 5 s after a
  change to the user data directory, are offered at the next launch of the
  same dataset, and download and open as files; another dataset's session is
  refused. Selection sets export as CSV, one set or all (P1-13).
- Either view exports as a figure, PNG at 1×, 2× or 4× or SVG, with its
  title, legend and scale bar (P1-13).
- Level of detail: a view with more points than its limit, 2 million unless
  changed, draws a fixed random sample when zoomed out and every cell in view
  when zoomed in, and says which. Selections, summaries and exported figures
  always use every cell (P1-14).
- A user guide, including how to convert Seurat and SingleCellExperiment
  objects, and licence notices for the packages bundled into the interface
  (P1-15).

### Changed

- The project is provisionally named Tessellum. The package and command
  `explorer` are now `tessellum`, environment variables start with
  `TESSELLUM_`, and new stores end in `.tessellum.zarr`. Stores prepared
  before still open; sessions saved before are not found.
- Ranking genes on 1 million cells takes 24 s instead of 59 s, and the server
  peaks at about 3 GiB instead of 4.8 (P1-14).

### Fixed

- `tessellum info` no longer crashes on a file whose expression values are only
  in layers; it says that there is no main matrix.
- A dataset with spatial coordinates but no embedding now draws, colours and
  selects its cells; before, only the tissue image showed.

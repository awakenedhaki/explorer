# Reference values from scran, bluster and igraph for the Python diagnostics.
#
# Run export_inputs.py first, then, in this folder:
#
#   Rscript -e 'renv::restore()'     # the first time: installs the packages
#   Rscript make_reference.R
#
# Every argument is written out, defaults included, so that the Python side
# can match it. Numbers are written with 10 significant digits.

suppressPackageStartupMessages({
  library(scran)
  library(bluster)
  library(BiocNeighbors)
  library(BiocParallel)
  library(Matrix)
})

dir.create("out", showWarnings = FALSE)

write_table <- function(table, name) {
  numeric <- vapply(table, is.double, logical(1))
  table[numeric] <- lapply(table[numeric], signif, digits = 10)
  file <- gzfile(file.path("out", paste0(name, ".csv.gz")), "w")
  on.exit(close(file))
  write.csv(table, file, row.names = FALSE, quote = FALSE)
}

# Inputs ----------------------------------------------------------------------

genes <- read.csv("inputs/genes.csv.gz")$gene
cells <- read.csv("inputs/clusters.csv.gz")
clusters <- factor(cells$cluster, levels = sort(unique(cells$cluster)))
pca <- as.matrix(read.csv("inputs/pca.csv.gz"))
edges <- read.csv("inputs/graph.csv.gz")
logcounts <- as(readMM("matrices/logcounts.mtx.gz"), "CsparseMatrix")
dimnames(logcounts) <- list(genes, cells$cell)
stopifnot(ncol(logcounts) == nrow(pca), nrow(pca) == length(clusters))

# Marker effect sizes ---------------------------------------------------------

scores <- scoreMarkers(
  logcounts,
  groups = clusters,
  block = NULL,
  pairings = NULL,
  lfc = 0,
  row.data = NULL,
  full.stats = TRUE, # not the default: adds each pair, changes nothing else
  subset.row = NULL,
  BPPARAM = SerialParam()
)

effects <- c("logFC.cohen", "AUC", "logFC.detected")
summaries <- lapply(names(scores), function(cluster) {
  table <- scores[[cluster]]
  kept <- !startsWith(colnames(table), "full.")
  data.frame(cluster = cluster, gene = genes, as.data.frame(table[, kept]))
})
write_table(do.call(rbind, summaries), "markers")

# Each ordered pair of clusters, for every tenth gene to keep the file small.
every_tenth <- seq(1, length(genes), by = 10)
pairs <- lapply(names(scores), function(cluster) {
  full <- lapply(effects, function(effect) {
    as.matrix(scores[[cluster]][[paste0("full.", effect)]])[every_tenth, ]
  })
  others <- colnames(full[[1]])
  table <- data.frame(
    cluster = cluster,
    other = rep(others, each = length(every_tenth)),
    gene = genes[every_tenth]
  )
  table[effects] <- lapply(full, as.vector)
  table
})
write_table(do.call(rbind, pairs), "marker_pairs")

# Neighbourhood purity --------------------------------------------------------

purity <- neighborPurity(
  pca,
  clusters = clusters,
  k = 50,
  weighted = TRUE,
  BNPARAM = KmknnParam(distance = "Euclidean"), # exact neighbours
  num.threads = 1
)
write_table(
  data.frame(
    cell = cells$cell,
    cluster = clusters,
    purity = purity$purity,
    maximum = purity$maximum
  ),
  "purity"
)

# Modularity ------------------------------------------------------------------

graph <- igraph::graph_from_data_frame(
  edges,
  directed = FALSE,
  vertices = data.frame(name = seq_along(clusters))
)
ratio <- pairwiseModularity(graph, clusters, get.weights = FALSE, as.ratio = TRUE)
weights <- pairwiseModularity(graph, clusters, get.weights = TRUE, as.ratio = FALSE)
upper <- which(upper.tri(ratio, diag = TRUE), arr.ind = TRUE)
write_table(
  data.frame(
    cluster = rownames(ratio)[upper[, 1]],
    other = colnames(ratio)[upper[, 2]],
    ratio = ratio[upper],
    observed = weights$observed[upper],
    expected = weights$expected[upper]
  ),
  "pairwise_modularity"
)

modularity <- igraph::modularity(
  graph,
  membership = as.integer(clusters),
  weights = igraph::E(graph)$weight,
  resolution = 1,
  directed = FALSE
)
write_table(data.frame(modularity = modularity), "modularity")

# bluster documents this identity; it checks the graph was read correctly.
scaled <- (weights$observed - weights$expected) / sum(weights$observed)
stopifnot(isTRUE(all.equal(sum(diag(scaled)), modularity, tolerance = 1e-10)))

writeLines(
  capture.output(print(sessionInfo(), locale = FALSE, tzone = FALSE)),
  "out/session_info.txt"
)

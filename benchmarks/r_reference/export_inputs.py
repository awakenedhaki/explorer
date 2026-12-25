"""Write the inputs of the R reference script, from the small fixture.

``scanpy`` is called directly, at the fixed parameters below. The same inputs
go to R and to this package's diagnostics, so a comparison tests only the
diagnostic code. Clusters come from Leiden at a high resolution, which splits
the fixture's well-separated groups: perfectly separated clusters would give
a purity of 1 everywhere and test nothing.

The labels, coordinates and graph are committed in ``inputs/``, because they
can differ between platforms. The two matrices are large and follow exactly
from the fixture, so they are written to ``matrices/``, which git ignores.

Usage::

    uv run python benchmarks/r_reference/export_inputs.py
"""

from __future__ import annotations

import gzip
import json
from importlib.metadata import version
from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import scanpy as sc
import scipy.io
import scipy.sparse as sp

HERE = Path(__file__).resolve().parent
FIXTURE = HERE.parent / "fixtures" / "small.h5ad"
PARAMETERS = {
    "target_sum": 1e4,
    "n_top_genes": 500,
    "n_comps": 15,
    "n_neighbors": 15,
    "resolution": 2.0,
    "seed": 0,
}


def log_normalise(counts: sp.csr_matrix) -> sp.csr_matrix:
    """Scale each cell to 10,000 counts and take ``log(1 + x)``.

    Args:
        counts: Cells by genes.

    Returns:
        ``float64`` values, with the sparsity of ``counts``.
    """
    adata = ad.AnnData(counts.astype(np.float64))
    sc.pp.normalize_total(adata, target_sum=PARAMETERS["target_sum"])
    sc.pp.log1p(adata)
    return sp.csr_matrix(adata.X)


def _write_csv(table: pd.DataFrame, path: Path) -> None:
    # No time stamp, so writing the same table gives the same file.
    table.to_csv(path, index=False, compression={"method": "gzip", "mtime": 0})


def main() -> None:
    """Write ``inputs/`` and ``matrices/`` beside this script."""
    adata = ad.read_h5ad(FIXTURE)
    counts = sp.csr_matrix(adata.X)
    logged = log_normalise(counts)

    seed = int(PARAMETERS["seed"])
    work = ad.AnnData(logged.copy(), obs=adata.obs[[]], var=adata.var[[]])
    work.uns["log1p"] = {"base": None}
    sc.pp.highly_variable_genes(work, n_top_genes=int(PARAMETERS["n_top_genes"]))
    sc.pp.pca(work, n_comps=int(PARAMETERS["n_comps"]), random_state=seed)
    sc.pp.neighbors(work, int(PARAMETERS["n_neighbors"]), random_state=seed)
    sc.tl.leiden(
        work,
        PARAMETERS["resolution"],
        flavor="igraph",
        n_iterations=-1,
        directed=False,
        random_state=seed,
    )

    inputs, matrices = HERE / "inputs", HERE / "matrices"
    inputs.mkdir(exist_ok=True)
    matrices.mkdir(exist_ok=True)
    # R's functions take genes by cells.
    for name, matrix in (("counts", counts), ("logcounts", logged)):
        with gzip.open(matrices / f"{name}.mtx.gz", "wb", compresslevel=1) as file:
            scipy.io.mmwrite(file, matrix.T.tocoo(), precision=17)

    cells = {"cell": work.obs_names, "cluster": work.obs["leiden"].astype(int) + 1}
    _write_csv(pd.DataFrame(cells), inputs / "clusters.csv.gz")
    genes = pd.DataFrame({"gene": work.var_names})
    _write_csv(genes, inputs / "genes.csv.gz")
    pca = pd.DataFrame(work.obsm["X_pca"].astype(np.float64)).add_prefix("PC")
    _write_csv(pca, inputs / "pca.csv.gz")
    graph = sp.triu(work.obsp["connectivities"], k=1).tocoo()
    edges = {
        "from": graph.row + 1,  # R counts from 1
        "to": graph.col + 1,
        "weight": graph.data.astype(np.float64),
    }
    _write_csv(pd.DataFrame(edges), inputs / "graph.csv.gz")

    packages = ("scanpy", "igraph", "umap-learn", "numpy", "scikit-learn")
    record = {"parameters": PARAMETERS, "versions": {p: version(p) for p in packages}}
    (inputs / "parameters.json").write_text(json.dumps(record, indent=2) + "\n")
    print(work.obs["leiden"].value_counts().to_dict(), f"{graph.nnz:,} edges")


if __name__ == "__main__":
    main()

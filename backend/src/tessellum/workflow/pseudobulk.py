"""Tests between conditions with samples, not cells, as the replicates."""

from __future__ import annotations

import warnings
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd

from tessellum.workflow.matrix import Block

RESULTS = (
    "base_mean",
    "log2_fold_change",
    "lfc_se",
    "stat",
    "p_value",
    "p_adjusted",
)
DISPERSIONS = ("genewise", "fitted", "final")
WORKERS = 8
"""Processes that fit genes at once, at most. The results do not depend on it."""

VARIABLE_GENES = 500


def sum_counts(
    blocks: Iterable[Block], place: np.ndarray, n: int, n_genes: int
) -> np.ndarray:
    """Add up the counts of the cells of each pseudobulk sample.

    Args:
        blocks: Raw counts.
        place: Pseudobulk sample of each cell; -1 for none.
        n: Pseudobulk samples.
        n_genes: Genes in the dataset.

    Returns:
        ``int64``, pseudobulk samples by genes.
    """
    total = np.zeros((n_genes, n), np.int64)
    for block in blocks:
        at = place[block.cells]
        used = at >= 0
        if not used.any():
            continue
        genes = block.genes[used].astype(np.int64)
        low, high = genes.min(), genes.max() + 1
        found = np.bincount(
            (genes - low) * n + at[used], block.values[used], (high - low) * n
        )
        total[low:high] += np.rint(found).astype(np.int64).reshape(-1, n)
    return total.T


@dataclass(frozen=True)
class Design:
    """The samples of one test.

    Attributes:
        tested: True for samples of the test level, False for the reference.
        covariate: A label or number per sample; None without a covariate.
    """

    tested: np.ndarray
    covariate: np.ndarray | None = None

    def problem(self, condition: str, covariate: str | None) -> str | None:
        """Say why the test cannot be done.

        Args:
            condition: Name of the condition's column.
            covariate: Name of the covariate's column.

        Returns:
            The reason, or None.
        """
        for level, count in (
            ("reference", int((~self.tested).sum())),
            ("test", int(self.tested.sum())),
        ):
            if count < 2:
                return (
                    f"the {level} level has {count or 'no'} sample"
                    f"{'' if count == 1 else 's'} with enough cells; at least 2 are "
                    "needed to know how samples vary"
                )
        if self.covariate is None:
            return None
        columns = [np.ones(len(self.tested)), self.tested.astype(float)]
        if self.covariate.dtype.kind == "f":
            columns.append(self.covariate)
        else:
            levels = np.unique(self.covariate)
            if len(levels) == 1:
                return f"{covariate} is the same in every sample, so leave it out"
            columns += [(self.covariate == level) * 1.0 for level in levels[1:]]
        matrix = np.stack(columns)
        if np.linalg.matrix_rank(matrix) < len(matrix):
            return (
                f"{covariate} is confounded with {condition}: their effects cannot be "
                "told apart in these samples"
            )
        if len(self.tested) <= len(matrix):
            return (
                f"there are {len(self.tested)} samples, too few to estimate the "
                f"effects of both {covariate} and {condition}"
            )
        return None


@dataclass(frozen=True)
class Options:
    """How PyDESeq2 is run.

    Attributes:
        independent_filtering: Leave genes with low counts out of the
            adjustment for multiple tests, where that finds more.
        alpha: The adjusted p-value that filtering aims for.
        outliers: Handle genes whose result hangs on one sample.
        shrink: Shrink the fold changes of genes with little information.
    """

    independent_filtering: bool = True
    alpha: float = 0.05
    outliers: bool = True
    shrink: bool = False


@dataclass(frozen=True)
class Fit:
    """What PyDESeq2 found.

    Attributes:
        results: ``RESULTS`` by genes.
        dispersions: ``DISPERSIONS`` by genes.
        notes: Its warnings.
    """

    results: np.ndarray
    dispersions: np.ndarray
    notes: list[str]


def fit(counts: np.ndarray, design: Design, options: Options) -> Fit:
    """Test every gene with PyDESeq2: a Wald test of the test level.

    Args:
        counts: Samples by genes, integers, each gene with a count somewhere.
        design: The samples; ``problem`` must be None.
        options: How to run it.

    Returns:
        The results, in the order of the genes. NaN where there is none.
    """
    from pydeseq2.dds import DeseqDataSet
    from pydeseq2.default_inference import DefaultInference
    from pydeseq2.ds import DeseqStats
    from pydeseq2.misc import get_num_processes

    names = [f"s{i}" for i in range(len(counts))]
    # "reference" comes first, so it is what the test is against.
    levels = np.where(design.tested, "test", "reference")
    metadata = pd.DataFrame({"condition": pd.Categorical(levels)}, index=names)
    formula = "~condition"
    if design.covariate is not None:
        metadata["covariate"] = (
            design.covariate
            if design.covariate.dtype.kind == "f"
            else pd.Categorical(design.covariate)
        )
        formula = "~covariate + condition"
    genes = [str(i) for i in range(counts.shape[1])]
    inference = DefaultInference(n_cpus=min(WORKERS, get_num_processes(None)))
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        data: Any = DeseqDataSet(
            counts=pd.DataFrame(counts, index=names, columns=genes),
            metadata=metadata,
            design=formula,
            refit_cooks=options.outliers,
            inference=inference,
            quiet=True,
        )
        data.deseq2()
        stats: Any = DeseqStats(
            data,
            contrast=["condition", "test", "reference"],
            alpha=options.alpha,
            cooks_filter=options.outliers,
            independent_filter=options.independent_filtering,
            inference=inference,
            quiet=True,
        )
        stats.summary()
        if options.shrink:
            stats.lfc_shrink()
    columns = ["genewise_dispersions", "fitted_dispersions", "dispersions"]
    notes = [str(w.message) for w in caught if issubclass(w.category, UserWarning)]
    return Fit(
        stats.results_df.to_numpy(float).T,
        data.var[columns].to_numpy(float).T,
        list(dict.fromkeys(notes)),
    )


def stop_workers() -> None:
    """End the processes that ``fit`` started.

    They would otherwise wait for more work, and keep this process from ending.
    """
    from joblib.externals.loky import get_reusable_executor

    get_reusable_executor().shutdown(wait=True, kill_workers=True)


def sample_pca(counts: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Place samples by their log2 counts per million plus 1.

    Args:
        counts: Samples by genes, at least 3 samples.

    Returns:
        Two coordinates per sample, from the 500 genes that vary most, and the
        fraction of those genes' variance that each explains.
    """
    logged = np.log2(counts / counts.sum(axis=1, keepdims=True) * 1e6 + 1)
    order = np.argsort(-logged.var(axis=0), kind="stable")[:VARIABLE_GENES]
    centred = logged[:, order] - logged[:, order].mean(axis=0)
    left, sizes, right = np.linalg.svd(centred, full_matrices=False)
    # The sign means nothing; fix it so that it is always the same.
    peak = np.abs(right).argmax(axis=1)
    signs = np.sign(right[np.arange(len(right)), peak])
    total = max(float((sizes**2).sum()), 1e-300)
    return (left * sizes * signs)[:, :2], sizes[:2] ** 2 / total

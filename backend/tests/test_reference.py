"""Tests that the committed R outputs load, and belong to their inputs.

The recomputations below are direct and slow. They show that the files were
read as R read them, before any diagnostic is compared with them.
"""

import numpy as np
from scipy.stats import mannwhitneyu

from backend.tests import reference as ref
from benchmarks.r_reference.export_inputs import PARAMETERS


def test_inputs_and_outputs_describe_the_same_cells_and_genes() -> None:
    values, labels = ref.logcounts(), ref.clusters()
    names = np.unique(labels)
    assert values.shape == (10_000, 2_000)
    assert ref.pca().shape == (10_000, PARAMETERS["n_comps"])
    assert ref.parameters() == PARAMETERS
    assert list(ref.purity().index) == list(values.obs_names)
    np.testing.assert_array_equal(ref.purity()["cluster"], labels)

    markers, pairs = ref.markers(), ref.marker_pairs()
    assert len(markers) == len(names) * values.n_vars
    assert len(pairs) == len(names) * (len(names) - 1) * values.n_vars / 10
    assert len(ref.pairwise_modularity()) == len(names) * (len(names) + 1) / 2
    for table in (markers, pairs, ref.purity(), ref.pairwise_modularity()):
        assert np.isfinite(table.to_numpy()).all()


def test_marker_effects_follow_their_definitions() -> None:
    values, labels = ref.logcounts(), ref.clusters()
    pairs = ref.marker_pairs()
    for gene in ("GENE0000", "GENE0600", "GENE1240", "GENE1580"):
        x = values[:, gene].X.toarray().ravel()
        for cluster, other in ((1, 2), (5, 11), (13, 10)):
            a, b = x[labels == cluster], x[labels == other]
            spread = np.sqrt((a.var(ddof=1) + b.var(ddof=1)) / 2)
            auc = mannwhitneyu(a, b).statistic / (len(a) * len(b))
            expected = pairs.loc[(cluster, other, gene), ["logFC.cohen", "AUC"]]
            ref.assert_effects_close([(a.mean() - b.mean()) / spread, auc], expected)


def test_marker_summaries_are_over_the_pairs() -> None:
    pairs, markers = ref.marker_pairs(), ref.markers()
    grouped = pairs.groupby(level=["cluster", "gene"])
    for effect in ref.EFFECTS:
        for summary in ("mean", "min", "median", "max"):
            actual = grouped[effect].agg(summary)
            expected = markers.loc[actual.index, f"{summary}.{effect}"]
            ref.assert_effects_close(actual, expected)


def test_modularity_follows_from_the_graph() -> None:
    graph, labels = ref.graph(), ref.clusters()
    member = np.eye(labels.max() + 1)[labels][:, 1:]
    weights = member.T @ (graph @ member)
    total = graph.sum()
    expected = np.outer(weights.sum(0), weights.sum(0)) / total
    ref.assert_modularity_close(np.trace(weights - expected) / total, ref.modularity())

    table = ref.pairwise_modularity()
    a, b = (table.index.get_level_values(i).to_numpy() - 1 for i in (0, 1))
    ref.assert_modularity_close((weights / expected)[a, b], table["ratio"])
    # Weights within a cluster count each edge once.
    ref.assert_modularity_close(
        np.where(a == b, 0.5, 1) * weights[a, b], table["observed"]
    )

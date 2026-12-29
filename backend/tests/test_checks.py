"""Every check, on a made-up case that raises it and one that does not."""

import re
from typing import Any

import pytest

from tessellum.workflow import pvalues as pv
from tessellum.workflow.step import Check, DiagnosticSet
from tessellum.workflow.steps import (
    clustering,
    de,
    features,
    labels,
    markers,
    normalise,
    pca,
    qc,
    regions,
    sample_metadata,
    umap,
)


def qc_checks(removed: list[int], cells: list[int], **facts: Any) -> list[Check]:
    names = ["a", "b"] if facts.get("sample_column", "sample") else ["All cells"]
    if facts.pop("unknown", False):
        names[1] = sample_metadata.NO_SAMPLE
    data = {
        "facts": {
            "mt_genes": 13,
            "mt_missing": 0,
            "sample_column": "sample",
            **facts,
        },
        "removed": {"cells": cells, "removed": removed},
        "samples": names,
    }
    return list(qc.checks(data))


def region_checks(**changes: Any) -> list[Check]:
    region = {"id": "r1", "cells": 5, "repaired": False}
    data = {
        "regions": [region, {**region, "id": "r2"}],
        "samples": [{"ambiguous": 0}],
        "overlaps": [{"regions": ["r1", "r2"], "cells": 3}],
        "skipped": {},
        "transforms": [{"name": "he", "exact": False}],
        "joins": [join()],
    }
    return regions.checks({**data, **changes})


def join(table: str = "samples", **changes: Any) -> dict[str, Any]:
    return {
        "table": table,
        "file": "t.csv",
        "rows": 4,
        "cells": 10,
        "unmatched_cells": 0,
        "unmatched_cell_keys": [],
        "unmatched_rows": 0,
        "unmatched_row_keys": [],
        **changes,
    }


NO_CELL = {"unmatched_cells": 3, "unmatched_cell_keys": ["s9"]}
NO_ROW = {"unmatched_rows": 1, "unmatched_row_keys": ["x"]}


def de_checks(excluded: tuple[str, ...] = (), **changes: Any) -> list[Check]:
    group = {
        "name": "g",
        "problem": None,
        "two_samples": False,
        "samples": ["s1", "s2"],
        "used": [True, True],
        "findings": [],
        **changes,
    }
    return de.checks({"min_cells": 10, "excluded": list(excluded)}, [group])


def gene_facts(technical: int = 1, selected: int = 100) -> dict[str, int]:
    return {"technical": technical, "selected": selected, "requested": 100}


def marker_facts(cells: int = 5, *left_out: str) -> dict[str, Any]:
    return {
        "groups": ["0"],
        "cells": [cells],
        "auc_max_cells": 10,
        "left_out": list(left_out),
    }


def pca_data(value: float) -> dict[str, Any]:
    return {"correlations": {"metrics": ["Counts"], "values": [[None, value]]}}


def label_facts(cells: int) -> dict[str, Any]:
    return {"column": "leiden", "cells": 10, "labels": [{"cells": cells}]}


def shares(first: int) -> list[Check]:
    results = [{"name": "leiden_r1", "samples": [[first, 10, 10]]}]
    return clustering.sample_checks(results, ["a", "b", "c"])


EVEN, TEN = [1, 1], [10, 10]
CASES: list[tuple[str, str, list[Check], list[Check]]] = [
    ("high_loss", "warning", qc_checks([1, 4], TEN), qc_checks(EVEN, TEN)),
    ("no_mt_genes", "warning", qc_checks(EVEN, TEN, mt_genes=0), qc_checks(EVEN, TEN)),
    (
        "mt_genes_missing",
        "info",
        qc_checks(EVEN, TEN, mt_missing=2),
        qc_checks(EVEN, TEN),
    ),
    (
        "one_sample",
        "info",
        qc_checks([1], [10], sample_column=None),
        qc_checks(EVEN, TEN),
    ),
    (
        "cells_without_sample",
        "warning",
        qc_checks(EVEN, TEN, unknown=True),
        qc_checks(EVEN, TEN),
    ),
    (
        "empty_cells",
        "warning",
        normalise.checks({"empty_cells": 2}),
        normalise.checks({"empty_cells": 0}),
    ),
    (
        "technical_genes",
        "info",
        features.checks(gene_facts(technical=6)),
        features.checks(gene_facts(technical=5)),
    ),
    (
        "fewer_genes",
        "info",
        features.checks(gene_facts(selected=99)),
        features.checks(gene_facts()),
    ),
    (
        "component_tracks_quality",
        "info",
        pca.checks(pca_data(-0.51)),
        pca.checks(pca_data(0.5)),
    ),
    ("one_sample_clusters", "info", shares(81), shares(80)),
    (
        "umap_distances",
        "info",
        [umap.distances_check(told=False)],
        [umap.distances_check(told=True)],
    ),
    (
        "auc_sampled",
        "info",
        markers.checks(marker_facts(11)),
        markers.checks(marker_facts(10)),
    ),
    (
        "small_groups",
        "info",
        markers.checks(marker_facts(5, "9")),
        markers.checks(marker_facts(5)),
    ),
    (
        "groups_changed",
        "warning",
        labels.checks(label_facts(10), ["3"]),
        labels.checks(label_facts(10), []),
    ),
    (
        "unlabelled",
        "info",
        labels.checks(label_facts(9), []),
        labels.checks(label_facts(10), []),
    ),
    *(
        (
            f"{table}_unmatched_cells",
            "warning",
            sample_metadata.join_checks(join(table, **NO_CELL)),
            sample_metadata.join_checks(join(table)),
        )
        for table in ("samples", "cells")
    ),
    *(
        (
            f"{table}_unmatched_rows",
            level,
            sample_metadata.join_checks(join(table, **NO_ROW)),
            sample_metadata.join_checks(join(table)),
        )
        for table, level in (("samples", "warning"), ("cells", "info"))
    ),
    *(
        (code, "warning", region_checks(**changes), region_checks())
        for code, changes in {
            "no_cells": {"regions": [{"id": "r", "cells": 0, "repaired": False}]},
            "empty_regions": {
                "regions": [
                    {"id": "r1", "cells": 0, "repaired": False},
                    {"id": "r2", "cells": 1, "repaired": False},
                ]
            },
            "ambiguous": {"samples": [{"ambiguous": 3}]},
            "repaired": {"regions": [{"id": "r", "cells": 1, "repaired": True}]},
            "not_polygons": {"skipped": {"f.geojson": 2}},
            "alignment_unmeasured": {"transforms": [{"name": "he", "exact": True}]},
            "regions_unmatched": {"joins": [join(**NO_CELL)]},
            "rows_unmatched": {"joins": [join(**NO_ROW)]},
        }.items()
    ),
    ("not_tested", "warning", de_checks(problem="too few samples"), de_checks()),
    ("two_samples", "warning", de_checks(two_samples=True), de_checks()),
    ("small_samples", "warning", de_checks(used=[True, False]), de_checks()),
    ("unmatched_samples", "info", de_checks(("s7",)), de_checks()),
    *((code, "warning", de_checks(findings=[code]), de_checks()) for code in pv.TITLES),
]


@pytest.mark.parametrize(
    ("code", "level", "raised", "quiet"), CASES, ids=[case[0] for case in CASES]
)
def test_a_check_is_there_whether_or_not_it_is_flagged(
    code: str, level: str, raised: list[Check], quiet: list[Check]
) -> None:
    [flagged] = [check for check in raised if check.code == code]
    [looked_at] = [check for check in quiet if check.code == code]
    assert (flagged.level, looked_at.level) == (level, "none")
    assert flagged.title != looked_at.title
    assert code in [flag.code for flag in DiagnosticSet({}, raised).flags]
    assert DiagnosticSet({}, quiet).flags == []


def test_no_text_claims_that_a_result_is_right() -> None:
    texts = [
        text
        for _, _, raised, quiet in CASES
        for check in (*raised, *quiet)
        for text in (check.title, check.message)
    ]
    for sentence in {part for text in texts for part in re.split(r"(?<=\.) ", text)}:
        if re.search(r"\b(passed|valid|correct|ok|good)\b", sentence, re.IGNORECASE):
            assert re.search(r"\bnot\b", sentence), sentence


def test_checks_that_do_not_apply_are_left_out() -> None:
    assert "cells_without_sample" not in [
        check.code for check in qc_checks([1], [10], sample_column=None)
    ]
    assert pca.checks({"correlations": {"metrics": [], "values": []}}) == []
    codes = [check.code for check in de_checks(problem="too few samples")]
    assert not set(codes) & {*pv.MEANINGS, "two_samples"}
    codes = [check.code for check in region_checks(transforms=[], joins=[])]
    assert not set(codes) & {"alignment_unmeasured", "regions_unmatched"}


def test_codes_in_a_diagnostic_are_not_repeated() -> None:
    for _, _, raised, quiet in CASES:
        for checks in (raised, quiet):
            codes = [check.code for check in checks]
            assert len(codes) == len(set(codes))

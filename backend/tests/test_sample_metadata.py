"""Tests of the sample metadata step and of reading tables."""

import csv
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any

import anndata as ad
import numpy as np
import pandas as pd
import pytest

from tessellum.data.dataset import Column, open_dataset
from tessellum.workflow import api
from tessellum.workflow.overlay import OverlayDataset
from tessellum.workflow.run import AnalysisRun
from tessellum.workflow.steps.sample_metadata import SAMPLE_METADATA
from tessellum.workflow.tables import check_table, read_table, typed

STEP = "sample_metadata"
SAMPLES = [
    ["sample", "treatment", "Donor ID", "dose (mg)"],
    ["s1", "None", "1", "0"],
    ["s2", "None", "2", "0"],
    ["s3", "drug", "1", "2.5"],
    ["s4", "drug", "2", "2.5"],
    ["s5", "drug", "3", "NA"],
    ["s6", "drug", "3", "5"],
]

type AddTable = Callable[[str, Iterable[Iterable[str]]], str]


@pytest.fixture
def run(small_dataset_path: Path, tmp_path: Path) -> AnalysisRun:
    return api.create_run(small_dataset_path, "first", workspace=tmp_path / "runs")


@pytest.fixture
def add(run: AnalysisRun, tmp_path: Path) -> AddTable:
    def add_table(name: str, rows: Iterable[Iterable[str]]) -> str:
        with open(tmp_path / name, "w", newline="", encoding="utf-8") as file:
            delimiter = "\t" if name.endswith(".tsv") else ","
            csv.writer(file, delimiter=delimiter).writerows(rows)
        return api.add_table(run, tmp_path / name)

    return add_table


@pytest.fixture(scope="module")
def obs(small_dataset_path: Path) -> pd.DataFrame:
    frame: pd.DataFrame = ad.read_h5ad(small_dataset_path, backed="r").obs
    return frame


def values(column: Column) -> list[Any]:
    if column.codes is None:
        assert column.values is not None
        return list(column.values)
    return [None if c < 0 else column.categories[c] for c in column.codes]


def samples(name: str, **options: Any) -> api.SampleTable:
    given = {"file": name, "key": "sample", "dataset_key": "sample"} | options
    return api.SampleTable(**given)


def test_a_sample_table_joins_as_pandas_does(
    run: AnalysisRun, add: AddTable, obs: pd.DataFrame
) -> None:
    file = add("samples.csv", SAMPLES)
    record = api.sample_metadata(run, samples=samples(file, name_columns=["Donor ID"]))
    assert record.flags == []
    expected = pd.DataFrame(SAMPLES[1:], columns=SAMPLES[0]).set_index("sample")
    joined = expected.loc[obs["sample"].astype(str)]
    assert values(run.column(STEP, "treatment")) == list(joined["treatment"])
    assert run.column(STEP, "treatment").categories == ["None", "drug"]
    assert values(run.column(STEP, "Donor ID")) == list(joined["Donor ID"])
    dose = pd.to_numeric(joined["dose (mg)"], errors="coerce").to_numpy(np.float32)
    np.testing.assert_array_equal(run.column(STEP, "dose (mg)").values, dose)


def test_joined_columns_show_in_the_views(
    run: AnalysisRun, add: AddTable, small_dataset_path: Path
) -> None:
    table = [[*row, "x"] for row in SAMPLES]
    table[0][-1] = "condition"  # the source has one too
    api.sample_metadata(run, samples=samples(add("samples.csv", table)))
    source = open_dataset(small_dataset_path)
    try:
        view = OverlayDataset(source, run)
        kinds = {c.name: c.kind for c in view.obs_columns() if c.step == STEP}
        assert kinds == {
            "treatment": "categorical",
            "Donor ID": "continuous",
            "dose (mg)": "continuous",
            "condition (sample_metadata)": "categorical",
        }
        assert view.obs_column("condition").categories == ["control", "treated"]
        assert view.obs_column("condition (sample_metadata)").categories == ["x"]
    finally:
        source.close()


def test_a_cell_table_assigns_samples_which_are_then_described(
    run: AnalysisRun, add: AddTable, obs: pd.DataFrame
) -> None:
    calls = obs["sample"].astype(str).to_numpy(copy=True)
    calls[:30], calls[30:50] = "Doublet", "Negative"
    # In another order, without the last 100 cells, and with one not in the data.
    rows = list(zip(obs.index, calls, strict=True))[:-100][::-1]
    cells = add("calls.tsv", [["barcode", "tag"], *rows, ("other", "s1")])
    file = add("samples.csv", SAMPLES)
    record = api.sample_metadata(
        run,
        cells=api.CellTable(file=cells, key="barcode", sample_column="tag"),
        samples=samples(file, dataset_key=None),
    )
    assert values(run.column(STEP, "tag")) == [*calls[:-100], *[None] * 100]
    treatment = values(run.column(STEP, "treatment"))
    assert treatment[:50] == [None] * 50
    assert treatment[-100:] == [None] * 100
    assert None not in treatment[50:-100]

    data = SAMPLE_METADATA.diagnostics(run).data
    sizes = dict(zip(data["samples"]["sample"], data["samples"]["cells"], strict=True))
    assert sizes == pd.Series(calls[:-100]).value_counts().to_dict()
    described = zip(
        data["samples"]["sample"], data["samples"]["described"], strict=True
    )
    assert {s for s, known in described if not known} == {"Doublet", "Negative"}
    assert data["samples"]["without_sample"] == 100
    assert [(f.code, f.level) for f in record.flags] == [
        ("cells_unmatched_cells", "warning"),
        ("cells_unmatched_rows", "info"),
        ("samples_unmatched_cells", "warning"),
    ]
    assert "'other'" in record.flags[1].message
    assert "'Doublet'" in record.flags[2].message


def test_unmatched_keys_are_counted_on_both_sides(
    run: AnalysisRun, add: AddTable, obs: pd.DataFrame
) -> None:
    file = add("samples.csv", [*SAMPLES[:-1], ["s7", "drug", "9", "1"]])
    api.sample_metadata(run, samples=samples(file))
    (join,) = SAMPLE_METADATA.diagnostics(run).data["joins"]
    assert join["unmatched_row_keys"] == ["s7"]
    assert join["unmatched_cell_keys"] == ["s6"]
    assert join["unmatched_cells"] == (obs["sample"] == "s6").sum()
    missing = np.array([v is None for v in values(run.column(STEP, "treatment"))])
    np.testing.assert_array_equal(missing, obs["sample"] == "s6")


def test_duplicate_keys_are_an_error_that_lists_them(
    run: AnalysisRun, add: AddTable
) -> None:
    file = add("samples.csv", [*SAMPLES, SAMPLES[1], SAMPLES[2]])
    with pytest.raises(ValueError, match=r"2 keys in 'sample' .* 's1', 's2'"):
        api.sample_metadata(run, samples=samples(file))
    assert run.status(STEP) == "not run"


def test_case_and_whitespace(run: AnalysisRun, add: AddTable) -> None:
    upper = [[f"  {row[0].upper()} ", *row[1:]] for row in SAMPLES]
    file = add("upper.csv", [SAMPLES[0], *upper[1:]])
    with pytest.raises(ValueError, match=r"no key matches.* 'S1'.* 's1'"):
        api.sample_metadata(run, samples=samples(file))
    api.sample_metadata(run, samples=samples(file, ignore_case=True))
    assert None not in values(run.column(STEP, "treatment"))
    # Keys that differ only in their capitals are then the same key.
    both = add("both.csv", [*SAMPLES, ["S1", "drug", "1", "1"]])
    api.sample_metadata(run, samples=samples(both))
    with pytest.raises(ValueError, match="more than one row"):
        api.sample_metadata(run, samples=samples(both, ignore_case=True))


@pytest.mark.parametrize(
    ("options", "message"),
    [
        ({"file": ""}, "sample table: choose a file"),
        ({"key": ""}, "sample table: choose the columns"),
        ({"key": "Sample"}, "no column 'Sample'; it has"),
        ({"name_columns": ["donor"]}, "no column 'donor'"),
        ({"dataset_key": None}, "sample table: choose the cell column"),
        ({"dataset_key": "cluster"}, "no key matches"),
    ],
)
def test_choices_that_cannot_work_are_explained(
    run: AnalysisRun, add: AddTable, options: dict[str, Any], message: str
) -> None:
    file = add("samples.csv", SAMPLES)
    with pytest.raises(ValueError, match=message):
        api.sample_metadata(run, samples=samples(file, **options))


def test_other_choices_that_cannot_work(run: AnalysisRun, add: AddTable) -> None:
    with pytest.raises(ValueError, match="choose a cell table, a sample table"):
        api.sample_metadata(run)
    with pytest.raises(KeyError, match=r"no table 'none\.csv'"):
        api.sample_metadata(run, samples=samples("none.csv"))
    rows = [(f"cell{i:05}", f"tag{i}") for i in range(1_001)]
    file = add("cells.csv", [["cell", "tag"], *rows])
    cells = api.CellTable(file=file, key="cell", sample_column="tag")
    with pytest.raises(ValueError, match="1,001 different values"):
        api.sample_metadata(run, cells=cells)


def test_numeric_sample_ids_match(tmp_path: Path) -> None:
    n = 6
    data = ad.AnnData(np.ones((n, 2), np.float32))
    data.obs["pool"] = np.array([1, 2, 1, 2, 3, 3])
    data.obs["score"] = np.linspace(0, 1, n)
    data.write_h5ad(tmp_path / "a.h5ad")
    run = api.create_run(tmp_path / "a.h5ad", "first", workspace=tmp_path)
    (tmp_path / "t.csv").write_text("pool,arm\n1,a\n2,b\n3,c\n")
    file = api.add_table(run, tmp_path / "t.csv")
    table = api.SampleTable(file=file, key="pool", dataset_key="pool")
    api.sample_metadata(run, samples=table)
    assert values(run.column(STEP, "arm")) == ["a", "b", "a", "b", "c", "c"]
    with pytest.raises(ValueError, match="measurements, not identifiers"):
        scores = table.model_copy(update={"dataset_key": "score"})
        api.sample_metadata(run, samples=scores)


@pytest.mark.parametrize(
    ("given", "categories"),
    [
        (["1", "2.5", "NA", "-3e2"], None),
        (["001", "002"], ["001", "002"]),
        (["20231105", "20231106"], ["20231105", "20231106"]),  # too long for float32
        (["None", "drug", ""], ["None", "drug"]),
        (["b", "a", "b"], ["b", "a"]),
        (["inf", "1"], ["inf", "1"]),
        (["", "NA"], []),
    ],
)
def test_values_keep_their_meaning(
    given: list[str], categories: list[str] | None
) -> None:
    found = typed(pd.Series(given, dtype=str), text=False)
    if categories is None:
        np.testing.assert_array_equal(found, [1, 2.5, np.nan, -300])
    else:
        assert isinstance(found, pd.Categorical)
        assert list(found.categories) == categories


def test_tables_are_read_as_spreadsheets_write_them(tmp_path: Path) -> None:
    file = tmp_path / "t.csv"
    file.write_bytes('\ufeffid, name\r\na1,"x, y"\r\n\r\n,\r\n'.encode())
    table = read_table(file)
    assert table.to_dict("list") == {"id": ["a1"], "name": ["x, y"]}


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("a,b\n", "at least one row"),
        ("a,a\n1,2", "repeats"),
        ("a,\n1,2", "column without a name"),
        ("a,b\n1,2\n1,2,3", "line 3 has 3 values; the header has 2"),
        ('a,b\n"1,2', "line 2"),
    ],
)
def test_malformed_tables_are_refused(text: str, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        check_table(text, "t.csv")


def test_other_encodings_are_refused(run: AnalysisRun, tmp_path: Path) -> None:
    (tmp_path / "latin.csv").write_bytes("sample,site\ns1,Orléans".encode("latin-1"))
    with pytest.raises(ValueError, match="not UTF-8"):
        api.add_table(run, tmp_path / "latin.csv")

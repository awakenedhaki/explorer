"""A run as a Python script that repeats it into a new run."""

from __future__ import annotations

import datetime as dt
import hashlib
from collections.abc import Callable, Iterator
from typing import Any

from pydantic import BaseModel

from tessellum import __version__
from tessellum.session import CellSet
from tessellum.workflow import api
from tessellum.workflow.registry import steps
from tessellum.workflow.run import TRANSFORM, AnalysisRun, StepRecord
from tessellum.workflow.step import MEMORY_BUDGET, Step

WIDTH = 88


def run_script(run: AnalysisRun) -> str:
    """Write a run as a Python script.

    The script makes a new run, so it cannot change this one. It has every step
    that is up to date, with every parameter and seed. Tables and region files
    are read from this run's folder; their checksums are in the script.

    Args:
        run: The run.

    Returns:
        The script.

    Raises:
        ValueError: If no step is up to date.
    """
    known = [step for step in steps().values() if step.name != "noop"]
    done = [step for step in known if run.status(step.name) == "done"]
    if not done:
        raise ValueError("no step of this run is up to date, so there is no script")
    stale = [step.title for step in known if run.status(step.name) == "stale"]
    records = {step.name: run.record(step.name) for step in done}
    sets = _CellSets()
    parts = [_step(run, step, records[step.name], sets) for step in done]
    files = _files(run, list(records.values()))
    versions = max(records.values(), key=lambda record: record.finished).versions
    lines = [
        *_docstring(run, stale),
        "",
        "import sys",
        "from pathlib import Path",
        "",
        "from tessellum.workflow import api",
        "",
        f"DATASET = Path({run.info.dataset_path!r})",
        f"CHECKSUM = {run.info.dataset_checksum!r}",
        "# The run that this script repeats. Its files are read from here.",
        f"ORIGINAL = Path({str(run.path.resolve())!r})",
        f"NEW_RUN = sys.argv[1] if len(sys.argv) > 1 else {_new_name(run.name)!r}",
        "",
        f"FILES = {_literal(files, 0, 8)}",
        f"VERSIONS = {_literal(versions, 0, 11)}",
        *sets.lines(),
        "",
        "",
        "def main() -> None:",
        "    api.check_files(ORIGINAL, FILES)",
        "    for difference in api.version_differences(VERSIONS):",
        '        print("Results may differ slightly:", difference)',
        "    run = api.create_run(",
        "        DATASET,",
        "        NEW_RUN,",
        "        workspace=ORIGINAL.parent.parent,",
        f"        table={run.info.dataset_table!r},",
        "        checksum=CHECKSUM,",
        "    )",
        *_comments(_reading(run)),
    ]
    for name in files:
        kind = "add_table" if name.startswith("tables/") else "add_regions"
        lines.append(f"    api.{kind}(run, ORIGINAL / {name!r})")
    for part in parts:
        lines += ["", *part]
    lines += [
        "",
        '    print("Done:", run.path)',
        "",
        "",
        "# Needed: the differential expression step starts processes of its own.",
        'if __name__ == "__main__":',
        "    main()",
    ]
    return "\n".join(lines) + "\n"


def _docstring(run: AnalysisRun, stale: list[str]) -> list[str]:
    now = dt.datetime.now(dt.UTC).strftime("%Y-%m-%d %H:%M UTC")
    lines = [
        f'"""Repeat the analysis run {run.name}, as a new run.',
        "",
        f"Written by tessellum {__version__} on {now}.",
        "",
        "    python THIS_FILE.py [name of the new run]",
        "",
        "Lines that start with '# >>>' are the same step in scanpy, for reading. They",
        "are not run.",
    ]
    if stale:
        lines += ["", "Left out, because they were out of date:"]
        lines += [f"- {title}" for title in stale]
    return [*lines, '"""']


def _new_name(name: str) -> str:
    return f"{name[:94]}-rerun"


def _files(run: AnalysisRun, records: list[StepRecord]) -> dict[str, str]:
    """Return the SHA-256 of each file that the steps read, by its path in the run."""
    used = {name for record in records for name in _named_files(record.parameters)}
    paths = [p for p in [*run.tables(), *run.region_files()] if p.name in used]
    return {
        path.relative_to(run.path).as_posix(): hashlib.sha256(
            path.read_bytes()
        ).hexdigest()
        for path in paths
    }


def _named_files(value: Any) -> Iterator[str]:
    if isinstance(value, dict):
        if isinstance(value.get("file"), str):
            yield value["file"]
        value = list(value.values())
    if isinstance(value, list):
        for item in value:
            yield from _named_files(item)


# Steps ------------------------------------------------------------------------


class _CellSets:
    """Sets of cells, which are long, as constants at the top of the script."""

    def __init__(self) -> None:
        self._sets: list[CellSet] = []

    def name(self, cells: CellSet) -> str:
        if cells not in self._sets:
            self._sets.append(cells)
        return f"CELLS_{self._sets.index(cells) + 1}"

    def lines(self) -> list[str]:
        if not self._sets:
            return []
        lines = [
            "",
            "# Selections made in the interface: one bit per cell, compressed.",
        ]
        for cells in self._sets:
            given = f"name={cells.name!r}, cells={cells.cells!r}"
            lines.append(f"{self.name(cells)} = api.CellSet({given})  # noqa: E501")
        return lines


def _step(
    run: AnalysisRun, step: Step, record: StepRecord, sets: _CellSets
) -> list[str]:
    params = step.params.model_validate(record.parameters)
    lines = [f"    print({step.title!r}, flush=True)"]
    if step.name in EQUIVALENTS:
        lines += _comments(EQUIVALENTS[step.name](run, params, record.seed))
    for name in record.inputs:
        if name.startswith(TRANSFORM):
            saved = run.transform(name.removeprefix(TRANSFORM))
            given: dict[str, Any] = {"sample": saved.sample, "origin": saved.origin}
            lines += _call("place_image", [repr(saved.name)], given, sets)
    seed = {"seed": record.seed} if step.random else {}
    memory = record.memory_budget_bytes
    if memory not in (None, MEMORY_BUDGET):
        # Only this call takes it. More memory can be needed for the step to run.
        given = {"params": params, **seed, "memory_budget_bytes": memory}
        return lines + _call("run_step", [repr(step.name)], given, sets)
    if step.name == "sample_metadata":
        return lines + _call(step.name, [], _fields(params), sets)
    name, given = step.name, {"params": params, **seed}
    if name in ("umap_a", "umap_b"):
        name, given = "umap", {"params": params, "label": name[-1], **seed}
    return lines + _call(name, [], given, sets)


def _call(
    function: str, first: list[str], given: dict[str, Any], sets: _CellSets
) -> list[str]:
    lines = [f"    api.{function}(", "        run,"]
    lines += [f"        {text}," for text in first]
    for name, value in given.items():
        lines.append(f"        {name}={_literal(value, 8, len(name) + 1, sets)},")
    return [*lines, "    )"]


def _fields(model: BaseModel) -> dict[str, Any]:
    return {name: getattr(model, name) for name in type(model).model_fields}


def _literal(value: Any, indent: int, used: int, sets: _CellSets | None = None) -> str:
    """Write a value as Python, over several lines when one is too long.

    Args:
        value: Parameters, or anything JSON can hold.
        indent: Spaces before the line it starts on.
        used: Characters before it on that line.
        sets: Where sets of cells are kept.

    Returns:
        An expression that gives an equal value.
    """
    if isinstance(value, CellSet) and sets is not None:
        return sets.name(value)
    if isinstance(value, BaseModel):
        opening, closing = f"api.{type(value).__name__}(", ")"
        items = [(f"{name}=", item) for name, item in _fields(value).items()]
    elif isinstance(value, dict):
        opening, closing = "{", "}"
        items = [(f"{key!r}: ", item) for key, item in value.items()]
    elif isinstance(value, list | tuple):
        opening, closing = ("[", "]") if isinstance(value, list) else ("(", ")")
        items = [("", item) for item in value]
    else:
        return repr(value)
    short = ", ".join(key + _literal(item, 0, 0, sets) for key, item in items)
    if isinstance(value, tuple) and len(value) == 1:
        short += ","
    one_line = opening + short + closing
    if "\n" not in one_line and indent + used + len(one_line) + 1 <= WIDTH:
        return one_line
    inside = indent + 4
    rows = [
        f"{' ' * inside}{key}{_literal(item, inside, len(key), sets)},"
        for key, item in items
    ]
    return "\n".join([opening, *rows, " " * indent + closing])


# The same in scanpy -----------------------------------------------------------


def _comments(lines: list[str]) -> list[str]:
    return [f"    # {line}" for line in lines]


def _code(function: str, *first: str, **given: Any) -> str:
    """Write a call as a comment that the tests can run."""
    options = [f"{name}={value!r}" for name, value in given.items()]
    return f">>> {function}({', '.join(['adata', *first, *options])})"


def _reading(run: AnalysisRun) -> list[str]:
    if run.info.dataset_path.endswith(".h5ad"):
        return [">>> adata = sc.read_h5ad(DATASET)"]
    return ["In scanpy, adata is the dataset as an AnnData object."]


def _metadata(run: AnalysisRun, params: Any, seed: int) -> list[str]:
    return ["In pandas: adata.obs.join(table, on=key), after checking the keys."]


def _regions(run: AnalysisRun, params: Any, seed: int) -> list[str]:
    return ["scanpy has no such step. Cells are placed in the outlines with shapely."]


def _qc(run: AnalysisRun, params: api.QcParams, seed: int) -> list[str]:
    lines = []
    if params.layer is not None:
        lines.append(f">>> adata.X = adata.layers[{params.layer!r}].copy()")
    genes = {"mt": "mitochondrial"}
    if params.ribosomal:
        genes["ribo"] = "ribosomal"
    lines += [
        f'>>> adata.var[{name!r}] = run.mask("qc", {column!r}, "var")'
        for name, column in genes.items()
    ]
    return [
        *lines,
        _code(
            "sc.pp.calculate_qc_metrics",
            qc_vars=list(genes),
            percent_top=None,
            inplace=True,
        ),
        "scanpy has no function for the thresholds. This keeps the cells that passed:",
        '>>> adata = adata[run.mask("qc", "qc_pass")].copy()',
        _code("sc.pp.filter_genes", min_cells=params.min_cells),
    ]


def _normalise(run: AnalysisRun, params: api.NormaliseParams, seed: int) -> list[str]:
    lines = [">>> adata.layers['counts'] = adata.X.copy()"]
    if params.method == "pearson_residuals":
        lines += [
            ">>> adata.layers['residuals'] = adata.X.toarray()",
            _code(
                "sc.experimental.pp.normalize_pearson_residuals",
                theta=params.theta,
                clip=params.clip,
                layer="residuals",
            ),
        ]
    return [
        *lines,
        _code("sc.pp.normalize_total", target_sum=params.target_sum),
        _code("sc.pp.log1p"),
    ]


def _features(run: AnalysisRun, params: api.FeaturesParams, seed: int) -> list[str]:
    chosen = {"n_top_genes": params.n_top_genes, "batch_key": params.batch_key}
    if params.flavour == "seurat":
        return [_code("sc.pp.highly_variable_genes", **chosen)]
    return [
        _code(
            "sc.experimental.pp.highly_variable_genes",
            flavor="pearson_residuals",
            **chosen,
            theta=params.theta,
            clip=params.clip,
            layer="counts",
        )
    ]


def _pca(run: AnalysisRun, params: api.PcaParams, seed: int) -> list[str]:
    options = {"n_comps": params.n_comps, "mask_var": "highly_variable"}
    if run.record("normalise").parameters["method"] == "pearson_residuals":
        return [_code("sc.pp.pca", **options, layer="residuals")]
    if not params.scale:
        return [_code("sc.pp.pca", **options)]
    return [
        ">>> adata.layers['scaled'] = adata.X.copy()",
        _code("sc.pp.scale", zero_center=False, layer="scaled"),
        _code("sc.pp.pca", **options, layer="scaled"),
    ]


def _neighbours(run: AnalysisRun, params: api.NeighboursParams, seed: int) -> list[str]:
    return [
        ">>> sc.settings.n_jobs = 1  # the graph depends on the number of threads",
        _code(
            "sc.pp.neighbors",
            n_neighbors=params.n_neighbors,
            n_pcs=params.n_pcs,
            use_rep="X_pca",
            metric=params.metric,
            random_state=seed,
        ),
    ]


def _umap(label: str) -> Callable[[AnalysisRun, Any, int], list[str]]:
    return lambda run, params, seed: [
        _code(
            "sc.tl.umap",
            "init_pos="
            + ("adata.obsm['X_pca'][:, :2]" if params.start == "pca" else "'spectral'"),
            min_dist=params.min_dist,
            spread=params.spread,
            random_state=seed,
            key_added=f"X_umap_{label}",
        )
    ]


def _clustering(run: AnalysisRun, params: api.ClusteringParams, seed: int) -> list[str]:
    if params.method == "louvain":
        return ["Done with igraph's community_multilevel; scanpy uses another program."]
    return [
        _code(
            "sc.tl.leiden",
            resolution=resolution,
            key_added=f"leiden_r{resolution:g}",
            flavor="igraph",
            n_iterations=params.n_iterations,
            directed=False,
            random_state=seed,
        )
        for resolution in params.resolutions
    ]


def _markers(run: AnalysisRun, params: Any, seed: int) -> list[str]:
    return ["scanpy has no such step. In R: scran::scoreMarkers. Effect sizes only."]


def _labels(run: AnalysisRun, params: api.LabelsManualParams, seed: int) -> list[str]:
    groups = params.groups
    if groups.column is None:
        return ["In pandas: adata.obs.loc[selected, 'cell_label'] = label"]
    return [f"In pandas: adata.obs[{groups.column!r}].map(labels), then selections."]


def _de(run: AnalysisRun, params: Any, seed: int) -> list[str]:
    return ["scanpy has no such step. Counts are summed by sample, for PyDESeq2."]


EQUIVALENTS: dict[str, Callable[[AnalysisRun, Any, int], list[str]]] = {
    "sample_metadata": _metadata,
    "regions": _regions,
    "qc": _qc,
    "normalise": _normalise,
    "features": _features,
    "pca": _pca,
    "neighbours": _neighbours,
    "umap_a": _umap("a"),
    "umap_b": _umap("b"),
    "clustering": _clustering,
    "markers": _markers,
    "labels_manual": _labels,
    "de": _de,
}
"""What each step is in scanpy, as lines of comment."""

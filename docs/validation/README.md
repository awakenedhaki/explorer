# Validation

Two parts: what the automated tests show, and what only a comparison with your own
analysis can show.

## Requirements and their tests

Every Must requirement of Phase 1B, and the tests that cover it.

| ID | Requirement | Tests |
| --- | --- | --- |
| WF-F1 | Quality control | `test_qc.py`: metrics against scanpy, thresholds against pandas |
| WF-F2 | Normalisation | `test_normalise.py`: both methods against scanpy |
| WF-F3 | Feature selection | `test_normalise.py`: both flavours, with and without batches, against scanpy |
| WF-F4 | PCA | `test_pca.py`: both kinds of values against scanpy |
| WF-F5 | UMAP | `test_umap.py`: graph and embedding against scanpy |
| WF-F6 | Clustering | `test_clustering.py`: Leiden against scanpy, Louvain against igraph, modularity and purity against bluster |
| WF-F7 | Cluster markers | `test_markers.py`: every pair and summary against scran; no p-values |
| WF-F8 | Manual labels | `test_labels.py` |
| WF-F10 | Differential expression | `test_de.py`: sums against pandas, results against PyDESeq2 |
| WF-F11 | Replicate rules | `test_de.py`: `test_replicate_rules` |
| WF-F12, F13 | P-value check and its wording | `test_de.py`: shapes, thresholds, caveat |
| WF-F15 | Sample metadata | `test_sample_metadata.py`: joins against pandas |
| WF-F16, F17, F18, F20 | Regions | `test_regions.py`: assignment against a brute-force check |
| WF-F21 | Matrix from another tool | `test_transforms.py` |
| WF-F24 | Background jobs | `test_workflow_jobs.py`, `e2e/workflow.spec.ts` |
| WF-F25 | Records | `test_workflow_run.py` |
| WF-F26, S10 | Script | `test_script.py`: a rerun in a new process, every output compared |
| WF-F29 | Python API | `test_workflow_jobs.py`; all tests above use it |
| S11, WF-N6 | Speed and memory | `benchmarks/run.py --workflow`, results below |

## Speed and memory

On the reference machine, a MacBook Pro with M1 Pro and 16 GB, 2026-12-25. Synthetic data
with 20,000 genes. Twelve steps, each in a process of its own; regions are not included.

| Step | 100,000 cells | | 1 million cells | |
| --- | ---: | ---: | ---: | ---: |
| Sample metadata | 2 s | 0.2 GiB | 2 s | 0.2 GiB |
| Quality control | 8 s | 0.9 GiB | 77 s | 2.2 GiB |
| Normalisation | 7 s | 0.9 GiB | 66 s | 1.5 GiB |
| Feature selection | 8 s | 1.0 GiB | 96 s | 1.5 GiB |
| Principal components | 13 s | 1.1 GiB | 119 s | 3.1 GiB |
| Neighbour graph | 10 s | 0.7 GiB | 73 s | 3.3 GiB |
| UMAP A | 63 s | 0.9 GiB | 545 s | 2.2 GiB |
| UMAP B | 64 s | 0.9 GiB | 585 s | 2.2 GiB |
| Clustering, 5 resolutions | 25 s | 0.7 GiB | 184 s | 4.5 GiB |
| Cluster markers | 98 s | 3.6 GiB | 135 s | 1.7 GiB |
| Cell labels | 2 s | 0.2 GiB | 3 s | 0.2 GiB |
| Differential expression | 66 s | 2.6 GiB | 161 s | 3.1 GiB |
| **Total, and peak** | **6.1 min** | **3.6 GiB** | **34.1 min** | **4.5 GiB** |
| Limit | 10 min | | none | 16 GB |

The 100,000 cells were read from an `.h5ad` file and the 1 million from a prepared store,
which is quicker to read by gene. That is why markers took less memory there.

At 1 million cells both UMAPs start from the principal components. scanpy's default start
needs about 9 GB there, more than the 4 GB a step plans for unless you allow it more.
Memory is resident memory, sampled 20 times a second, without what the system compressed.
The first few steps at 1 million cells ran while tests were running too, so they may be
a little faster than shown. The numbers are in `benchmarks/reports/2026-12-25.json`.

## Your data

Phase 1B is complete when the workflow has been run on one real single-cell dataset and
one real tissue microarray, and compared with your own R analysis. The automated tests
use synthetic data, so they cannot replace this. Copy [the form](template.md) for each.

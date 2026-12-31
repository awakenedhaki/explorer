# Troubleshooting

Tessellum's messages name the file and the problem. These are the questions that
come up most.

## The browser does not open

Copy the address from the terminal, including everything after `?token=`.

## The page says "Open Tessellum again from where you started it"

Each launch gives new access, so a bookmark or a tab from an earlier launch
stops working. Use the address from the current launch.

A reload keeps working when the page's address is on your own computer
(`localhost` or `127.0.0.1`). Behind a server's proxy, or at another computer's
address, a reload loses access: open the printed address, or the link that
brought you there, again.

## Colouring by a gene is slow

The file is probably stored cell by cell. Run `tessellum prepare` and open the
store it writes. `tessellum info` shows a note when this applies.

## A column is missing from the lists

`tessellum info` gives the reason beside the column. The usual one is more than
1,000 categories.

## Clusters appear as a colour scale

The column holds numbers. Convert it to a category and write the file again. In
Python:

```python
adata.obs["cluster"] = adata.obs["cluster"].astype(str).astype("category")
```

In R, use `factor()`; see [From R](from-r.md).

## "No main matrix X; choose a layer"

The file keeps its expression values only in layers. Choose an **Expression layer**, or
prepare the file with `--layer`. Files from anndataR need `x_mapping`; see
[From R](from-r.md#with-anndatar).

## The spatial view is empty or has one sample

Positions must be in `obsm["spatial"]`, and samples in a categorical column
named `library_id` or `sample`. See [Preparing data](preparing-data.md#anndata).

## The views are blank or slow to move

The views need WebGL 2. Check that hardware acceleration is on in the browser's
settings. For very large datasets, lower **Most points drawn at once**.

## Tessellum refuses a session

The session was made with another dataset, or the file has changed since. The
message shows both checksums.

# Preparing data

`tessellum prepare` writes a **prepared store**, a folder ending in
`.tessellum.zarr`, from any supported input. Matrices are usually stored cell by
cell, so reading one gene means scanning all of them. A prepared store is
arranged gene by gene.

```sh
tessellum prepare my_data.h5ad
tessellum prepare my_data.h5ad --layer normalised --out ~/stores/my_data.tessellum.zarr
```

| Option | What it does |
| --- | --- |
| `--out` | Where to write the store. By default, beside the input. |
| `--layer` | Store this layer instead of the main matrix. |
| `--table` | The SpatialData table to use, when there are several. |
| `--force` | Replace an existing prepared store. |

A prepared store holds **one** matrix, either the main one or the layer you
name. Prepare it from the values you want to see: log-normalised values are
usually easier to compare by colour than raw counts. The interface always names
the matrix that values come from.

The store is a copy, so it needs disk space of its own. Your input is only
read, and `prepare` refuses to write inside it or over it.

## What Tessellum reads

| Part of the file | Used for |
| --- | --- |
| `X`, `layers` | Gene expression |
| `obsm`, except `spatial` | Embeddings; the first two dimensions are drawn |
| `obs` | Cell columns to colour, group and summarise by |
| `var` names | Gene search |

### AnnData

`.h5ad` files and AnnData `.zarr` stores work as they are. For spatial data:

- Positions come from `obsm["spatial"]`.
- Samples come from the categorical column `library_id`, or else `sample`.
  Without either, all cells are treated as one sample.
- The tissue image comes from `uns["spatial"][<sample>]`, laid out as `scanpy`
  and `squidpy` do. The high-resolution image is shown first when there is one, and
  the others can be chosen if they have a scale factor. The sample names must match
  the entries of `uns["spatial"]`.

### SpatialData

Tessellum reads the store's table, and treats each region the table annotates as
a sample. Positions are the centres of the shapes, or the points, placed in the
`global` coordinate system. When the store has several tables, name one with
`--table`, unless one is called `table`.

A sample has every image in the coordinate system of its region, except those named
after another region. The one named after the region, such as `<region>_hires_image`,
is shown first, or else the first in the store. Images in 3D are left out. An image is shown
in colour when its channels are named `r`, `g` and `b`, or when it has three 8-bit
channels without names, or numbered from 0 or 1. Of any other image, such as one with fluorescent stains,
the first channel is shown in grey.
A prepared store keeps every channel, at its original values. Numbers with decimals
are kept in 16 bits: 65,536 even steps from the lowest to the highest value of each
channel. One extremely bright pixel makes these steps coarse for the rest of its
channel, so remove such pixels before preparing.

Stores prepared by version 0.2.0 still open, but hold images as 8-bit colours. To keep
all channels, prepare the dataset again: with **Prepare again** in the
[list of datasets](server.md#choosing-a-dataset), or with `tessellum prepare --force`.

### 10x Visium, Visium HD and Xenium

Give the output folder to `prepare`. This needs the `readers` extra; see
[Install](install.md#10x-output-folders).

```sh
tessellum prepare path/to/outs --out my_sample.tessellum.zarr
```

!!! note
    Reading these folders has not yet been tested on real 10x output. Check
    that the image and the cells line up before relying on it.

## Limits

- Categorical columns with more than 1,000 categories cannot be used.
- The matrix must be a dense, CSR or CSC matrix.
- Stores written by an older version may have to be prepared again. Tessellum
  says so when it opens one.

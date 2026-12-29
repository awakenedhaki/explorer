# Sessions and export

## Sessions

Tessellum saves your work about 5 seconds after each change: the views,
colouring, filters, current selection, saved sets and the layout of the window. The status
bar says when. It also keeps which image is on, and
the opacity and channel settings of every image. The next time you open the
same dataset it offers to restore them.

If you choose **Start fresh**, your next change replaces the saved session. To
keep a session, use **Download session** in the **File** menu first. **Open session** loads such a
file.

A session belongs to one dataset, recognised by its contents, so it still works
if the file is moved, and for both a file and the store prepared from it. A
session from another dataset is refused.

Sessions are kept in your user data directory, never beside your data:

| System | Folder |
| --- | --- |
| Linux | `~/.local/share/tessellum/sessions` |
| macOS | `~/Library/Application Support/tessellum/sessions` |
| Windows | `%LOCALAPPDATA%\tessellum\sessions` |

Set the environment variable `TESSELLUM_WORKSPACE` to use another folder in place
of `tessellum`.

## Exporting selections

In the **Cell sets** tab, the download button beside a set gives a CSV with one column, `cell_id`.
**Download all sets** gives one row per cell and a `TRUE` or `FALSE` column per
set, which joins back to your data:

```python
import pandas as pd

sets = pd.read_csv("annotations.csv", index_col="cell_id")
adata.obs = adata.obs.join(sets)
```

```r
sets <- read.csv("annotations.csv", row.names = "cell_id", check.names = FALSE)
colData(sce) <- cbind(colData(sce), sets[colnames(sce), , drop = FALSE])
```

Here `annotations.csv` stands for the downloaded file, which is named after your
dataset.

## Exporting figures

The image button in a view's header exports it with its title, legend and scale
bar, as it is currently framed and coloured.

- **PNG** at 1×, 2× or 4×. Use 4× for print.
- **SVG** has the text, legend and scale bar as editable shapes and the cells as
  an embedded image, so the file stays small however many cells there are.

With a tissue image on, the legend names it. For an image with channels, it lists each one
that is drawn, with its colour, the values drawn as black and at full brightness, and its
gamma.

Figures use the light or dark colours you see on screen.

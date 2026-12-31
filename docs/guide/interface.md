# The interface

## The window

| Part | What it holds |
| --- | --- |
| Menus | Every command, with its keyboard shortcut |
| Toolbar | Tools for selecting, what the centre shows, and what colours the cells |
| Left panel | **Project**: your analyses and what is in the dataset. **Workflow**: the steps. **Cell sets**: saved selections |
| Centre | **Map**: the two views. **Plots**: the results of the open step, or summaries of your selection. **Both**: side by side |
| Right panel | **Step**: the settings of the open step. **View**: how the views draw, with points, images, channels and the legend |
| Code | The script of the analysis. Closed at first |
| Status bar | Whether the analysis engine answers, what is running, and whether your changes are saved |

Drag the edge of a panel to resize it, or go to the edge with Tab and use the arrow keys;
Home and End go to the limits. The buttons at the ends of the toolbar, and the **View** menu,
hide and show the panels. **View** also has the light and dark themes; the system's is used until
you choose one. The layout is saved with [your session](sessions-export.md).

**Plots** follows the left panel. With **Cell sets** open, it shows
[summaries](selections.md#summaries) of your selection. Otherwise it shows the step that is
open in the [workflow](workflow/index.md), or the summaries if none is.

**Help > Keyboard shortcuts** lists the keys. In the menus, the left and right arrows go from
one to the next.

## The two views

**Embedding** shows one embedding, chosen from the list in its header.
**Spatial** shows one sample's cells where they lie in the tissue, over the
tissue image if there is one, with a scale bar. The scale bar is in micrometres
when the file says how large a unit is, and in the file's own units otherwise.

- Drag to pan and scroll to zoom.
- Hover over a cell for its name, its index and the value it is coloured by.
- The header buttons reset the view, export it as a figure, or let it fill the
  screen.

Both views share the same colours, filters and selection.

When a step that you started is done, the map shows what it made: the layout of a
UMAP, the clusters at the resolution that their report has open under **Look closer
at**, or the cell labels. If you choose another embedding or other colours while it
runs, your choice stays.

## Colouring

In the toolbar, **Colour by** uses any column of the file, and **Gene** finds
genes by symbol or identifier. It shows the gene that colours the map, also when you
chose it in a table. If the file has layers, **Expression layer** chooses which one gene
values come from.

The list of embeddings says where each one is from: the file, or this analysis.

### Categories

The legend lists each category with its number of cells. Untick one to hide its
cells: hidden cells are neither drawn nor selected. A warning appears when there
are more categories than distinct colours.

### Genes and numbers

The colour scale runs from the lowest value to the 99th percentile, so a few
extreme cells do not wash out the rest. Values above the maximum take the top
colour, and the legend then marks the maximum with ≥. You can type another
minimum or maximum, choose another colour map, and turn off the grey used for
zeros.

Cells with higher values are drawn on top. This makes a rare signal visible, but
it can also make a gene look more widespread than it is. Check with the
**Expression** summary under **Plots**, with **Cell sets** open, which counts every cell.

## Points and images

These are in the **View** tab of the right panel, with the legend.

**Point size** and **Opacity** apply to both views. Each tissue image of the sample has
a switch. One image is on at a time, so turning one on turns the other off, and turning it
off leaves only the cells. The slider fades the image that is on. Each image keeps its own
settings while it is off, and the view does not move. An image that you added has to be
placed on the sample first.

Click the spatial view, or go to it with Tab, and press `I` to go back and forth between
two images.

**Cells in the spatial view** shows the cells in their colours, all in one neutral colour,
or not at all, to see the tissue under them. The embedding keeps its colours. In the
neutral colour, cells that are not selected are still fainter. Hidden cells still count in
summaries, and drawing a selection still selects them.

The channels, colours and stains of an image have [a page of their own](images.md).

## Large datasets

A view draws at most 2 million points at once. Above that it draws a random
sample of the cells while you are zoomed out, and every cell in view once you
zoom in far enough. A label in the corner says which: "Showing 2,000,000 of
5,000,000 cells", or "Showing every cell in view".

The sample is the same each time. Only the drawing is reduced: selections,
summaries and exported figures use every cell. For datasets of over 1 million
cells, **Most points drawn at once** changes the limit.

Speed and memory are measured up to 1 million cells, on a laptop with 16 GB of
memory. Larger datasets should open, but have not been measured.

# The interface

Controls are on the left, the two views in the middle and summaries on the
right. Both side panels collapse. Light or dark follows your system setting.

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

## Colouring

**Colour by cell column** uses any column of the file. **Colour by gene** finds
genes by symbol or identifier. If the file has layers, **Expression layer**
chooses which one gene values come from.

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
**Expression** tab, which counts every cell.

## Points and images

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

### Channels

An image with several stains lists its channels below the switches. For each one:

- The checkbox shows or hides it. At most 8 channels are shown at once. The keys 1 to 8 do
  the same when the spatial view has the focus.
- **Solo** shows that channel alone. Choose it again to go back to what was shown.
- The slider sets the values drawn as black and at full brightness. The histogram above it
  counts pixels on a logarithmic height. Type exact values in the fields below it.
- **Gamma** below 1 brings out faint signal, and above 1 holds it back. The brightness is
  then no longer in proportion to the signal.
- **Auto** goes back to the automatic range and to gamma 1.
- The coloured square opens its colour: presets, a wheel with a brightness, and a field for a
  hex code such as `#0080FF` or `08F`. On the wheel, the left and right arrow keys change the
  hue, and up and down the saturation. Hold Shift for smaller steps.

**Palette** gives all channels a colour at once. By default, the first four channels are shown
in colours chosen for colour blindness. Further channels start hidden and take the same
colours in turn. **Classic** is the usual blue, green, red and white, where red and green look
alike to many people.

A note names two channels whose colours are hard to tell apart. It compares plain colours at
full brightness, and dim signal is harder to tell apart. With three or four channels, some
overlaps look like another colour: blue and yellow together are white. To be sure which
channel you see, use **Solo**, which shows one alone in grey.

These settings change what you see, and never the data or a result.

The automatic range is the same for all samples that have the image, so that their
brightness can be compared. **Range for each sample** gives each its own, which can bring
out a faint sample but makes that comparison wrong.

The four stains of Xenium's cell segmentation are named by what they are for: nuclear,
boundary, interior RNA and interior protein. Some channels mix several markers. Their
signal does not say which marker is present.

### Stains

A colour image, such as an H&E, can be split into its stains. Separated stains are for looking
at, **not for measuring**, and DAB least of all: its colour is not in proportion to the amount
of protein.

- **Image type** says which stains the image has: H&E, H-DAB, or fluorescence, which has none
  to separate. An image starts as H&E, so correct this for another. It changes only the display.
- **Show** chooses the original, one stain, or the residual. The keys 1 to 4 do the same when
  the view has the focus.
- The residual is what the two stains do not explain, such as pigment, folds or a wrong image
  type. It should be nearly white.
- The slider sets the optical densities drawn as white and in full colour. It starts from 0 to 1
  for every stain and image, so a faint stain looks faint. Its colour and gamma work as for
  channels, and **Reset** undoes all three. Black gives a picture in grey.

The colours of each stain are typical ones. Your scanner and stains differ from them, so a
little of one stain can show in the view of another. Zoom in to judge a stain: when zoomed out,
the pixels are averages, and separating an average is not quite the same.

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

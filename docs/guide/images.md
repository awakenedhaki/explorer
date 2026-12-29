# Images, channels and stains

Turn on an image under [Points and images](interface.md#points-and-images). Its channels or
stains are then listed below the switches. The same settings are beside an image that you
[place by landmarks](workflow/regions.md).

These settings change what you see, and never the data or a result.

## Channels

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

The automatic range is the same for all samples that have the image, so that their
brightness can be compared. **Range for each sample** gives each its own, which can bring
out a faint sample but makes that comparison wrong.

The four stains of Xenium's cell segmentation are named by what they are for: nuclear,
boundary, interior RNA and interior protein. Some channels mix several markers. Their
signal does not say which marker is present.

## Stains

A colour image, such as an H&E, can be split into its stains. Separated stains are for looking
at, **not for measuring**, and DAB least of all: its colour is not in proportion to the amount
of protein.

- **Image type** says which stains the image has: H&E, H-DAB, other brightfield, or fluorescence,
  which has none to separate. An image starts as H&E, so correct this for another. It changes
  only the display.
- **Show** chooses the original, one stain, or the residual. The keys 1 to 4 do the same when
  the view has the focus. With three stains there is no residual.
- The residual is what the two stains do not explain, such as pigment, folds or a wrong image
  type. It should be nearly white.
- The slider sets the optical densities drawn as white and in full colour. It starts from 0 to 1
  for every stain and image, so a faint stain looks faint. Its colour and gamma work as for
  channels, and **Reset** undoes all three. Black gives a picture in grey.

Zoom in to judge a stain: when zoomed out,
the pixels are averages, and separating an average is not quite the same.

### Set the stain colours from the image

The colours of each stain start as typical ones. Your scanner and stains differ from them, so a
little of one stain can show in the view of another. Open **Stain colours** to fit them:

1. Beside **Background**, choose **Set from the image**. Drag a small box over an area without
   tissue. Do this first, because the stains are measured against it.
2. Beside a stain, choose **Set from the image**. Drag a small box where that stain is strong
   and alone, such as a nucleus for hematoxylin. Zoom in first, so that nothing else is in it.
3. Do the same for the other stain, then look at each stain and at the residual.

The view goes to the original while you draw, and Escape stops. A box is read at full
resolution, and may cover up to 1,000 by 1,000 pixels. The app takes the median of its pixels,
so a few specks do not matter. A box with almost no colour is refused, and the reason is shown.

You can also type the numbers, for example to use the same ones as in another program. They are
the optical density of the stain in red, green and blue. Only their proportions count. **Reset**
goes back to the typical colour. The settings belong to the image name, so all samples with an
image of that name share them.

A note appears when two stains are less than 15 degrees apart. Their colours are then so alike
that a small difference in colour, or noise, moves a lot from one stain to the other.

### Other stains

Choose **Other brightfield** and name the two or three stains of your slide. Hematoxylin, eosin
and DAB have their typical colours already. Set each of the others from the image, or type it.
The stains can be chosen under **Show** once all of them have a colour.

## What not to conclude

- **No amounts.** A darker stain is not a measured amount, and there is no threshold here for
  positive cells.
- **No comparison between slides by eye alone.** Staining time and scanners differ from slide to
  slide, also with the same settings here.
- **A stain in the wrong place may be the other one.** Where one stain is very dark, a little of
  it can show in the view of the other. Check with the original.
- **An empty residual does not prove the colours are right.** It says that the two stains can
  explain the picture, not that each is what its name says. With three stains, there is no
  residual to warn you.

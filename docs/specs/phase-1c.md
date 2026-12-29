# Phase 1C: image channels and stains

Draft for the owner's review, 2026-12-27. Nothing here is built.

## Context for every Phase 1C step

Phase 1C makes the tissue image something the user can read, not only a backdrop. Fluorescence channels can be shown, coloured and given a display range one by one. Brightfield images can be split into their stains. It adds no analysis: nothing here changes a result, a run or the source.

### Two words with two meanings

- **Threshold.** Here it means a display range: values at or below the minimum are drawn black, and values at or above the maximum at full brightness. Calling pixels positive above a value is an analysis, and is out of scope (see the end).
- **Deconvolution.** Colour deconvolution splits a stained image into its stains. In spatial transcriptomics the word usually means estimating the cell types in a spot, which the requirements leave out. The interface, the code and the guide therefore say **stain separation**.

### What was decided

| Topic | Decision |
| --- | --- |
| Colours | Any colour per channel, by hex code or colour wheel, with presets friendly to colour blindness (owner, 2026-12-27) |
| Colour wheel | May be a non-Carbon control, because Carbon has none. The exception covers the wheel only (owner, 2026-12-27) |
| Release | Part of version 1.0.0; the release step P3-07 waits for P1C-01 to P1C-08 (owner, 2026-12-27) |
| Registration | Channel and stain views work while landmarks are placed (owner, 2026-12-27) |
| Landmarks | Can be exported to a file and shared with other users (owner, 2026-12-27) |
| Images shown | Each image has its own switch, and at most one is on at a time. Two images drawn together cannot be read, in the owner's experience with 10x's viewer (owner, 2026-12-27) |
| Disk space and remote speed | Every channel is kept, and lossless tiles may be slower over a remote connection (owner, 2026-12-27) |
| Stain views | One stain at a time or the residual, for H&E and IHC, whatever the platform (owner, 2026-12-27) |

Everything else in this file is a proposal until the owner accepts it.

### What is there today

- `to_rgb8` turns every image into 8-bit RGB. `prepare` and `add_image` both store the result, so the other channels and the original values are lost.
- An array with four channels is taken for RGB with transparency. Channels 1 to 3 become red, green and blue, and the fourth is dropped. The user guide says the first is shown in grey. A Xenium output with the cell segmentation stains has four channels; this was seen on a synthetic image, not on a real one.
- Tiles are JPEG at quality 90. On a synthetic H&E tile, that moved the separated stains by 0.05 to 0.06 optical density on average and by up to 0.3 at the 99th percentile, where the stains themselves were 0.4 to 0.7.
- Affine registration is there since P1B-13: landmarks, or an imported matrix. The image being placed is drawn by the same code as the one under the cells, but has no controls of its own. Only one image is drawn under the cells, chosen from a list, with one switch for whichever it is.
- A sample has one image. A SpatialData store with several images shows none, unless one is named after the region.

### Rules

- Display settings never change stored pixels or results. No workflow step reads them.
- Separated stains are for looking at. They are not measurements, least of all DAB, and the interface says so.
- Pixel values in the interface are those of the source file.

## Data model

An image is stored with its own channels and values. How it is drawn is decided in the browser.

```python
@dataclass(frozen=True)
class Channel:
    name: str                       # from the file, or "Channel 1"
    limits: tuple[float, float]     # lowest and highest value
    auto: tuple[float, float]       # 0.5th and 99.5th percentiles above the lowest value, or the limits
    histogram: list[int]            # 256 bins from lowest to highest

@dataclass(frozen=True)
class SampleImage:                  # changes to the existing class
    levels: list[ImageLevel]        # read() gives (h, w, c) in the stored type
    to_sample: np.ndarray
    name: str
    channels: list[Channel]
    kind: Literal["colour", "channels"]
    scaling: list[tuple[float, float]] | None   # per channel: value = stored * scale + offset
```

- `uint8` and `uint16` are stored unchanged. Any other type is stored as `uint16`, with a linear scaling recorded for each channel, so that the interface can show the source's values and a bright channel takes no detail from a faint one. The colours of a colour image share one scaling.
- The percentiles and the histogram come from the coarsest level. The percentiles leave out the pixels of the lowest value, which is what scanners fill the empty part of an image with (owner, 2026-12-28).

### Colour image or channels

| Source | Colour when | Otherwise |
| --- | --- | --- |
| TIFF | The samples of a pixel are an axis of their own (`S`) and there are 3 or 4. Planes of axis `C` too, if named red, green and blue, or if there are three unnamed `uint8` ones (owner, 2026-12-27) | Every plane of axis `C` is a channel |
| SpatialData | Channels are named `r`, `g`, `b` (and `a`), or there are three unnamed `uint8` channels | Every channel is a channel |
| AnnData `uns["spatial"]` | There are 3 or 4 channels, as scanpy writes them | One grey channel |

Names that only count the planes from 0 or 1, such as `0`, `1`, `2` or `Channel 1` to `Channel 3`, count as unnamed here. Other numbers, such as the wavelengths `488`, `561` and `640`, are names. Every name in the source is kept, and only an empty one becomes `Channel 1` and so on. Three stains in 8 bits without names are therefore still taken for a colour image. Transparency is dropped only from a colour image. Names come from the OME metadata or the SpatialData channel coordinate.

### Display settings

Kept in the session, per image name and not per sample, so that samples are compared at the same settings.

```python
class ChannelDisplay(_Strict):
    visible: bool
    colour: str                     # "#RRGGBB"
    range: tuple[Finite, Finite] | None   # None: automatic
    gamma: float                    # 0.1 to 5; 1 is linear

class ImageDisplay(_Strict):
    image_type: Literal["fluorescence", "h&e", "h-dab", "other"]
    channels: dict[str, ChannelDisplay]
    view: Literal["original", "stain-1", "stain-2", "stain-3", "residual"]
    stains: list[Stain]             # name, vector, display; 2 or 3
    background: tuple[int, int, int]
```

These are new fields with defaults, so sessions saved earlier still open.

## Steps

Each step is one branch and one pull request. Steps run in order, except P1C-08, which needs none of the others. They can run in parallel with P3-04 to P3-06, which touch other files for the most part, and all are merged before P3-07.

### P1C-01 Four-channel images

Branch `p1c/01-four-channels`. Depends on nothing. Covers IM-F1.

**Goal.** No image is shown in false colour.

**Build.**

- `to_rgb8` and `_Plane` use the rules under "Colour image or channels". Until P1C-02, an image with channels shows the first in grey, as the guide says.
- An added image or prepared store made earlier keeps its colours. The changelog says to add or prepare such images again.

**Tests.** Four `C` planes give grey from the first. RGB with transparency gives RGB, from a TIFF, SpatialData and AnnData. The Visium-like fixture is unchanged.

**Done when.** A synthetic four-channel OME-TIFF and SpatialData image show the first channel in grey.

### P1C-02 Channels in the store (high-risk)

Branch `p1c/02-channel-store`. Depends on P1C-01. Covers IM-F2, IM-F3, IM-N1, IM-N2.

**Goal.** Every channel is kept at its original values, and every image of a sample can be chosen.

**Build.**

- `images.py`: the data model above. `halve` keeps the type and the number of channels.
- `prepare` and `add_image` write it, still reading a band at a time. The chunk is one tile of one channel, so that a hidden channel is never read.
- The store schema becomes version 3. Version 2 is still read, as a colour image. If its `cutoffs` show that the source had more than 8 bits, the interface says to prepare it again to adjust channels.
- `Dataset.images(sample)` lists the images of a sample. The default stays the one chosen today; with several and no match by name, it is the first. The list in `ImageControls` has them all, until P1C-04 replaces it with switches.
- The Xenium folder of several OME-TIFF files, one per channel, opens as one image when any of its files is added.
- `GET /api/images/{sample}/info` gains the channels, the kind and the name. The JPEG route stays for colour images.

**Tests.** Level 0 equals the source exactly, for 8-bit, 16-bit and floating-point images with 1, 3, 4 and 6 channels. Percentiles and histograms equal numpy's on the coarsest level. A version 2 store opens. Two images in a SpatialData store are both listed. S7 still passes. Peak memory while adding a large four-channel image is reported.

**Done when.** The values served equal those of the source for every channel, and version 2 stores still open.

**As built.**

- Split in two, because it passed 600 lines. This branch keeps the channels. `p1c/02b-image-choice` adds `Dataset.images(sample)` and the list of images (IM-F3). The manifest already holds a list of images per sample, so that the store's version does not change again.
- Which images a sample has: those in the coordinate system that its region is shown in, except those named after another region. An image that several samples share is stored once. 3D images are left out. Of AnnData, those of `uns["spatial"]` that have a scale factor.
- `GET /api/images/{sample}/info` and its tiles take `?name=`; the sample's own description lists the names. A region file can count in the pixels of any of the images.
- The red, green and blue of a colour image share a chunk, because they are always read together.
- `limits` is of the coarsest level, like the percentiles and the histogram. Averaging lowers the brightest pixels, so the finest level can hold higher values. On the Xenium example, 11,070 in the source is 9,589 there.
- Whole numbers that span no more than 16 bits are stored exactly. Other values are within half a step of their channel's scaling, so one extreme pixel still costs the rest of its channel detail. Missing values become the lowest.
- **Prepare again** in the list of datasets replaces the copy in the workspace. The dataset then has a new id, so that the browser does not show tiles it kept.
- An image that lacks some of its files is refused, if they hold what is read: every channel of the first depth and time. So is one with fewer planes than it describes, or in a file that is cut short. `tifffile` fills these with zeros, or with what lies after them, and at most logs it.
- Of a set of files that hold an image each, the image in the named file is added.
- A file is refused, with what to do, when channels would be lost: pages that are not labelled as channels, depths or times; several channels that are each a colour image; one file of a set that another file describes (`BinaryOnly`). Of depths and times the first is taken.
- `info` has no new field for the name: `source` is the name.
- Peak memory while adding a four-channel, 16-bit image of 20,000 by 16,000 pixels (2.4 GiB): 0.40 GiB, of which 0.20 GiB before it started.
- Checked on the Xenium example output of 10x Genomics (`Xenium_Prime_MultiCellSeg_Mouse_Ileum_tiny`, 11.9 MB, SHA-256 in `benchmarks/public_images.json`): all four channels equal the source.
- When the two percentiles are equal, as in a channel of only two values, `auto` is the limits. It is empty only for a channel of one value, which is drawn at 0. P1C-03 must not divide by it.
- In an image that is nearly all empty, such as that example, the 99.5th percentile of all pixels is 2 of 9,589, so the automatic range was far too narrow. Settled in P1C-04.

### P1C-03 Drawing channels on the graphics card (high-risk)

Branch `p1c/03-channel-layer`. Depends on P1C-02. Covers IM-F4, IM-N3, IM-N4.

**Goal.** Channels are combined in the browser, so a slider moves the picture at once.

**Build.**

- Prototype first, in the same branch, and stop to report if it fails: one deck.gl 9 layer that samples several `r16uint` textures and draws them through the affine.
- `GET /api/images/{sample}/raw/{level}/{col}/{row}?channel=N`, and the same for the images of a run. The body is the stored values as in `binary.py`, which learns `uint8` and `uint16`. Tiles are compressed with gzip when that makes them smaller.
- `views/channelLayer.ts`: a `TileLayer` with the tileset of `imageLayer.ts`. For each visible channel, with value `v`:

  ```text
  t      = clamp((v - min) / (max - min), 0, 1) ^ gamma
  pixel  = clamp(sum over channels of t * colour, 0, 1)
  ```

- Integer textures cannot be smoothed by the graphics card. The shader takes the nearest pixel.
- At most 8 channels are drawn at once. An image may have more.
- Only visible channels are fetched. Changing a colour, range or gamma fetches nothing.
- Exported figures use the same layer, and so does the landmark tool.

**If the prototype fails.** `@hms-dbmi/viv` draws such images with deck.gl. It must accept this project's exact deck.gl version, so check that before choosing it, and ask the owner.

**Tests.** Vitest for the arithmetic. Playwright: pixels of a drawn fixture equal the formula computed in Python, to 2 of 255. Moving a slider makes no request. The alignment test of P1-12 passes for the new layer.

**Done when.** The pixel test passes, and changing a range on four full-screen channels keeps the 30 frames per second of S2 on the reference laptop.

**As built.**

- The prototype worked, so `viv` was not needed. `views/channelTile.ts` is a `BitmapLayer` with its own shader, and one integer texture per channel.
- Drawn pixels are within 0.5 of 255 of the formula in Python, for a rotated image of four channels, at 16 bits and with a scaling. Pixels on the edge of a tile are left out, because the layer smooths them.
- Four channels with their ranges changed every frame, under 1 million cells, on an Apple M1 Pro: 59 frames per second at 864 by 804 pixels, and 58 at 2,304 by 1,808 (a Retina screen). `BENCH=1 npx playwright test bench.spec.ts` repeats the first.
- Mean size of a tile of 256 by 256 pixels, on made-up stains with camera noise. One raw tile is sent for each visible channel:

  | Image | Raw, 16 bits | Raw, 8 bits | JPEG |
  | --- | --- | --- | --- |
  | Sparse nuclei, dark background | 57 KB | 13 KB | 4 KB |
  | Dense and bright | 112 KB | 41 KB | 9 KB |

- Settings are in `state/channels.ts`, by image name and channel name. Without any, the first channel is shown in grey over its automatic range, or over its limits if that range has no width. There are no controls until P1C-04, and nothing is saved.
- If `max` is not above `min`, values above it are drawn at full brightness and the others at 0.
- Colour images are still drawn from JPEG tiles.
- The browser keeps the last 512 tiles of each image, so showing a channel again usually needs no request.

### P1C-04 Channel panel

Branch `p1c/04-channel-panel`. Depends on P1C-03. Covers IM-F5 to IM-F8, IM-F18 and IM-F19, and IM-F17 for channels.

**Goal.** A user can bring out a stain and judge a segmentation by it.

**Build.**

- An **Images** section in the View tab, with a switch for each image of the sample, such as the fluorescence image and an H&E:
  - Turning one on turns off the one that was on. Turning that one off leaves no image, only the cells.
  - The camera does not move, so a user can go back and forth between two images to compare them. The key `I` goes to the image shown before.
  - Each image keeps its own settings and opacity while it is off. An image that is off is not fetched.
  - An added image that has not been placed on the sample is listed, but cannot be turned on. It says why.
- Below it, for the image that is on, a row per channel:
  - **Show**, and **Solo**, which shows that channel alone in grey. Solo again restores what was shown.
  - **Minimum and maximum**: a range slider under the histogram, with typed values. The histogram has a logarithmic height.
  - **Gamma**, and **Auto**, which goes back to the automatic range and gamma 1.
- The automatic range is shared by all samples that have the image: the lowest of their low values to the highest of their high ones. A switch, **Range for each sample**, turns this off and warns that samples can then not be compared by brightness.
- The Xenium cell segmentation stains are labelled by purpose, with the stain names below: Nuclear (DAPI), Boundary (ATP1A1/E-cadherin/CD45), Interior RNA (18S), Interior protein (alphaSMA/vimentin). Any other image shows the names in its file.
- A note on channels that mix markers: the signal does not say which marker is present.
- **Cells**: in their colours, in one neutral colour, or hidden. This is also useful for stains.
- Keys 1 to 8 show and hide channels when the spatial view has the focus.
- While landmarks are placed, the image being placed has the same controls in its own pane, and the image under the cells keeps its own. So a user can match one channel with another. Settings are kept by image name, so they stay when the image is placed. The number keys act on the pane that has the focus.
- Settings are saved in the session, with which image is on. Today it does not keep that for an added image. A figure's legend names the image and lists each visible channel with its colour, range and gamma.

**Tests.** Playwright: with two images, turning one on turns the other off, both can be off, and the camera and each image's settings stay; an image that is off makes no request. Each control, by mouse and by keyboard; a session round trip; the shared range over two samples; the legend of an exported figure; a channel hidden in the landmark pane, with landmarks and residuals unchanged. Axe finds no fault in the panel.

**Done when.** The tests pass, with screenshots of a four-channel image in light and dark.

**As built.**

- Split in four, because it passes 600 lines: `p1c/04a-automatic-range`, `p1c/04b-image-switches`, `p1c/04c-channel-panel`, then `p1c/04-channel-panel` for the session, the figure legend, the landmark pane and the cells.
- The automatic range leaves out the pixels of a channel's lowest value. In the Xenium example, 99% of the pixels are empty, and the top of the nuclei's range went from 2 to 8,855, of 9,589. A made-up dense tissue kept its ranges. The 99.9th percentile of all pixels still washed the Xenium stains out, and leaving out the commonest of 256 levels turned 32 to 70% of the dense tissue black.
- The range is kept with the image, so one prepared or added since P1C-02 must be prepared or added again. No release has written them.
- `GET /api/image-ranges/{name}` gives the range that the samples share. It reads after the image is shown, and until then a sample uses its own. For a dataset that is not prepared, it opens the image of every sample.
- An added image lies on one sample, so it shares no range.
- All channels were grey until P1C-05.
- The Xenium names are used only when an image has all four stains, in any order of the markers.
- Each image has its own opacity.
- The session keeps only the settings that were changed, by image name and channel name; null is the default. So a default that changes later, such as the colours of P1C-05, also reaches old sessions. `ImageDisplay` has `solo`, `per_sample` and `opacity` too. The fields for stains come with P1C-06.
- An added image and one of the dataset with the same name share their settings, because these are kept by name.
- The neutral colour is `#8D8D8D`, at least 3 to 1 against black and white. It applies to the spatial view and its figures, and keeps the opacity that shows the selection.
- In the landmark pane, a **Channels** button opens the controls above the image, over at most half of the pane.
- The Images section is in the View tab, with the channels. The switches are also with the images of a run, to check one that was placed.

### P1C-05 Channel colours

Branch `p1c/05-channel-colours`. Depends on P1C-04. Covers IM-F9 to IM-F11.

**Goal.** Any colour for a channel, and good ones without effort.

**Build.**

- A swatch on each row opens a panel with the preset colours, a colour wheel (hue and saturation), a brightness slider and a hex field. All agree at all times, and the image follows.
- The hex field takes `#0080FF`, `0080FF` or `08F`. Anything else keeps the last colour and says what is wrong.
- `components/ColourWheel.tsx` is written here, with a CSS gradient and no new dependency. The arrow keys move hue and saturation, the focus is visible, and the value is read out as a hex code. Clicking works as well as dragging.
- `CLAUDE.md` gains the exception to the rule on Carbon, in this pull request.
- A **Palette** menu recolours all channels. Changing one colour afterwards shows **Custom**.

| Palette | Colours, in channel order | Lowest difference |
| --- | --- | --- |
| Two channels | `#0080FF`, `#FF7F00` | 56 |
| Two channels, magenta and green | `#FF00FF`, `#00FF00` | 62 |
| Three channels | `#0060FF`, `#D06000`, `#FFFFFF` | 39 |
| Four channels | `#0060FF`, `#00FFFF`, `#D06060`, `#FFFF00` | 31 |
| Classic, not friendly to colour blindness | `#0000FF`, `#00FF00`, `#FF0000`, `#FFFFFF` | 19 |

The last column is the CIEDE2000 difference between the two most similar colours, in the worst of normal vision and simulated protanopia, deuteranopia and tritanopia (Machado 2009, full severity). It is for plain colours at full brightness. Dim signal is harder to tell apart.

- The default is the friendly palette for the number of channels. Beyond four, channels start hidden and take the colours in turn.
- With three or four channels, some overlaps look like another channel: blue and yellow together are white. The guide says so, and recommends Solo.
- A note appears when two visible colours differ by less than 20 on the same measure. It suggests a palette and never blocks. The limit is provisional.
- Stains use the same control from P1C-06.

**Tests.** Vitest: hex parsing; conversion from wheel to hex and back; the differences in the table, against values from scikit-image. Playwright: the wheel by keyboard only; the note appears for red and green and not for the four-channel palette.

**Done when.** The tests pass, and the owner has looked at the presets on the public Xenium image.

**As built.**

- Up to four channels are shown at first, where P1C-04 showed one. An image with one channel stays grey.
- A palette with fewer colours than the image has channels gives them in turn. The note then says so if two that are shown get the same one. It names a palette only when that palette helps.
- `lib/colour.ts` has the conversions and the difference. Its values agree with scikit-image to 0.01.
- The picker opens in the row rather than over the page. While it is open, the note is below it, so that it does not move the wheel under the pointer.
- Carbon's slider reports values that were set elsewhere, one render late. Two of these in quick succession made it and the panel answer each other without end, and the page went blank. `components/SettledSlider.tsx` prevents this, also for point size and opacity.
- Split in three, because it passes 600 lines: `p1c/05a-settled-sliders`, `p1c/05b-palettes`, then `p1c/05-channel-colours` for the picker and the wheel.

### P1C-06 Stain separation (high-risk)

Branch `p1c/06-stain-views`. Depends on P1C-05. Covers IM-F12 to IM-F14, and IM-F17 for stains.

**Goal.** See hematoxylin, eosin, DAB or the residual alone.

**Build.**

- **Image type**: fluorescence, H&E or H-DAB. Other brightfield comes with P1C-07, where its stains are named (owner, 2026-12-28). An image with channels is always fluorescence. A colour image starts as H&E, and the user corrects it. Changing the type changes only the display.
- **View**: Original, each stain by name, and Residual. Keys 1 to 4 choose them, as in QuPath.
- `data/stains.py` is the reference, and the shader does the same. For a pixel `I` and background `B`:

  ```text
  OD = -log10(max(I, 1) / B)          per colour
  C  = OD * inverse(M)                rows of M are the stains, of length 1
  ```

  With two stains, the third row of `M` is their cross product, of length 1, and its amount is the residual. With three stains there is no residual view.

- Starting vectors, from Ruifrok and Johnston, scaled to length 1. The background starts at 255, 255, 255.

  | Stain | Red | Green | Blue |
  | --- | --- | --- | --- |
  | Hematoxylin | 0.65 | 0.70 | 0.29 |
  | Eosin | 0.07 | 0.99 | 0.11 |
  | DAB | 0.27 | 0.57 | 0.78 |

- A stain is drawn on white, in its own colour `10^-vector`, or in any colour from P1C-05, or in grey. Its gamma works as for channels. Its range starts from 0 to 1 in optical density, the same for every stain and image, because an automatic one made tissue without DAB look positive (owner, 2026-12-28). The residual can be negative, and its size is what is drawn.
- Stain views need tiles without loss, from the raw route. Original keeps the JPEG tiles.
- Zoomed out, stains are separated from averaged pixels, which is not quite the average of separated ones. The guide says to zoom in to judge a stain.
- The views work in the landmark pane too. Hematoxylin and DAPI both show nuclei, so the guide suggests matching the hematoxylin view of an H&E with the DAPI channel.
- A note beside the views: separated stains are for looking at, not for measuring.

**Tests.** `data/stains.py` against `skimage.color.separate_stains` with the same vectors: equal up to the constant factor `ln(10) / -ln(1e-6)`. Known amounts of two stains come back within 0.03 from 8-bit pixels, for amounts up to 0.8. Pixels at 0 and at the background give finite values. Playwright: drawn pixels equal the Python reference, to 2 of 255; the hematoxylin view in the landmark pane.

**Done when.** The tests pass, with screenshots of each view of an H&E image and an H-DAB image.

**As built.**

- Drawn pixels are within 0.51 of 255 of the Python reference, for images of 8 and 16 bits, turned, and in the landmark pane.
- Known amounts come back within 0.024 from 8 bits. scikit-image sets negative amounts to 0, so the test compares after doing the same.
- One shader draws channels and stains. A stain view fetches three raw tiles where the original fetches one JPEG. Another stain, type, colour, range or gamma fetches nothing.
- A colour image of more than 8 bits is first brought to 0 to 255 as for the original.
- On the IHC image, with 95% of its DAB taken away by calculation, an automatic range drew nearly the same picture as before. From 0 to 1, almost nothing is left.
- `ImageDisplay` has `image_type`, `view` and `stains`, the changed settings by the name of a stain. `stain-3`, the vectors and the background come with P1C-07.
- Split in three, because it passes 600 lines: `p1c/06a-stain-reference`, `p1c/06b-stain-drawing`, then `p1c/06-stain-views` for the controls.

### P1C-07 Stain colours from the image

Branch `p1c/07-stain-picking`. Depends on P1C-06. Covers IM-F15, IM-F16.

**Goal.** Fit the stains to the slide at hand, since scanners and stains differ.

**Build.**

- **Set from the image**, beside each stain and the background: the user drags a small box over a clean area. A route reads that box at full resolution, up to 1,000 by 1,000 pixels, and gives back a colour.
  - Background: the median of each colour.
  - Stain: the median optical density of each colour, scaled to length 1.
- The box is refused, with the reason, when a stain has almost no colour (an optical density below 0.15).
- The vectors are shown, can be typed, and can be reset.
- A note appears when two stains are within 15 degrees of each other, because the amounts then become unstable. Hematoxylin and eosin start 39 degrees apart, and hematoxylin and DAB 37.
- **Other** brightfield, a new image type, asks for the names of two or three stains.
- User guide: a page on images, with channels, colours, stain views, what the residual tells and what not to conclude.

**Tests.** A synthetic slide with other vectors: boxes on each stain recover them within 2 degrees. The refusals. Boxes on a rotated image. Playwright: set a stain from a box and see it change.

**Done when.** The tests pass, and the owner has tried the public H&E slide and IHC image.

**As built.**

- `POST /api/images/{sample}/stain` and `POST /api/runs/{run}/images/{name}/stain` read a box, for the images of a sample and those added to a run. `data/stains.py` does it. The box is four corners in the image's own pixels, so on a turned image it is a turned box, and only pixels with their centre inside count. The limit of 1,000 applies to the pixels it spans along each side of the image.
- The optical density that must reach 0.15 is the length of the median over the three colours. A colour lighter than the background counts as 0.
- The vectors, the background and the names of other stains are display settings like the rest: they belong to the image name, and are saved with the session. A stain that is not set beforehand has no views until all are set.
- For three stains, the note compares each with the plane of the other two, because a stain that is a mix of the others is just as unstable. Below 1 degree there are no stain views.
- The background comes first in the panel, because the stains are measured against it.
- While a box is drawn, the view shows the original, with what to do and a Stop button on it. Beside an image being placed, the settings step aside, because they would cover it.
- A box needs a pointer. By keyboard, the vectors and the background are typed.
- On scikit-image's IHC image, boxes gave DAB as 0.32, 0.52, 0.79 and hematoxylin as 0.72, 0.62, 0.30. The tissue then no longer shows in the residual.
- The guide has a page of its own on images, with the parts on channels and stains from the page on the interface.
- Split in three, because it passes 600 lines: `p1c/07a-stain-box`, `p1c/07b-stain-vectors`, then `p1c/07-stain-picking` for the controls and the guide.

### P1C-08 Landmark files

Branch `p1c/08-landmark-files`. Depends on P1B-13 only, so it can be done at any time. Covers IM-F20 to IM-F22.

**Goal.** One user places an image, and another gets the same placement from a file, with the landmarks to check and adjust.

**What there is.** A run keeps the landmarks of each image, with the kind of fit, in `regions/transforms/<name>.json`. There is no way to save them to a file of one's own, or to open one.

**Build.**

- **Export landmarks** in the landmark panel, for the pairs as they are now, saved or not. Incomplete pairs are left out. The same button is beside an image already placed by landmarks. Two forms:
  - **JSON**, which Tessellum opens again. It has everything needed to repeat the fit:

    ```text
    format, version           "tessellum-landmarks", 1
    app_version, exported     when, UTC
    image                     name, file name, width and height in pixels
    dataset                   checksum, sample, micrometres per unit if known
    model, mirrored           the kind of fit
    landmarks                 image x, y in pixels; sample x, y in the dataset's units
    result                    matrix, errors; to read, and worked out again when opened
    ```

  - **CSV**, for other programs: `pair, image_x, image_y, sample_x, sample_y`.
- The file holds no folder names and no user name: of the image's path, only the file's own name. It does hold the name of the sample. The image itself is not in it, so the other user needs the same image file.
- **Open landmarks** for an image that has been added. Nothing is saved: the pairs open in the landmark tool as a draft, to be checked and then saved. If pairs are already there, it asks before replacing them.
- The errors at the landmarks cannot show that a file belongs to another image or dataset, because they depend only on the pairs. So these are checked:

  | What differs | What happens |
  | --- | --- |
  | Width or height of the image | Refused, with both sizes |
  | A landmark lies outside the image | Refused, with the pair's number |
  | Dataset checksum | Opened, with a warning to check the placement by eye |
  | Name of the sample | Opened on the sample shown, with a note of both names |

  A CSV file names neither image nor dataset, and says so when it is opened. It is fitted with the kind of fit chosen in the panel.
- The keypoints file that Xenium Explorer saves can be opened too. 10x's pages describe it, but not its columns, so this waits for a real file. As for its matrix, one side is expected in pixels of the morphology image (0.2125 µm), which the real file must confirm.
- `api.read_landmarks(path)` gives what `api.place_image` takes, so that a script can use a shared file.
- User guide: sharing landmarks, in Regions.

**Tests.** `hypothesis`: export and open give the same pairs, kind of fit and matrix, exactly for JSON and CSV. Every row of the table above. A file with another version, missing fields, text for numbers or no pairs is refused with a plain message. No folder name appears in a file. Playwright: export from one run, open in another run of the same dataset, save, and compare the matrices.

**Done when.** A second run places the image with an identical matrix from the exported JSON file alone.

**As built.**

- `workflow/landmark_files.py` writes, reads and checks the files. `POST /api/runs/{run}/images/{name}/landmarks/file` gives one, and `.../landmarks/open` checks one and gives its pairs. Neither saves anything.
- A landmark outside the image is refused on export too, with the pair's number, so that the user who can move it finds out.
- The dataset checksum includes the modification time of the file, so another user's copy of the same file often has another one. The warning therefore says that it may be another dataset or another copy. A prepared store keeps the checksum of its source, so passing on the store gives no warning. A checksum of the contents alone would settle it, but sessions and runs use the same one.
- `result` is null while there is no fit, such as with one pair. The pairs can be shared all the same.
- Numbers in JSON must be numbers: `"12"` is refused. The columns of a CSV file may be in any order, with others among them.
- **Open landmarks** is in the landmark panel only, where the kind of fit is chosen. The file is checked before the question about replacing the pairs.
- `api.read_landmarks` has no image or dataset to check against, and says so. For a CSV file it takes the kind of fit.
- Xenium Explorer's keypoints file (IM-F22) is left out, because there is no real file to go by.
- Split in two, because it passes 600 lines: `p1c/08a-landmark-files` for the files and routes, then `p1c/08-landmark-files` for the controls and the guide.

## Out of scope for Phase 1C

- Calling pixels or cells positive by a threshold, which would be a recorded workflow step.
- Intensity per cell, which needs cell outlines. Those are out of scope for the project today.
- Estimating stain vectors without a box.
- One small view per channel, side by side.
- Palettes that the user names and saves.
- Changing the segmentation.
- Drawing two images at once (owner, 2026-12-27).
- Registration without landmarks or a matrix, and registration that bends the image. Both are out of scope for the project. An automatic fit can look right and be wrong, so it would need its own diagnostics and checks on real slides.

## Test images

The owner has none to share (owner, 2026-12-27), so the steps use synthetic images for exact tests and these public ones to look at. The IHC image is already installed with scikit-image. The other two have not been downloaded, and are not until the owner agrees to each.

| For | Image | Licence | Checked |
| --- | --- | --- | --- |
| Four Xenium stains | A small example output with multimodal cell segmentation, from 10x Genomics' [example data](https://www.10xgenomics.com/support/software/xenium-onboard-analysis/latest/resources/xenium-example-data) | CC BY 4.0, so credit is needed | From search results; the page has not been opened |
| H&E | `CMU-1-Small-Region.svs`, 1.94 MB, from [OpenSlide](https://openslide.cs.cmu.edu/download/openslide-testdata/Aperio/) | CC0 1.0 | From search results; the page did not load |
| IHC, H-DAB | `skimage.data.immunohistochemistry()`, 512 by 512 pixels | No known copyright restrictions | In its documentation; the file is in the installed package, 0.5 MB |

- Before a file is used, its page is read for the licence and size, and its SHA-256 is recorded in `benchmarks/`.
- Tests that need these files are skipped when they are absent, so the test suite makes no network request.
- The Xenium example is cut to a few small patches. It shows that the channels are read, named and placed correctly. It cannot show how a whole section performs, so speed is measured on a large synthetic image.
- None of these is a pair of images of the same tissue, so going between two images is tested on synthetic pairs only.
- The IHC image is one small picture and not a slide, so it does not test the pyramid.

## Open questions

- [ ] **Downloads.** May the Xenium and H&E files be downloaded, and may they be committed as fixtures? The Xenium file's size is still to be found. Needed by P1C-02.
- [ ] **Keypoints file.** Can anyone share a keypoints file saved by Xenium Explorer? Without one, P1C-08 leaves out opening them (IM-F22).
- [x] **Test images.** The owner has none; public ones are used (owner, 2026-12-27).
- [x] **Order.** Phase 1C is part of version 1.0.0, because users expect it of such software (owner, 2026-12-27). P3-07 waits for it.
- [x] **Size on disk.** The extra space is acceptable (owner, 2026-12-27). `prepare` keeps every channel and has no option to leave any out.
- [x] **Remote use.** Slower drawing over a remote connection is acceptable for now (owner, 2026-12-27). P1C-03 reports the size of its tiles beside JPEG's.

## Sources

- 10x Genomics: [image alignment](https://www.10xgenomics.com/support/software/xenium-explorer/latest/tutorials/image-alignment/xe-image-alignment), read through search results only.
- QuPath: [separating stains](https://qupath.readthedocs.io/en/stable/docs/tutorials/separating_stains.html) and [images](https://qupath.readthedocs.io/en/stable/docs/concepts/images.html).
- 10x Genomics: [images in Xenium Explorer](https://www.10xgenomics.com/support/software/xenium-explorer/latest/tutorials/nav-images) and [Xenium output files](https://www.10xgenomics.com/support/software/xenium-onboard-analysis/latest/analysis/xoa-output-understanding-outputs), both read through search results only.
- scikit-image: [colour functions](https://scikit-image.org/docs/stable/api/skimage.color.html).

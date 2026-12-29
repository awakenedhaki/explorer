# Regions

This step finds the cells inside outlines on the tissue, such as the cores of a tissue
microarray or areas marked by a pathologist. Each cell gets a `region_id`.

## Import outlines

Under **Region files**, choose **Add**, then **Add a file**. The file is a GeoJSON
FeatureCollection. In QuPath, use **File > Export objects as GeoJSON** and tick
**Export as FeatureCollection**.

- **ID property** says what names each region. QuPath gives every annotation a long
  ID of its own and keeps the name you typed in `name`, so choose `name` for its files.
- **Coordinate system** says what the numbers in the file count. Use `global` if they
  are in the same units as the cell positions. If you drew on the tissue image that came
  with the dataset, choose the pixels of that image. For outlines drawn on another image,
  first say where it lies, as described below.
- **Sample** is needed if the dataset has several.

## Place another image

Regions are often drawn on another image of the tissue, such as an H&E slide made after
the experiment. Under **Other images**, give the full path of its TIFF or OME-TIFF and
choose **Add**. A copy is kept with the run, with every channel at its original values.
If the image is in several files, one per stain, as Xenium writes them, keep the files in
one folder and give the path of any of them. If the files hold an image each, the one in
the file you name is added. Then say where it lies, in one of two ways.

Of an image with several depths or times, the first is kept. A TIFF with several pages of
one size is refused when it does not say what they are, because they may be stains: save
it as an OME-TIFF, or save the page you need as a file of its own. A file that is cut
short, or lacks some of its channels, is refused too.

**Place by landmarks.** The image opens beside the spatial view.

1. Click a place you recognise in one view, then the same place in the other. Two pairs
   are needed; use six or more, spread out to the edges of the tissue.
2. Drag a landmark to adjust it, or use the arrow keys. **Delete** removes it.
3. Turn on **Show it under the cells** to check the result, then choose **Save**.

If the image has channels, **Channels** above it shows and sets them, apart from those of
the image under the cells. So you can match the nuclei of one with the nuclei of the other.
This changes only what you see, not the landmarks.

- **Off by** is how far each landmark is from where the fit puts it. **Without it** is how
  far it is from where the other landmarks put it, and is the more honest number.
- **Check pair** names a landmark that disagrees with the rest.
- Slides are sometimes scanned face down. If the landmarks fit much better as a mirror
  image, you are told so. This takes at least three pairs.
- **Also stretch and shear** follows the landmarks more closely, and their mistakes too.
  Use it only when the two images are truly out of proportion.
- No choice here corrects tissue that is torn or folded.

**Share landmarks.** Another user can repeat your placement from a file:

1. Under **Export landmarks**, choose **JSON**. The buttons are below the landmarks, and also
   beside an image that is already placed. Pairs that are not complete are left out.
2. Send the file. It holds the landmarks, the kind of fit, the sample's name and the image's
   file name, but no folder names. The image is not in it, so the other user needs the same
   image file.
3. The other user adds the image, chooses **Place by landmarks**, and then **Open landmarks**.
   Nothing is saved until they choose **Save**, so they can check and adjust the pairs first.

A file for an image of another size, or with a landmark outside the image, is refused. If the
file may be from another dataset, you are warned. Copying or downloading a dataset can cause the
same warning, because the date of its file changes; a prepared store that is passed on does not.
Then look at the image under the cells: the errors at the landmarks cannot show that a file
belongs to something else.

**CSV** holds the pairs alone, for other programs: `pair, image_x, image_y, sample_x, sample_y`.
Places in the image are in pixels, and places in the sample in the units of the cell positions.
It can be opened too, but it does not say which image or kind of fit it is for, so set those
yourself. The keypoints file of Xenium Explorer cannot be opened yet.

**Place by a matrix.** Choose a file with a 3 × 3 or 2 × 3 matrix, as CSV or JSON. For the
alignment file that Xenium Explorer saves, set **Pixel size** to 0.2125 if your cells are in
micrometres. Look at the image under the cells: if it is not there, choose **Invert**.

You can use a matrix without its image: choose **Add only its matrix**. The regions can then
be used, but you cannot check the placement by eye.

Then choose the pixels of the image as the **Coordinate system** of its region file. If you
place the image again later, the step is marked as out of date until you run it again.

## Draw regions

Choose a **Drawing tool**, then work in the spatial view:

- **Draw a region**: click for each corner, and double-click the last.
- **Cut a hole**: draw it inside a region, in the same way.
- **Move corners**: drag a corner, or drag an edge to add one. Click a corner to remove it.

Give each region an ID in the form. **Export GeoJSON** saves the drawn regions of the
sample shown. They are kept with the run once you run the step.

## Add what you know about each region

A **Region table** has a row per region, such as the map of a tissue microarray. Its
columns, such as patient or condition, are added to every cell.

In differential expression, choose `region_id` as the sample if each region is a
separate replicate. If a patient has several cores, the patient is the replicate:
choose that column instead.

## What to check

- **Cells in no region** have no `region_id`. If that is every cell, the coordinate
  system or the sample is probably wrong.
- **Cells in two regions** are marked `ambiguous` and belong to neither. This also
  happens when one outline lies inside another, such as a tumour inside a tissue
  outline. Import only the level you need.
- Compare the outlines with the cells in the spatial view.

## Parameters

{{ parameters: regions }}

## How to read the result

{{ notes: regions }}

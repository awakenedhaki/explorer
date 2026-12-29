/** Which image is under the cells: at most one of the sample's own and the added ones. */
import { create } from 'zustand';

import type { ShownImage } from '../lib/landmarks';
import { useChannels } from './channels';
import { shownImage, useImages } from './images';
import { useSpatial } from './spatial';

export interface ImageKey {
  name: string;
  /** Added to the run, rather than one of the dataset's; the names can be the same. */
  added: boolean;
}

export const sameImage = (a: ImageKey | null, b: ImageKey | null) =>
  a?.name === b?.name && a?.added === b?.added;

/** The image that was on before, to go back to. */
const usePrevious = create<{ key: ImageKey | null }>(() => ({ key: null }));
let turnSeq = 0;

/** The image under the cells now; null when it is off or there is none. */
export function imageOn(
  spatial = useSpatial.getState(),
  images = useImages.getState(),
): ShownImage | null {
  return spatial.showImage ? shownImage(images, spatial.sample, spatial.image) : null;
}

export const keyOf = (image: ShownImage | null): ImageKey | null =>
  image && { name: image.source, added: image.run !== undefined };

/** The sample's images, and whether each can be turned on. */
export function listImages(
  { info, sample } = useSpatial.getState(),
  { images, transforms, placing } = useImages.getState(),
): (ImageKey & { placed: boolean })[] {
  const own = (info?.images ?? []).map((name) => ({ name, added: false, placed: true }));
  const added = images.map(({ name }) => ({
    name,
    added: true,
    placed:
      transforms.some((t) => t.name === name && t.sample === sample) ||
      (placing?.image.name === name && placing.fit !== null),
  }));
  return [...own, ...added];
}

/** Turn an image on, and so any other off; null turns off the one that is on. */
export async function turnOn(key: ImageKey | null): Promise<void> {
  const seq = ++turnSeq;
  const before = keyOf(imageOn());
  if (sameImage(key, before)) return;
  const { setImage, setShowImage } = useSpatial.getState();
  if (key !== null && !key.added) {
    // First, so that the one it replaces is not fetched meanwhile.
    await setImage(key.name);
    if (seq !== turnSeq || useSpatial.getState().image?.source !== key.name) return;
  }
  if (key !== null) useImages.getState().show(key.added ? key.name : null);
  setShowImage(key !== null);
  if (before !== null) usePrevious.setState({ key: before });
}

/** Go to the image that was on before this one. */
export async function turnBack(): Promise<void> {
  const { key } = usePrevious.getState();
  if (listImages().some((image) => image.placed && sameImage(image, key))) await turnOn(key);
}

/** An image's opacity; the session's until it is given its own. */
export function opacityOf(
  image: ShownImage | null,
  { opacities } = useChannels.getState(),
  { imageOpacity } = useSpatial.getState(),
): number {
  return (image && opacities[image.source]) ?? imageOpacity;
}

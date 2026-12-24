import { useEffect, useMemo, useRef, useState } from 'react';

import { boundsOf, fitBounds } from '../lib/bounds';
import type { Camera } from '../state/view';

/**
 * Track a canvas's size and fit the camera to `coords` once per array,
 * unless `fit` is false because a session set the camera.
 *
 * A hidden canvas (size zero) keeps its last size, so a maximised neighbour
 * does not leave this view with an unusable camera.
 *
 * @returns A ref for the canvas element, its size, and a function that
 *   refits the camera.
 */
export function useFittedCamera(
  coords: Float32Array | null,
  fit: boolean,
  setCamera: (camera: Camera) => void,
) {
  // A callback ref, so a canvas that mounts later is still observed.
  const [element, ref] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const fittedFor = useRef<Float32Array | null>(null);

  useEffect(() => {
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry?.contentRect ?? { width: 0, height: 0 };
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  const bounds = useMemo(() => (coords ? boundsOf(coords) : null), [coords]);
  useEffect(() => {
    if (bounds && size && fittedFor.current !== coords) {
      fittedFor.current = coords;
      if (fit) setCamera(fitBounds(bounds, size.width, size.height));
    }
  }, [bounds, size, coords, fit, setCamera]);

  const reset = () => {
    if (bounds && size) setCamera(fitBounds(bounds, size.width, size.height));
  };
  return { ref, size, reset };
}

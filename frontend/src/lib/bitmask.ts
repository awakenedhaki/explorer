/**
 * Sets of cells as text: one bit per cell, first cell in the highest bit
 * (`numpy.packbits`), zlib-compressed, base64. The same form as `session.py`.
 */

async function pipe(bytes: Uint8Array<ArrayBuffer>, through: GenericTransformStream) {
  const stream = new Blob([bytes]).stream().pipeThrough(through);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Encode cell indices of a dataset of `n` cells. */
export async function encodeCells(cells: Uint32Array, n: number): Promise<string> {
  const packed = new Uint8Array(Math.ceil(n / 8));
  for (const cell of cells) packed[cell >> 3] = (packed[cell >> 3] as number) | (128 >> (cell & 7));
  const compressed = await pipe(packed, new CompressionStream('deflate'));
  let text = '';
  for (const byte of compressed) text += String.fromCharCode(byte);
  return btoa(text);
}

/** Decode to sorted cell indices. */
export async function decodeCells(encoded: string, n: number): Promise<Uint32Array> {
  const compressed = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  const packed = await pipe(compressed, new DecompressionStream('deflate'));
  if (packed.length !== Math.ceil(n / 8)) throw new Error(`not a set of ${n} cells`);
  const cells: number[] = [];
  for (let i = 0; i < n; i++) if ((packed[i >> 3] as number) & (128 >> (i & 7))) cells.push(i);
  return Uint32Array.from(cells);
}

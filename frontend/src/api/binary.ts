/**
 * Decode binary API responses into typed arrays.
 *
 * The server sends raw little-endian bytes, naming the element type in
 * `X-Dtype` and the dimensions in `X-Shape` (comma-separated).
 */

export type Dtype = 'float32' | 'int32' | 'uint32' | 'uint8' | 'uint16';
export type TypedArray = Float32Array | Int32Array | Uint32Array | Uint8Array | Uint16Array;

export interface DecodedArray {
  data: TypedArray;
  shape: number[];
}

const CONSTRUCTORS = {
  float32: Float32Array,
  int32: Int32Array,
  uint32: Uint32Array,
  uint8: Uint8Array,
  uint16: Uint16Array,
};

const HOST_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

export function parseShape(header: string): number[] {
  return header === '' ? [] : header.split(',').map((n) => Number.parseInt(n, 10));
}

/** Decode a response body; throws on unknown types or a length that does not fit the shape. */
export function decodeArray(buffer: ArrayBuffer, dtype: string, shape: string): DecodedArray {
  if (!(dtype in CONSTRUCTORS)) {
    throw new Error(`unknown X-Dtype ${JSON.stringify(dtype)}`);
  }
  const Ctor = CONSTRUCTORS[dtype as Dtype];
  const dims = parseShape(shape);
  const length = dims.reduce((a, b) => a * b, 1);
  if (buffer.byteLength !== length * Ctor.BYTES_PER_ELEMENT) {
    throw new Error(`${buffer.byteLength} bytes do not hold a ${dtype} array of shape [${shape}]`);
  }
  if (HOST_LITTLE_ENDIAN) {
    return { data: new Ctor(buffer), shape: dims };
  }
  const view = new DataView(buffer);
  const data = new Ctor(length);
  const read = {
    float32: (i: number) => view.getFloat32(i * 4, true),
    int32: (i: number) => view.getInt32(i * 4, true),
    uint32: (i: number) => view.getUint32(i * 4, true),
    uint8: (i: number) => view.getUint8(i),
    uint16: (i: number) => view.getUint16(i * 2, true),
  }[dtype as Dtype];
  for (let i = 0; i < length; i++) data[i] = read(i);
  return { data, shape: dims };
}

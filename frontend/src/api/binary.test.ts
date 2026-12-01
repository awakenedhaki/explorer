import { describe, expect, it } from 'vitest';

import { decodeArray, parseShape } from './binary';

function littleEndian(write: (view: DataView, i: number, v: number) => void, values: number[]) {
  const buffer = new ArrayBuffer(values.length * 4);
  const view = new DataView(buffer);
  values.forEach((v, i) => write(view, i * 4, v));
  return buffer;
}

describe('decodeArray', () => {
  it('decodes float32, including NaN', () => {
    const values = [0, -1.5, 3.25, Number.NaN, 1e30];
    const buffer = littleEndian((v, o, x) => v.setFloat32(o, x, true), values);
    const { data, shape } = decodeArray(buffer, 'float32', '5');
    expect(data).toBeInstanceOf(Float32Array);
    expect(shape).toEqual([5]);
    expect(Array.from(data)).toEqual([0, -1.5, 3.25, Number.NaN, Math.fround(1e30)]);
  });

  it('decodes int32 codes with -1 for missing', () => {
    const values = [0, -1, 7, 2147483647, -2147483648];
    const buffer = littleEndian((v, o, x) => v.setInt32(o, x, true), values);
    const { data } = decodeArray(buffer, 'int32', '5');
    expect(data).toBeInstanceOf(Int32Array);
    expect(Array.from(data)).toEqual(values);
  });

  it('decodes uint32 indices', () => {
    const values = [0, 1, 4294967295];
    const buffer = littleEndian((v, o, x) => v.setUint32(o, x, true), values);
    const { data } = decodeArray(buffer, 'uint32', '3');
    expect(data).toBeInstanceOf(Uint32Array);
    expect(Array.from(data)).toEqual(values);
  });

  it('keeps 2-D shapes, row by row', () => {
    const buffer = littleEndian((v, o, x) => v.setFloat32(o, x, true), [1, 2, 3, 4, 5, 6]);
    const { data, shape } = decodeArray(buffer, 'float32', '3,2');
    expect(shape).toEqual([3, 2]);
    expect(Array.from(data.subarray(2, 4))).toEqual([3, 4]); // second row
  });

  it('refuses unknown dtypes and lengths that do not match the shape', () => {
    expect(() => decodeArray(new ArrayBuffer(8), 'float64', '1')).toThrow('unknown X-Dtype');
    expect(() => decodeArray(new ArrayBuffer(8), 'int32', '3')).toThrow('do not hold');
  });

  it('parses empty and multi-dimensional shapes', () => {
    expect(parseShape('')).toEqual([]);
    expect(parseShape('10,2')).toEqual([10, 2]);
  });
});

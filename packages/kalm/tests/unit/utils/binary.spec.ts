import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decodeBinary, encodeBinary, toBytes } from '../../../src/utils/binary.ts';

describe('Binary utils', () => {
  describe('toBytes', () => {
    it('should return Uint8Arrays (and Buffers) as is', () => {
      const bytes = new Uint8Array([1, 2]);
      const buffer = Buffer.from([3]);
      assert.strictEqual(toBytes(bytes), bytes);
      assert.strictEqual(toBytes(buffer), buffer);
    });

    it('should view other TypedArrays and DataViews without copying', () => {
      const source = new Uint16Array([1, 2, 3]);
      const view = toBytes(source.subarray(1));
      assert.strictEqual(view.buffer, source.buffer);
      assert.strictEqual(view.byteOffset, 2);
      assert.strictEqual(view.byteLength, 4);
      assert.strictEqual(toBytes(new DataView(source.buffer)).byteLength, 6);
    });

    it('should convert ArrayBuffers, strings and byte arrays', () => {
      assert.deepStrictEqual(toBytes(new Uint8Array([7]).buffer), new Uint8Array([7]));
      assert.deepStrictEqual(toBytes('hé'), new Uint8Array([0x68, 0xc3, 0xa9]));
      assert.deepStrictEqual(toBytes([1, 2]), new Uint8Array([1, 2]));
    });

    it('should reject other types', () => {
      assert.throws(() => toBytes({ foo: 'bar' }), TypeError);
      assert.throws(() => toBytes(42), TypeError);
    });
  });

  describe('encodeBinary / decodeBinary', () => {
    it('should encode as base64', () => {
      assert.strictEqual(encodeBinary(new Uint8Array([1, 2, 3])), 'AQID');
      assert.strictEqual(encodeBinary(new Uint8Array([])), '');
    });

    it('should encode views of larger buffers', () => {
      const source = new Uint8Array([9, 1, 2, 3, 9]);
      assert.strictEqual(encodeBinary(source.subarray(1, 4)), 'AQID');
    });

    it('should round-trip every byte value', () => {
      const bytes = new Uint8Array(256 * 3).map((_v, i) => i % 256);
      assert.deepStrictEqual(decodeBinary(encodeBinary(bytes)), bytes);
    });

    it('should decode to a Uint8Array that owns its buffer', () => {
      const decoded = decodeBinary('AQID');
      assert.ok(decoded instanceof Uint8Array);
      assert.strictEqual(decoded.buffer.byteLength, 3);
    });

    it('should accept the pre-v9 arrays of numbers', () => {
      assert.deepStrictEqual(decodeBinary([1, 2, 3]), new Uint8Array([1, 2, 3]));
    });
  });
});

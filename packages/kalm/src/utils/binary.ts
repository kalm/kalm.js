/**
 * Binary payload helpers for `json: false` mode.
 * Binary messages travel as base64 strings inside JSON frames (~1.33x the original size,
 * instead of ~3-4x when serialized as arrays of numbers).
 */

declare const Buffer: any;

const nativeToBase64 = typeof (Uint8Array.prototype as any).toBase64 === 'function';
const nativeFromBase64 = typeof (Uint8Array as any).fromBase64 === 'function';
const hasBuffer = typeof Buffer === 'function' && typeof Buffer.from === 'function';

/** Normalizes a binary-mode message to a Uint8Array, without copying when possible */
export function toBytes(message: unknown): Uint8Array {
  if (message instanceof Uint8Array) return message;
  if (ArrayBuffer.isView(message)) return new Uint8Array(message.buffer, message.byteOffset, message.byteLength);
  if (message instanceof ArrayBuffer) return new Uint8Array(message);
  if (typeof message === 'string') return new TextEncoder().encode(message);
  if (Array.isArray(message)) return Uint8Array.from(message);
  throw new TypeError('Binary mode (json: false) expects a Buffer, TypedArray, ArrayBuffer, string or an array of bytes');
}

export function encodeBinary(bytes: Uint8Array): string {
  if (nativeToBase64) return (bytes as any).toBase64();
  if (hasBuffer) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');

  let binary = '';
  // Chunked to stay below argument count limits of `apply`
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function decodeBinary(encoded: unknown): Uint8Array {
  // Arrays of numbers: the pre-v9 wire format
  if (Array.isArray(encoded)) return new Uint8Array(encoded);
  if (typeof encoded !== 'string') return toBytes(encoded);

  if (nativeFromBase64) return (Uint8Array as any).fromBase64(encoded);
  if (hasBuffer) {
    const decoded = Buffer.from(encoded, 'base64');
    // Small Buffers are slices of a shared pool: copy them so that `.buffer` only holds this payload
    if (decoded.byteOffset === 0 && decoded.buffer.byteLength === decoded.byteLength) {
      return new Uint8Array(decoded.buffer, 0, decoded.byteLength);
    }
    return new Uint8Array(decoded);
  }

  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

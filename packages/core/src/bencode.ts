// Thin wrappers around the bencode npm package.

import bencode from 'bencode';

/** Bencode an object to Uint8Array. */
export function benEncode(obj: unknown): Uint8Array {
  return Uint8Array.from(bencode.encode(obj));
}

/** Decode a bencoded buffer. */
export function benDecode(buf: Uint8Array): unknown {
  return bencode.decode(buf);
}

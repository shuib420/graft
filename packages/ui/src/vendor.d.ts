declare module 'bencode' {
  export function encode(data: unknown): Buffer;
  export function decode(data: Uint8Array | Buffer, encoding?: string): unknown;
}

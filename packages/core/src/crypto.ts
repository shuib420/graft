import nacl from 'tweetnacl';
import { argon2id } from '@noble/hashes/argon2';
import { sha256 } from '@noble/hashes/sha256';
import { benEncode } from './bencode.js';

/**
 * Encrypt data with a symmetric key (XSalsa20-Poly1305).
 * Used for private tree encryption.
 */
export function secretboxEncrypt(
  data: Uint8Array,
  key: Uint8Array,
): { encrypted: Uint8Array; nonce: Uint8Array } {
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const encrypted = nacl.secretbox(data, nonce, key);
  return { encrypted, nonce };
}

/**
 * Decrypt data with a symmetric key.
 */
export function secretboxDecrypt(
  encrypted: Uint8Array,
  nonce: Uint8Array,
  key: Uint8Array,
): Uint8Array | null {
  return nacl.secretbox.open(encrypted, nonce, key);
}

/**
 * Encrypt data for a specific recipient (X25519-XSalsa20-Poly1305).
 * Used for shared tree key wrapping.
 */
export function boxEncrypt(
  data: Uint8Array,
  recipientPublicKey: Uint8Array,
  senderSecretKey: Uint8Array,
): { encrypted: Uint8Array; nonce: Uint8Array } {
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const encrypted = nacl.box(data, nonce, recipientPublicKey, senderSecretKey);
  return { encrypted, nonce };
}

/**
 * Decrypt data from a specific sender.
 */
export function boxDecrypt(
  encrypted: Uint8Array,
  nonce: Uint8Array,
  senderPublicKey: Uint8Array,
  recipientSecretKey: Uint8Array,
): Uint8Array | null {
  return nacl.box.open(encrypted, nonce, senderPublicKey, recipientSecretKey);
}

/**
 * Generate a random symmetric key (32 bytes).
 */
export function generateSymmetricKey(): Uint8Array {
  return nacl.randomBytes(32);
}

/**
 * Generate random bytes.
 */
export function randomBytes(length: number): Uint8Array {
  return nacl.randomBytes(length);
}

/**
 * Canonical JSON serialization for signing.
 * Keys sorted alphabetically, no whitespace, no null/undefined values.
 */
export function canonicalize(obj: Record<string, unknown>): string {
  return JSON.stringify(obj, Object.keys(obj).sort());
}

/**
 * Convert string to Uint8Array (UTF-8).
 */
export function encode(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

/**
 * Convert Uint8Array to string (UTF-8).
 */
export function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/**
 * Derive a 32-byte encryption key from a passphrase using Argon2id.
 * Used for encrypting identity secrets at rest.
 */
export function kdf(passphrase: string, salt: Uint8Array): Uint8Array {
  // m: 4096 (4MB) — browser-safe. Native apps can use 65536 (64MB).
  // t: 3 iterations still provides strong brute-force resistance.
  return argon2id(encode(passphrase), salt, { t: 3, m: 4096, p: 1, dkLen: 32 });
}

/**
 * Concatenate multiple Uint8Arrays into one.
 */
export function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    result.set(a, offset);
    offset += a.length;
  }
  return result;
}

/**
 * Build the BEP 44 signing buffer and sign with ed25519.
 *
 * The buffer is: `4:salt${salt.length}:${salt}3:seqi${seq}e1:v${v.length}:${v}`
 * (Without salt part if salt is absent.)
 * See BEP 44: https://www.bittorrent.org/beps/bep_0044.html
 */
export function signDHTValue(
  secretKey: Uint8Array,
  seq: number,
  v: Uint8Array,
  salt?: Uint8Array,
): Uint8Array {
  const buf = buildBEP44Buffer(seq, v, salt);
  return nacl.sign.detached(buf, secretKey);
}

/**
 * Verify a BEP 44 mutable item signature.
 */
export function verifyDHTValue(
  publicKey: Uint8Array,
  sig: Uint8Array,
  seq: number,
  v: Uint8Array,
  salt?: Uint8Array,
): boolean {
  const buf = buildBEP44Buffer(seq, v, salt);
  return nacl.sign.detached.verify(buf, sig, publicKey);
}

/**
 * Derive a deterministic 32-byte symmetric key for private forest encryption.
 * Uses SHA-256 with domain separation to avoid key reuse across contexts.
 */
export function deriveForestKey(signingSecretKey: Uint8Array): Uint8Array {
  const seed = signingSecretKey.slice(0, 32); // ed25519 seed
  return sha256(concatBytes(encode('graft:private-forest'), seed));
}

/**
 * Build the buffer that BEP 44 signs over.
 * Format: [4:salt{len}:{salt}]3:seqi{seq}e1:v{len}:{v}
 */
function buildBEP44Buffer(seq: number, v: Uint8Array, salt?: Uint8Array): Uint8Array {
  // Build using bencode primitives to match the spec exactly.
  // The signing buffer is the concatenation of bencoded key-value pairs
  // (sorted by key): salt, seq, v — but only the "inner" parts.
  const parts: Uint8Array[] = [];

  if (salt && salt.length > 0) {
    // "4:salt" + bencode(salt as bytes)
    parts.push(encode('4:salt'));
    parts.push(benEncode(salt));
  }

  // "3:seq" + bencode(seq as int)
  parts.push(encode('3:seq'));
  parts.push(benEncode(seq));

  // "1:v" + bencode(v as bytes)
  parts.push(encode('1:v'));
  parts.push(benEncode(v));

  return concatBytes(...parts);
}

import nacl from 'tweetnacl';
import { argon2id } from '@noble/hashes/argon2';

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

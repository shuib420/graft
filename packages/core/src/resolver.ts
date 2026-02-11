// IResolver — platform-agnostic DHT interface for BEP 44 mutable items.
// Extension uses WebSocketResolver (relay), desktop uses NativeResolver (UDP DHT).

import { sha1 } from '@noble/hashes/sha1';
import { concatBytes } from './crypto.js';

/** Parameters for a BEP 44 mutable put. */
export interface DHTPutParams {
  /** ed25519 public key (32 bytes) */
  k: Uint8Array;
  /** bencoded value (max 1000 bytes) */
  v: Uint8Array;
  /** monotonically increasing sequence number */
  seq: number;
  /** ed25519 signature (64 bytes) */
  sig: Uint8Array;
  /** optional salt for per-tree publishing */
  salt?: Uint8Array;
}

/** Result of a BEP 44 mutable get. */
export interface DHTGetResult {
  k: Uint8Array;
  v: Uint8Array;
  seq: number;
  sig: Uint8Array;
  salt?: Uint8Array;
}

/**
 * Platform-agnostic DHT resolver.
 * put/get follow BEP 44 semantics for mutable items.
 */
export interface IResolver {
  /** Publish a mutable item. Returns the 20-byte target hash (hex). */
  put(params: DHTPutParams): Promise<string>;
  /** Retrieve a mutable item by its 20-byte target (hex). */
  get(target: string): Promise<DHTGetResult | null>;
  /** Connect to the DHT network (or relay). */
  connect(): Promise<void>;
  /** Disconnect from the DHT network. */
  disconnect(): Promise<void>;
  /** Whether the resolver is currently connected. */
  isConnected(): boolean;
}

/**
 * Compute the BEP 44 target hash for a mutable item.
 * Per BEP 44: target = SHA-1(publicKey) when no salt,
 *             target = SHA-1(publicKey + salt) when salt provided.
 * Salt is the raw bytes (e.g. UTF-8 encoded treeId for per-tree entries).
 */
export function computeTarget(publicKey: Uint8Array, salt?: Uint8Array): string {
  const input = salt ? concatBytes(publicKey, salt) : publicKey;
  const hash = sha1(input);
  return Array.from(hash)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

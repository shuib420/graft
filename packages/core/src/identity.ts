import nacl from 'tweetnacl';
import ed2curve from 'ed2curve';
import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import type { Identity, EncryptionKeys, Address } from './types.js';

/**
 * Generate a new random identity (ed25519 keypair).
 */
export function generateIdentity(): Identity {
  const keypair = nacl.sign.keyPair();
  return {
    signingPublicKey: keypair.publicKey,
    signingSecretKey: keypair.secretKey,
  };
}

/**
 * Generate a 12-word BIP39 mnemonic phrase.
 */
export function generateMnemonicPhrase(): string {
  return generateMnemonic(wordlist, 128);
}

/**
 * Derive an identity from a BIP39 mnemonic phrase.
 * Same mnemonic always produces the same keypair.
 */
export function identityFromMnemonic(mnemonic: string): Identity {
  if (!validateMnemonic(mnemonic, wordlist)) {
    throw new Error('Invalid mnemonic phrase');
  }
  const seed = mnemonicToSeedSync(mnemonic);
  // Use first 32 bytes of 64-byte seed as ed25519 seed
  const keypair = nacl.sign.keyPair.fromSeed(seed.slice(0, 32));
  return {
    signingPublicKey: keypair.publicKey,
    signingSecretKey: keypair.secretKey,
  };
}

/**
 * Validate a BIP39 mnemonic phrase.
 */
export function isValidMnemonic(mnemonic: string): boolean {
  return validateMnemonic(mnemonic, wordlist);
}

/**
 * Derive x25519 encryption keys from ed25519 signing keys.
 * Required for NaCl box operations (private/shared trees, DMs).
 */
export function deriveEncryptionKeys(identity: Identity): EncryptionKeys {
  const encPub = ed2curve.convertPublicKey(identity.signingPublicKey);
  const encSec = ed2curve.convertSecretKey(identity.signingSecretKey);
  if (!encPub || !encSec) {
    throw new Error('Failed to convert ed25519 keys to x25519');
  }
  return {
    encryptionPublicKey: encPub,
    encryptionSecretKey: encSec,
  };
}

/**
 * Get the address (hex-encoded public key) for an identity.
 */
export function getAddress(identity: Identity): Address {
  return bytesToHex(identity.signingPublicKey);
}

/**
 * Get a short display address (first 16 hex chars).
 */
export function getShortAddress(identity: Identity): string {
  return getAddress(identity).slice(0, 16);
}

/**
 * Sign a message with the identity's secret key.
 */
export function sign(message: Uint8Array, secretKey: Uint8Array): Uint8Array {
  return nacl.sign.detached(message, secretKey);
}

/**
 * Verify a detached signature.
 */
export function verify(
  message: Uint8Array,
  signature: Uint8Array,
  publicKey: Uint8Array,
): boolean {
  return nacl.sign.detached.verify(message, signature, publicKey);
}

// --- Helpers ---

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

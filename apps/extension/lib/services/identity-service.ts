import type { Identity, StoredIdentity, Address } from '@kt/core';
import {
  generateMnemonicPhrase,
  identityFromMnemonic,
  getAddress,
  bytesToHex,
  hexToBytes,
  secretboxEncrypt,
  secretboxDecrypt,
  randomBytes,
  kdf,
} from '@kt/core';
import { getStore } from '../storage';

// --- Module-level state (cleared on service worker restart) ---

let currentIdentity: Identity | null = null;
let setupInFlight = false;

// --- Public API ---

export async function isSetUp(): Promise<boolean> {
  const stored = await getStore().identity.load();
  return stored !== null;
}

export function isUnlocked(): boolean {
  return currentIdentity !== null;
}

export function lock(): void {
  currentIdentity = null;
  chrome.storage.session.remove('_ik').catch(() => {});
}

export function getCurrentIdentity(): Identity {
  if (!currentIdentity) {
    throw new Error('Identity is locked. Call unlock() first.');
  }
  return currentIdentity;
}

export function getCurrentAddress(): Address {
  return getAddress(getCurrentIdentity());
}

/**
 * First-run setup: generate mnemonic, derive identity, encrypt and store.
 * Returns the mnemonic for user backup and the address.
 */
export async function setup(passphrase: string): Promise<{ mnemonic: string; address: string }> {
  if (setupInFlight) throw new Error('Setup already in progress');
  setupInFlight = true;
  try {
    const mnemonic = generateMnemonicPhrase();
    const identity = identityFromMnemonic(mnemonic);

    await encryptAndStore(identity, passphrase);
    currentIdentity = identity;
    await chrome.storage.session.set({ _ik: passphrase });

    return { mnemonic, address: getAddress(identity) };
  } finally {
    setupInFlight = false;
  }
}

/**
 * Unlock an existing identity with a passphrase.
 * Returns false if the passphrase is wrong.
 */
export async function unlock(passphrase: string): Promise<boolean> {
  const stored = await getStore().identity.load();
  if (!stored) throw new Error('No identity stored. Call setup() first.');

  const salt = base64ToBytes(stored.salt);
  const key = kdf(passphrase, salt);

  const encrypted = base64ToBytes(stored.encryptedSecret);
  const nonce = base64ToBytes(stored.nonce);
  const secretKey = secretboxDecrypt(encrypted, nonce, key);

  if (!secretKey) return false; // wrong passphrase

  const publicKey = hexToBytes(stored.publicKey);
  currentIdentity = { signingPublicKey: publicKey, signingSecretKey: secretKey };
  await chrome.storage.session.set({ _ik: passphrase });
  return true;
}

/**
 * Attempt to re-unlock identity from session storage.
 * Called on service worker restart to restore identity without user interaction.
 * Uses chrome.storage.session which persists across SW restarts but not browser restarts.
 */
export async function tryAutoUnlock(): Promise<boolean> {
  if (currentIdentity) return true;
  try {
    const session = await chrome.storage.session.get('_ik');
    const passphrase = session._ik;
    if (!passphrase) return false;
    return await unlock(passphrase);
  } catch {
    return false;
  }
}

// --- Internals ---

async function encryptAndStore(identity: Identity, passphrase: string): Promise<void> {
  const salt = randomBytes(16);
  const key = kdf(passphrase, salt);
  const { encrypted, nonce } = secretboxEncrypt(identity.signingSecretKey, key);

  const stored: StoredIdentity = {
    publicKey: bytesToHex(identity.signingPublicKey),
    encryptedSecret: bytesToBase64(encrypted),
    nonce: bytesToBase64(nonce),
    salt: bytesToBase64(salt),
  };

  await getStore().identity.save(stored);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

import type { IStore } from '@kt/core';
import { DexieStore } from './dexie-store';

let store: IStore | null = null;

/** Get the singleton store instance. Swap the implementation here. */
export function getStore(): IStore {
  if (!store) {
    store = new DexieStore();
  }
  return store;
}

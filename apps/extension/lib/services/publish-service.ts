// Publish service — manages the debounced publish queue for public trees.
// Driven by chrome.alarms in the background service worker.

import type { TreeId } from '@kt/core';
import { getStore } from '../storage';
import { getCurrentIdentity, isUnlocked } from './identity-service';
import { bytesToHex } from '@kt/core';

const DEBOUNCE_SECONDS = 60;
const publishingTrees = new Set<TreeId>();

type SendToOffscreen = (msg: { type: string; data?: any }) => Promise<any>;

/**
 * Mark a tree as needing republish. Only acts on public trees.
 */
export async function markTreeDirty(treeId: TreeId): Promise<void> {
  const store = getStore();
  const tree = await store.trees.get(treeId);
  if (!tree || tree.meta.visibility !== 'public') return;

  await store.publishQueue.markDirty(treeId);
  console.log(`[publish] Marked tree ${treeId} as dirty`);
}

/**
 * Process the publish queue. Called every ~60s by alarm.
 * - dirty → debouncing (with 60s timer)
 * - debouncing past timer → publishTreeNow()
 */
export async function processPublishQueue(
  sendToOffscreen: SendToOffscreen,
): Promise<void> {
  const store = getStore();
  const now = Date.now();

  // 1. Move dirty items to debouncing
  const dirtyItems = await store.publishQueue.listByStatus('dirty');
  for (const item of dirtyItems) {
    item.status = 'debouncing';
    item.debounceUntil = now + DEBOUNCE_SECONDS * 1000;
    await store.publishQueue.update(item);
  }

  // 2. Publish items that have finished debouncing
  const debouncingItems = await store.publishQueue.listByStatus('debouncing');
  for (const item of debouncingItems) {
    if (item.debounceUntil && item.debounceUntil > now) continue;
    if (publishingTrees.has(item.treeId)) continue;

    try {
      await publishTreeNow(item.treeId, sendToOffscreen);
    } catch (err) {
      console.error(`[publish] Failed to publish tree ${item.treeId}:`, err);
      // Revert to dirty for retry
      item.status = 'dirty';
      await store.publishQueue.update(item);
    }
  }
}

/**
 * Immediately publish a tree to the DHT via the offscreen document.
 */
async function publishTreeNow(
  treeId: TreeId,
  sendToOffscreen: SendToOffscreen,
): Promise<void> {
  if (publishingTrees.has(treeId)) {
    console.log(`[publish] Skipping ${treeId} — already publishing`);
    return;
  }
  publishingTrees.add(treeId);
  try {
    const store = getStore();
    const item = await store.publishQueue.get(treeId);
    if (!item) return;

    // Set status to publishing
    item.status = 'publishing';
    await store.publishQueue.update(item);

    if (!isUnlocked()) {
      throw new Error('Identity not unlocked');
    }
    const identity = getCurrentIdentity();

    // Send to offscreen for actual torrent creation + DHT publish
    const identityData = {
      signingPublicKey: bytesToHex(identity.signingPublicKey),
      signingSecretKey: bytesToHex(identity.signingSecretKey),
    };

    const result = await sendToOffscreen({
      type: 'P2P_PUBLISH_TREE',
      data: { treeId, identity: identityData },
    });

    if (!result?.ok) {
      throw new Error(result?.error || 'Publish failed');
    }

    // Store infohash in TreeMeta so forest includes it for followers
    if (result.infoHash) {
      const tree = await store.trees.get(treeId);
      if (tree) {
        tree.meta.infohash = result.infoHash;
        await store.trees.update(tree);
      }
      // Re-sync forests with updated infohash
      const { syncForests } = await import('./tree-service');
      await syncForests();
    }

    // Mark as clean only after confirmed success
    item.status = 'clean';
    item.lastPublished = Date.now();
    await store.publishQueue.update(item);

    console.log(`[publish] Published tree ${treeId}`);

    // Also republish forest (tree list may have changed)
    try {
      await sendToOffscreen({
        type: 'P2P_PUBLISH_FOREST',
        data: { identity: identityData },
      });
    } catch (err) {
      console.error('[publish] Failed to republish forest:', err);
    }
  } finally {
    publishingTrees.delete(treeId);
  }
}

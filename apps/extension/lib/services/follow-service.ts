// Follow service — manages followed users and update checking.

import type { Address, Follow, CachedTree, Forest, Tree } from '@kt/core';
import { getStore } from '../storage';

/**
 * Follow a user by their address.
 */
export async function addFollow(
  address: Address,
  displayName?: string,
): Promise<Follow> {
  const store = getStore();

  // Check if already following
  const existing = await store.follows.get(address);
  if (existing) {
    throw new Error(`Already following ${address}`);
  }

  const now = Date.now();
  const follow: Follow = {
    address,
    displayName,
    followedAt: now,
    lastChecked: 0,
    lastSeenSeq: 0,
    trackedTrees: [],
  };

  await store.follows.add(follow);
  console.log(`[follow] Added follow: ${address}`);
  return follow;
}

/**
 * Unfollow a user. Removes follow record and unpinned cached trees.
 */
export async function removeFollow(address: Address): Promise<void> {
  const store = getStore();
  await store.follows.remove(address);

  // Remove cached trees for this user (only unpinned)
  const cached = await store.cache.listByOwner(address);
  for (const ct of cached) {
    if (!ct.pinned) {
      await store.cache.remove(address, ct.treeId);
    }
  }

  console.log(`[follow] Removed follow: ${address}`);
}

/**
 * List all followed users.
 */
export async function listFollows(): Promise<Follow[]> {
  const store = getStore();
  return store.follows.list();
}

/**
 * Check for updates from all followed users.
 * Called every 15min by alarm.
 */
export async function checkFollowUpdates(
  sendToOffscreen: (msg: { type: string; data?: any }) => Promise<any>,
): Promise<void> {
  const store = getStore();
  const follows = await store.follows.list();

  for (const follow of follows) {
    try {
      // Resolve their forest via offscreen
      const result = await sendToOffscreen({
        type: 'P2P_RESOLVE_FOREST',
        data: { ownerAddress: follow.address },
      });

      if (!result.ok || !result.data) continue;

      const { forest, seq } = result.data as { forest: Forest; seq: number };

      // Check if seq is newer
      if (seq <= follow.lastSeenSeq) {
        follow.lastChecked = Date.now();
        await store.follows.update(follow);
        continue;
      }

      // Forest has been updated — download and cache new tree data
      for (const treeMeta of forest.trees) {
        if (treeMeta.visibility !== 'public') continue;

        try {
          const treeResult = await sendToOffscreen({
            type: 'P2P_RESOLVE_TREE',
            data: { ownerAddress: follow.address, treeId: treeMeta.id },
          });

          if (!treeResult.ok || !treeResult.data) continue;

          const { tree, infoHash, seq: treeSeq } = treeResult.data as {
            tree: Tree;
            infoHash: string;
            seq: number;
          };

          const cachedMeta: CachedTree = {
            ownerAddress: follow.address,
            treeId: treeMeta.id,
            lastAccessed: Date.now(),
            totalSize: treeMeta.totalSize,
            infohash: infoHash,
            seq: treeSeq,
            pinned: false,
          };

          await store.cache.put(cachedMeta, tree);
        } catch (err) {
          console.error(`[follow] Failed to resolve tree ${treeMeta.id} from ${follow.address}:`, err);
        }
      }

      // Update follow record
      follow.lastSeenSeq = seq;
      follow.lastChecked = Date.now();
      follow.trackedTrees = forest.trees
        .filter((t) => t.visibility === 'public')
        .map((t) => ({
          treeId: t.id,
          lastSeenSeq: seq,
          cached: true,
        }));
      await store.follows.update(follow);

      console.log(`[follow] Updated follow ${follow.address} to seq=${seq}`);
    } catch (err) {
      console.error(`[follow] Failed to check updates for ${follow.address}:`, err);
      // Skip this user, continue to next
    }
  }
}

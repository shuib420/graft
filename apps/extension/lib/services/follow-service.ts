// Follow service — manages followed users and update checking.

import type { Address, Follow, CachedTree, Forest, Tree } from '@kt/core';
import { getStore } from '../storage';

let checkInFlight = false;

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
 * Called by alarm or immediately after FOLLOW_ADD.
 */
export async function checkFollowUpdates(
  sendToOffscreen: (msg: { type: string; data?: any }) => Promise<any>,
): Promise<void> {
  if (checkInFlight) {
    console.log('[follow] Update check already in progress, skipping');
    return;
  }
  checkInFlight = true;
  try {
    const store = getStore();
    const follows = await store.follows.list();

    console.log(`[follow] Checking updates for ${follows.length} follows`);

    for (const follow of follows) {
      try {
        // Resolve their forest via offscreen
        console.log(`[follow] Resolving forest for ${follow.address.slice(0, 16)}...`);
        const result = await sendToOffscreen({
          type: 'P2P_RESOLVE_FOREST',
          data: { ownerAddress: follow.address },
        });

        if (!result) {
          console.warn(`[follow] No response from offscreen for ${follow.address.slice(0, 16)}`);
          continue;
        }

        if (!result.ok) {
          console.warn(`[follow] Forest resolve failed for ${follow.address.slice(0, 16)}: ${result.error}`);
          // Still update lastChecked so we know we tried
          follow.lastChecked = Date.now();
          await store.follows.update(follow);
          continue;
        }

        if (!result.data) {
          console.log(`[follow] No forest found for ${follow.address.slice(0, 16)} (not published yet)`);
          follow.lastChecked = Date.now();
          await store.follows.update(follow);
          continue;
        }

        const { forest, seq } = result.data as { forest: Forest; seq: number };
        console.log(`[follow] Got forest for ${follow.address.slice(0, 16)}: seq=${seq}, ${forest.trees.length} trees`);

        // Check if seq is newer
        if (seq <= follow.lastSeenSeq) {
          console.log(`[follow] No new updates for ${follow.address.slice(0, 16)} (seq ${seq} <= ${follow.lastSeenSeq})`);
          follow.lastChecked = Date.now();
          await store.follows.update(follow);
          continue;
        }

        // Forest has been updated — download and cache new tree data
        const publicTrees = forest.trees.filter((t) => t.visibility === 'public');
        console.log(`[follow] ${publicTrees.length} public trees to resolve`);

        for (const treeMeta of publicTrees) {
          try {
            console.log(`[follow] Resolving tree ${treeMeta.id} from ${follow.address.slice(0, 16)}... infohash=${treeMeta.infohash ?? 'none'}`);
            const treeResult = await sendToOffscreen({
              type: 'P2P_RESOLVE_TREE',
              data: {
                ownerAddress: follow.address,
                treeId: treeMeta.id,
                // Use infohash from forest metadata for direct download (bypasses DHT tree lookup)
                infoHash: treeMeta.infohash,
              },
            });

            if (!treeResult || !treeResult.ok) {
              console.warn(`[follow] Tree resolve failed for ${treeMeta.id}: ${treeResult?.error ?? 'no response'}`);
              continue;
            }

            if (!treeResult.data) {
              console.warn(`[follow] Tree ${treeMeta.id} not found in DHT`);
              continue;
            }

            const { tree, infoHash, seq: treeSeq } = treeResult.data as {
              tree: Tree;
              infoHash: string;
              seq: number;
            };

            console.log(`[follow] Got tree ${treeMeta.id}: ${tree.meta?.name ?? treeMeta.id}, infoHash=${infoHash}`);

            const cachedMeta: CachedTree = {
              ownerAddress: follow.address,
              treeId: treeMeta.id,
              treeName: tree.meta?.name,
              lastAccessed: Date.now(),
              totalSize: treeMeta.totalSize,
              infohash: infoHash,
              seq: treeSeq,
              pinned: false,
            };

            await store.cache.put(cachedMeta, tree);
            console.log(`[follow] Cached tree ${treeMeta.id}`);
          } catch (err) {
            console.error(`[follow] Failed to resolve tree ${treeMeta.id} from ${follow.address}:`, err);
          }
        }

        // Update follow record
        follow.lastSeenSeq = seq;
        follow.lastChecked = Date.now();
        follow.trackedTrees = publicTrees.map((t) => ({
          treeId: t.id,
          lastSeenSeq: seq,
          cached: true,
        }));
        await store.follows.update(follow);

        console.log(`[follow] Updated follow ${follow.address.slice(0, 16)} to seq=${seq}`);
      } catch (err) {
        console.error(`[follow] Failed to check updates for ${follow.address}:`, err);
      }
    }

    console.log('[follow] Update check complete');
  } finally {
    checkInFlight = false;
  }
}

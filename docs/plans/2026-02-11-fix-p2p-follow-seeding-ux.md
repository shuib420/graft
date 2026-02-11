# Fix P2P Follow/Seeding/Viewing UX — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fix the 10 bugs that make following users, viewing their trees, publishing, and seeding mostly broken.

**Architecture:** Targeted fixes across 8 files — no new files, no architectural changes. Each task is independent and can be committed separately.

**Tech Stack:** Preact, TypeScript, Chrome MV3 extension messaging, Dexie.js (IndexedDB)

---

## Task 1: Add cached-tree view rendering in App.tsx

**The bug:** Clicking a followed user's tree sets `view = { type: 'cached-tree' }`, but App.tsx has no render branch for it. Falls through to default (tree list).

**Files:**
- Modify: `apps/extension/entrypoints/sidepanel/App.tsx:107-122`

**Step 1: Add CachedTreeDetail component import and the view branch**

Before the `view.type === 'node'` check (line 107), add a `view.type === 'cached-tree'` branch. Use inline component since cached trees are read-only (no editing, no delete, no crosslinks — simpler than NodeDetail).

```tsx
// In App.tsx, add new component import at top:
import { CachedTreeView } from './components/CachedTreeView';

// Then before line 107, add:
if (view.type === 'cached-tree') {
  return (
    <div style="height: 100%; display: flex; flex-direction: column;">
      <CachedTreeView
        ownerAddress={view.ownerAddress}
        treeId={view.treeId}
        onBack={() => setView({ type: 'tree' })}
        onSelectNode={(ownerAddress, treeId, nodeId) =>
          setView({ type: 'cached-tree', ownerAddress, treeId })
        }
      />
      {saveDialog}
      {followDialog}
    </div>
  );
}
```

**Step 2: Create the CachedTreeView component**

Create: `apps/extension/entrypoints/sidepanel/components/CachedTreeView.tsx`

This component:
- Calls `CACHED_TREE_GET` to fetch `{ meta, tree }` (the tree includes `nodes` and `meta.name`)
- Renders a read-only tree browser with the tree name, node list, and snip content viewer
- Shows owner address, tree name, node count in header
- Renders node hierarchy like TreeList but read-only (no edit/delete)
- Clicking a snip node shows its content inline (title, source URL, text content)

```tsx
import { useState, useEffect } from 'preact/hooks';
import type { Address, TreeId, NodeId, Node, Tree } from '@kt/core';
import { sendMessage } from '../../../lib/messages';

interface CachedTreeViewProps {
  ownerAddress: Address;
  treeId: TreeId;
  onBack: () => void;
  onSelectNode?: (ownerAddress: Address, treeId: TreeId, nodeId: NodeId) => void;
}

export function CachedTreeView({ ownerAddress, treeId, onBack }: CachedTreeViewProps) {
  const [tree, setTree] = useState<Tree | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selectedNode, setSelectedNode] = useState<Node | null>(null);

  useEffect(() => {
    loadCachedTree();
  }, [ownerAddress, treeId]);

  async function loadCachedTree() {
    setLoading(true);
    setError(null);
    try {
      const result = await sendMessage('CACHED_TREE_GET', { ownerAddress, treeId });
      if (!result) {
        setError('Tree not found in cache');
        return;
      }
      setTree(result.tree);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tree');
    } finally {
      setLoading(false);
    }
  }

  function toggleExpanded(key: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  if (loading) {
    return (
      <div class="panel">
        <div class="empty-state">
          <span class="empty-state-text">Loading cached tree...</span>
        </div>
      </div>
    );
  }

  if (error || !tree) {
    return (
      <div class="panel">
        <div class="panel-header">
          <button class="btn btn-ghost btn-sm" onClick={onBack}>&larr; Back</button>
        </div>
        <div class="empty-state">
          <span class="empty-state-title">Cannot load tree</span>
          <span class="empty-state-text">{error || 'Tree data not available'}</span>
        </div>
      </div>
    );
  }

  const nodeMap = new Map<NodeId, Node>();
  for (const [id, node] of Object.entries(tree.nodes)) {
    nodeMap.set(id as NodeId, node);
  }
  const rootNode = nodeMap.get(tree.rootNodeId);

  function renderNode(node: Node, depth: number) {
    const isBranch = node.type === 'branch';
    const hasChildren = isBranch && node.children.length > 0;
    const isExpanded = expanded.has(node.id);
    const isSelected = selectedNode?.id === node.id;

    return (
      <li key={node.id}>
        <div
          class={`tree-item${isSelected ? ' selected' : ''}`}
          tabIndex={0}
          onClick={() => {
            if (isBranch && hasChildren) {
              toggleExpanded(node.id);
            } else if (node.type === 'snip') {
              setSelectedNode(node);
            }
          }}
        >
          <span class={`tree-item-toggle${isExpanded ? ' expanded' : ''}${!hasChildren ? ' hidden' : ''}`}>
            {'\u25B6'}
          </span>
          <span class="tree-item-icon">
            {isBranch ? '\u{1F4C1}' : '\u{1F4C4}'}
          </span>
          <span class={`tree-item-label${isBranch ? ' branch' : ''}`}>
            {node.title}
          </span>
          {isBranch && (
            <span class="tree-item-badge">{node.children.length}</span>
          )}
          {node.snip?.source.domain && (
            <span class="tree-item-meta">{node.snip.source.domain}</span>
          )}
        </div>
        {isExpanded && hasChildren && (
          <ul class="tree-group" role="group">
            {node.children
              .map((id) => nodeMap.get(id))
              .filter((n): n is Node => n !== undefined)
              .map((child) => renderNode(child, depth + 1))}
          </ul>
        )}
      </li>
    );
  }

  const rootChildren = rootNode
    ? rootNode.children.map((id) => nodeMap.get(id)).filter((n): n is Node => n !== undefined)
    : [];

  return (
    <div class="panel">
      <div class="panel-header">
        <div class="flex-row gap-2">
          <button class="btn btn-ghost btn-sm flex-shrink-0" onClick={onBack}>&larr;</button>
          <div class="flex-col flex-1" style="min-width: 0;">
            <span class="header-title truncate">{tree.meta.name}</span>
            <span class="meta-row" style="font-size: var(--text-xs);">
              {'\u{1F310}'} {ownerAddress.slice(0, 12)}... &middot; {tree.meta.snipCount} snips
            </span>
          </div>
        </div>
      </div>
      <div class="panel-content">
        {selectedNode ? (
          <div class="flex-col gap-3" style="padding: var(--space-4);">
            <div class="flex-row gap-2">
              <button class="btn btn-ghost btn-sm" onClick={() => setSelectedNode(null)}>&larr; Tree</button>
              <h2 class="detail-title flex-1">{selectedNode.title}</h2>
            </div>
            {selectedNode.snip?.source.url && (
              <div class="meta-row">
                <a class="meta-link truncate" href={selectedNode.snip.source.url} target="_blank" rel="noopener noreferrer">
                  {selectedNode.snip.source.domain || selectedNode.snip.source.url}
                </a>
              </div>
            )}
            {selectedNode.note && (
              <div class="snip-content">{selectedNode.note}</div>
            )}
          </div>
        ) : rootChildren.length === 0 ? (
          <div class="empty-state">
            <span class="empty-state-text">Empty tree</span>
          </div>
        ) : (
          <ul class="tree-view" role="tree">
            {rootChildren.map((node) => renderNode(node, 0))}
          </ul>
        )}
      </div>
    </div>
  );
}
```

**Step 3: Commit**

```bash
git add apps/extension/entrypoints/sidepanel/App.tsx apps/extension/entrypoints/sidepanel/components/CachedTreeView.tsx
git commit -m "feat: add cached-tree view for browsing followed users' trees"
```

---

## Task 2: Show tree names instead of IDs in FollowSection

**The bug:** `FollowSection.tsx:257` renders `{ct.treeId}` (a nanoid). The `CachedTree` type lacks `name`. But the stored data in Dexie IS `{ meta: CachedTree, tree: Tree }` — the tree name is in `tree.meta.name`. We need `listByOwner` to return names.

**Files:**
- Modify: `apps/extension/lib/storage/dexie-store.ts:404-415` (DexieCacheStore.listByOwner)
- Modify: `packages/core/src/types.ts:253-261` (CachedTree type — add optional `treeName`)
- Modify: `apps/extension/lib/services/follow-service.ts:149-157` (set treeName when caching)
- Modify: `apps/extension/entrypoints/sidepanel/components/FollowSection.tsx:256-258` (render name)

**Step 1: Add `treeName` field to CachedTree type**

In `packages/core/src/types.ts`, line 260, add:

```typescript
// After `pinned: boolean;` (line 260), add:
  treeName?: string;
```

**Step 2: Set `treeName` when caching in follow-service**

In `apps/extension/lib/services/follow-service.ts`, line 154, add:

```typescript
// Change the cachedMeta construction (lines 149-157) to:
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
```

**Step 3: Also extract treeName in listByOwner**

In `apps/extension/lib/storage/dexie-store.ts` line 411-413, update:

```typescript
    return rows.map((r) => {
      const { meta, tree } = JSON.parse(r.data) as { meta: CachedTree; tree: Tree };
      // Backfill treeName from tree data if not stored in meta
      if (!meta.treeName && tree?.meta?.name) {
        meta.treeName = tree.meta.name;
      }
      return meta;
    });
```

**Step 4: Render treeName in FollowSection**

In `apps/extension/entrypoints/sidepanel/components/FollowSection.tsx`, line 256-258:

```tsx
                          <span class="tree-item-label">
                            {ct.treeName || ct.treeId}
                          </span>
```

**Step 5: Commit**

```bash
git add packages/core/src/types.ts apps/extension/lib/services/follow-service.ts apps/extension/lib/storage/dexie-store.ts apps/extension/entrypoints/sidepanel/components/FollowSection.tsx
git commit -m "fix: show tree names instead of IDs in follow section"
```

---

## Task 3: Fix failed publishes silently marked as clean

**The bug:** In `publish-service.ts:86-106`, if `sendToOffscreen` returns `{ ok: false, error: '...' }`, `result?.infoHash` is falsy so the infohash update is skipped, but the item is still unconditionally marked `clean` at line 104. A failed publish is permanently lost from the queue.

**Files:**
- Modify: `apps/extension/lib/services/publish-service.ts:86-108`

**Step 1: Check `result.ok` before marking clean**

Replace lines 86-108 with:

```typescript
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
```

The existing catch block in `processPublishQueue` (line 51-56) already reverts to `dirty` on thrown errors, so this fix integrates cleanly.

**Step 2: Commit**

```bash
git add apps/extension/lib/services/publish-service.ts
git commit -m "fix: don't mark failed publishes as clean in queue"
```

---

## Task 4: Eliminate double-publish by cleaning queue entry in publishNow

**The bug:** Every tree mutation calls BOTH `markTreeDirty` (queue-based, 60s) in `tree-service.ts` AND `publishIfPublic` → `publishNow` (immediate, 3s) in `background.ts`. The tree is published twice — once immediately, once by the alarm.

**Files:**
- Modify: `apps/extension/entrypoints/background.ts:189-234` (publishNow — clean up queue entry)

**Step 1: Have `publishNow` mark the publish queue item as clean**

After the successful tree publish in `publishNow`, mark the queue item as clean so `processPublishQueue` doesn't re-publish it. Add after line 221 (after the `syncForests` call):

```typescript
    // Mark queue item as clean so alarm-based processPublishQueue doesn't re-publish
    const queueItem = await store.publishQueue.get(treeId);
    if (queueItem) {
      queueItem.status = 'clean';
      queueItem.lastPublished = Date.now();
      await store.publishQueue.update(queueItem);
    }
```

**Step 2: Commit**

```bash
git add apps/extension/entrypoints/background.ts
git commit -m "fix: prevent double-publish by marking queue clean after immediate publish"
```

---

## Task 5: Notify UI after alarm-triggered follow checks

**The bug:** `background.ts:758-760` — the `check-follows` alarm runs `checkFollowUpdates()` but never calls `notifyUI('FOLLOW_CHANGED')`. Periodic follow checks don't update the sidepanel.

**Files:**
- Modify: `apps/extension/entrypoints/background.ts:758-760`

**Step 1: Add notifyUI after alarm-triggered check**

Replace the `check-follows` alarm handler (lines 758-760):

```typescript
        case 'check-follows':
          await checkFollowUpdates(sendToOffscreen);
          notifyUI('FOLLOW_CHANGED');
          break;
```

**Step 2: Commit**

```bash
git add apps/extension/entrypoints/background.ts
git commit -m "fix: notify UI after alarm-triggered follow checks"
```

---

## Task 6: Fix resolveTree/resolveForest destroying actively seeded torrents

**The bug:** `torrent-manager.ts:216-246` — `client.add(infoHash)` returns the existing torrent if it's already seeded. Then `torrent.destroy()` on line 246 kills your own seed. Same for `resolveForest` line 303.

**Files:**
- Modify: `apps/extension/entrypoints/offscreen/torrent-manager.ts:215-248, 275-305`

**Step 1: Check if infohash is actively seeded before adding**

In `resolveTree`, before `client.add`, check if we're already seeding this infohash. If so, read the data from the existing torrent WITHOUT destroying it:

```typescript
    // Check if we're already seeding this infoHash — don't destroy our own seed
    const isOwnTorrent = Array.from(this.activeTorrents.values()).some(
      (t: any) => t.infoHash === infoHash,
    );

    // Download torrent
    const torrent = await new Promise<any>((resolve, reject) => {
      this.client.add(infoHash, { announce: TRACKERS } as any, (t: any) => {
        console.log(`[torrent-manager] resolveTree: torrent ready, ${t.files.length} files, ${t.numPeers} peers`);
        resolve(t);
      });
      setTimeout(() => reject(new Error('Torrent download timed out')), 60_000);
    });
```

Then at line 246, change `torrent.destroy()` to only destroy if it's not our own:

```typescript
    // Only destroy if we don't own this torrent (avoid killing our own seed)
    if (!isOwnTorrent) {
      torrent.destroy();
    }
```

Apply the same pattern to `resolveForest` (lines 275-305):

```typescript
    const isOwnTorrent = this.activeTorrents.has('__forest__') &&
      (this.activeTorrents.get('__forest__') as any).infoHash === infoHash;
```

And at line 303:

```typescript
    if (!isOwnTorrent) {
      torrent.destroy();
    }
```

**Step 2: Commit**

```bash
git add apps/extension/entrypoints/offscreen/torrent-manager.ts
git commit -m "fix: don't destroy own seeded torrents when resolving"
```

---

## Task 7: Fix torrent seed/add timeout race condition

**The bug:** `torrent-manager.ts:80-90` — setTimeout reject fires even after resolve. If torrent takes >30s, timeout rejects first, WebTorrent callback later resolves (ignored). The torrent IS created but never stored in `activeTorrents` — leaked forever.

**Files:**
- Modify: `apps/extension/entrypoints/offscreen/torrent-manager.ts:80-90, 136-144, 216-222, 276-282`

**Step 1: Clear timeout on resolve, destroy torrent on reject**

Replace all four timeout patterns with safe versions. For `publishTree` (line 80-90):

```typescript
    const torrent = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Torrent seed timed out'));
      }, 30_000);
      this.client.seed(files as any, {
        announce: TRACKERS,
        pieceLength,
      } as any, (t: any) => {
        clearTimeout(timer);
        console.log(`[torrent-manager] publishTree: torrent created, infoHash=${t.infoHash}`);
        resolve(t);
      });
    });
```

For `publishForest` (line 136-144):

```typescript
    const torrent = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Forest torrent seed timed out'));
      }, 30_000);
      this.client.seed(files as any, {
        announce: TRACKERS,
        pieceLength,
      } as any, (t: any) => {
        clearTimeout(timer);
        resolve(t);
      });
    });
```

For `resolveTree` (line 216-222):

```typescript
    const torrent = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Torrent download timed out'));
      }, 60_000);
      this.client.add(infoHash, { announce: TRACKERS } as any, (t: any) => {
        clearTimeout(timer);
        console.log(`[torrent-manager] resolveTree: torrent ready, ${t.files.length} files, ${t.numPeers} peers`);
        resolve(t);
      });
    });
```

For `resolveForest` (line 276-282):

```typescript
    const torrent = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Forest torrent download timed out'));
      }, 60_000);
      this.client.add(infoHash, { announce: TRACKERS } as any, (t: any) => {
        clearTimeout(timer);
        console.log(`[torrent-manager] resolveForest: torrent ready, ${t.files.length} files, ${t.numPeers} peers`);
        resolve(t);
      });
    });
```

**Step 2: Commit**

```bash
git add apps/extension/entrypoints/offscreen/torrent-manager.ts
git commit -m "fix: prevent torrent leak from timeout/resolve race condition"
```

---

## Task 8: Refresh expanded trees when TREE_CHANGED fires

**The bug:** `TreeList.tsx:142-149` — `TREE_CHANGED` deletes the treeId from `nodesCache` but never re-calls `loadTreeNodes` for expanded trees. Stale data shown until manually collapsed and re-expanded.

**Files:**
- Modify: `apps/extension/entrypoints/sidepanel/components/TreeList.tsx:138-156`

**Step 1: Reload nodes for expanded trees after cache invalidation**

Replace the `TREE_CHANGED` handler (lines 139-156):

```typescript
  useEffect(() => {
    function onMessage(message: { type: string; data?: { treeId?: TreeId } }) {
      if (message.type === 'TREE_CHANGED' && message.data?.treeId) {
        const changedTreeId = message.data.treeId;
        // Invalidate cached nodes for this tree
        setNodesCache((prev) => {
          const next = new Map(prev);
          next.delete(changedTreeId);
          return next;
        });
        loadTrees();
        // If this tree is currently expanded, reload its nodes
        if (expanded.has(changedTreeId)) {
          // Need to force reload by temporarily clearing cache then loading
          sendMessage('NODES_BY_TREE', { treeId: changedTreeId })
            .then((nodes) => {
              const nodeMap = new Map<NodeId, Node>();
              for (const node of nodes) {
                nodeMap.set(node.id, node);
              }
              setNodesCache((prev) => {
                const next = new Map(prev);
                next.set(changedTreeId, { nodes, nodeMap });
                return next;
              });
            })
            .catch((err) => console.error('Failed to reload tree nodes:', err));
        }
      }
    }

    browser.runtime.onMessage.addListener(onMessage);
    return () => {
      browser.runtime.onMessage.removeListener(onMessage);
    };
  }, [expanded]);
```

Note: dependency changed from `[]` to `[expanded]` so the closure captures the current expanded set.

**Step 2: Commit**

```bash
git add apps/extension/entrypoints/sidepanel/components/TreeList.tsx
git commit -m "fix: reload expanded tree nodes when TREE_CHANGED fires"
```

---

## Task 9: Fix publishIfPublic swallowing errors

**The bug:** `background.ts:241-264` — `publishIfPublic` returns `void` but starts a `.then()` chain with no `.catch()`. Errors become unhandled promise rejections.

**Files:**
- Modify: `apps/extension/entrypoints/background.ts:241-264`

**Step 1: Add error handling**

Replace lines 241-264:

```typescript
function publishIfPublic(treeId: string, immediate = false): void {
  getStore().trees.get(treeId).then((tree) => {
    if (!tree || tree.meta.visibility !== 'public') return;

    if (immediate) {
      // Clear any pending debounce
      const existing = publishTimers.get(treeId);
      if (existing) {
        clearTimeout(existing);
        publishTimers.delete(treeId);
      }
      publishNow(treeId).catch((err) => {
        console.error(`[background] Immediate publish failed for ${treeId}:`, err);
      });
    } else {
      // Debounce: cancel previous timer, set new one
      const existing = publishTimers.get(treeId);
      if (existing) clearTimeout(existing);
      publishTimers.set(treeId, setTimeout(() => {
        publishTimers.delete(treeId);
        publishNow(treeId).catch((err) => {
          console.error(`[background] Debounced publish failed for ${treeId}:`, err);
        });
      }, PUBLISH_DEBOUNCE_MS));
    }
  }).catch((err) => {
    console.error(`[background] publishIfPublic check failed for ${treeId}:`, err);
  });
}
```

**Step 2: Commit**

```bash
git add apps/extension/entrypoints/background.ts
git commit -m "fix: add error handling to publishIfPublic to prevent silent failures"
```

---

## Task 10: Prevent P2P_CONNECT from destroying all seeds without reseeding

**The bug:** `offscreen/main.ts:48-76` — every `P2P_CONNECT` destroys the existing torrentManager (kills all seeds). Sidepanel sends `P2P_CONNECT` on gate=ready. `ensureP2PConnected` also triggers it. Seeds are silently lost with no reseed outside the heartbeat path.

**Files:**
- Modify: `apps/extension/entrypoints/offscreen/main.ts:48-76`

**Step 1: Skip destroy/recreate if already connected**

Replace the `P2P_CONNECT` handler (lines 48-76):

```typescript
    case 'P2P_CONNECT': {
      // If already connected with active resolver and torrent manager, skip reconnect
      if (resolver?.isConnected() && torrentManager) {
        console.log('[offscreen] P2P already connected, skipping reconnect');
        return { ok: true };
      }

      // Destroy old instances to prevent leaks on reconnect
      if (torrentManager) {
        torrentManager.destroy();
        torrentManager = null;
      }
      if (resolver) {
        await resolver.disconnect();
        resolver = null;
      }

      const relays = message.data?.relays as string[] | undefined;
      resolver = new WebSocketResolver(relays);

      // Set up push notification handler
      resolver.onUpdate((notification) => {
        console.log(`[offscreen] Push update for target ${notification.target.slice(0, 16)}... seq=${notification.seq}`);
        chrome.runtime.sendMessage({
          type: 'P2P_UPDATE_RECEIVED',
          data: { target: notification.target, seq: notification.seq, v: notification.v },
        }).catch(() => {});
      });

      await resolver.connect();
      torrentManager = new TorrentManager(resolver);
      return { ok: true };
    }
```

**Step 2: Commit**

```bash
git add apps/extension/entrypoints/offscreen/main.ts
git commit -m "fix: skip P2P reconnect if already connected, prevent seed loss"
```

---

## Execution Order

Tasks are independent. Recommended order by impact:

1. **Task 1** — Cached tree view (unlocks the entire "view followed trees" flow)
2. **Task 2** — Tree names in follow section (makes follow list usable)
3. **Task 3** — Fix failed publish losing dirty state (publish reliability)
4. **Task 5** — Notify UI after alarm follow checks (follow refresh)
5. **Task 8** — Refresh expanded trees on change (local UX)
6. **Task 4** — Eliminate double-publish (resource waste)
7. **Task 6** — Don't destroy own seeds when resolving (seed stability)
8. **Task 7** — Fix torrent timeout race (torrent leak)
9. **Task 10** — Skip reconnect if connected (seed persistence)
10. **Task 9** — Error handling in publishIfPublic (debugging)

## Files Changed Summary

| File | Tasks |
|------|-------|
| `apps/extension/entrypoints/sidepanel/App.tsx` | 1 |
| `apps/extension/entrypoints/sidepanel/components/CachedTreeView.tsx` | 1 (new) |
| `apps/extension/entrypoints/sidepanel/components/FollowSection.tsx` | 2 |
| `apps/extension/entrypoints/sidepanel/components/TreeList.tsx` | 8 |
| `apps/extension/entrypoints/background.ts` | 4, 5, 9 |
| `apps/extension/entrypoints/offscreen/main.ts` | 10 |
| `apps/extension/entrypoints/offscreen/torrent-manager.ts` | 6, 7 |
| `apps/extension/lib/services/publish-service.ts` | 3 |
| `apps/extension/lib/services/follow-service.ts` | 2 |
| `apps/extension/lib/storage/dexie-store.ts` | 2 |
| `packages/core/src/types.ts` | 2 |

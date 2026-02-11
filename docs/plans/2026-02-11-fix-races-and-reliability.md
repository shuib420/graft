# Fix Races, BEP 44/46 Compliance, and Reliability — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fix the 12 remaining app-breaking bugs: race conditions, identity loss on SW restart, BEP 44/46 spec compliance, XSS, and capture timing.

**Architecture:** Surgical fixes to existing files. No new modules. Races fixed with Dexie transactions, in-flight guards, and circular-move validation. Identity persistence via auto-re-unlock from encrypted storage. BEP 44 target computation verified against spec. XSS fixed with DOMPurify.

**Tech Stack:** TypeScript, Dexie.js, tweetnacl, DOMPurify (new dep), @noble/hashes

---

## Context for Implementer

This is a Chrome MV3 extension using:
- **Service worker** (`background.ts`) — event dispatch, can be killed after ~30s idle and restart
- **Offscreen document** (`offscreen/`) — WebTorrent P2P engine, WebSocket DHT relay bridge
- **Side panel** (`sidepanel/`) — Preact UI (NOT React — use `preact/hooks`)
- **Dexie.js** — IndexedDB wrapper, supports `db.transaction('rw', [tables], async () => {...})`
- **Message passing** — typed `browser.runtime.sendMessage` between contexts

The codebase has NO tests. All verification is manual (load extension, check console, test UX).

---

### Task 1: Auto-re-unlock identity on service worker restart

**Problem:** `identity-service.ts:17` stores identity in a module-level variable. MV3 service workers restart frequently (after ~30s idle). On restart, `currentIdentity = null` and all P2P ops silently fail.

**Files:**
- Modify: `apps/extension/lib/services/identity-service.ts`
- Modify: `apps/extension/entrypoints/background.ts`

**Step 1: Add `tryAutoUnlock()` to identity-service.ts**

After the existing `unlock()` function (after line 79), add:

```typescript
/**
 * Attempt to re-unlock identity from session storage.
 * Called on service worker restart to restore identity without user interaction.
 * Uses chrome.storage.session which persists across SW restarts but not browser restarts.
 */
export async function tryAutoUnlock(): Promise<boolean> {
  if (currentIdentity) return true; // Already unlocked

  try {
    const session = await chrome.storage.session.get('_ik');
    const passphrase = session._ik;
    if (!passphrase) return false;

    return await unlock(passphrase);
  } catch {
    return false;
  }
}
```

**Step 2: Store passphrase in session storage on successful unlock/setup**

Modify `setup()` — after `currentIdentity = identity;` (line 54), add:
```typescript
  await chrome.storage.session.set({ _ik: passphrase });
```

Modify `unlock()` — after `currentIdentity = { ... };` (line 77), add:
```typescript
  await chrome.storage.session.set({ _ik: passphrase });
```

Modify `lock()` — after `currentIdentity = null;` (line 31), add:
```typescript
  chrome.storage.session.remove('_ik').catch(() => {});
```

**Step 3: Call `tryAutoUnlock()` at the start of background message handling**

In `background.ts`, modify `handleMessage()` (line 279). Before the `switch` statement, add:

```typescript
  // Auto-re-unlock identity if service worker was restarted
  if (!isUnlocked()) {
    const { tryAutoUnlock } = await import('../lib/services/identity-service');
    await tryAutoUnlock();
  }
```

Also add `tryAutoUnlock` call in `startHeartbeat` — after the offscreen re-creation in the heartbeat interval (around line 720), so that re-seeding works after SW restart.

**Step 4: Verify manually**

1. Load extension, set up identity, make a tree public
2. Wait 60+ seconds for SW to idle-kill
3. Open side panel — P2P operations should work without manual re-unlock
4. Check console: should see `tryAutoUnlock` succeeding

**Step 5: Commit**

```bash
git add apps/extension/lib/services/identity-service.ts apps/extension/entrypoints/background.ts
git commit -m "fix: auto-re-unlock identity on service worker restart via session storage"
```

---

### Task 2: Guard `setup()` against concurrent calls

**Problem:** `identity-service.ts:49-57` — No in-flight guard. Concurrent calls generate two identities; one overwrites the other.

**Files:**
- Modify: `apps/extension/lib/services/identity-service.ts`

**Step 1: Add in-flight guard**

At the top of the file, after `let currentIdentity` (line 17), add:
```typescript
let setupInFlight = false;
```

**Step 2: Wrap `setup()` with guard**

Replace the `setup()` function body:

```typescript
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
```

**Step 3: Commit**

```bash
git add apps/extension/lib/services/identity-service.ts
git commit -m "fix: guard identity setup() against concurrent calls"
```

---

### Task 3: Wrap `markDirty()` in a Dexie transaction

**Problem:** `dexie-store.ts:451-462` — Check-then-add not atomic. Two concurrent mutations can both find no entry and both try to `add`, one fails silently and the tree never gets published.

**Files:**
- Modify: `apps/extension/lib/storage/dexie-store.ts`

**Step 1: Wrap in transaction**

Replace the `markDirty()` method in `DexiePublishQueueStore` (lines 451-463):

```typescript
  async markDirty(treeId: TreeId): Promise<void> {
    await this.db.transaction('rw', this.db.publishQueue, async () => {
      const existing = await this.db.publishQueue.get(treeId);
      if (existing) {
        await this.db.publishQueue.update(treeId, { status: 'dirty' });
      } else {
        await this.db.publishQueue.add({
          treeId,
          status: 'dirty',
          debounceUntil: 0,
          lastPublished: 0,
        });
      }
    });
  }
```

**Step 2: Commit**

```bash
git add apps/extension/lib/storage/dexie-store.ts
git commit -m "fix: wrap markDirty() in Dexie transaction to prevent lost publish marks"
```

---

### Task 4: Add concurrency guard to `processPublishQueue` and `publishTreeNow`

**Problem:** `publish-service.ts:30-57` — The alarm fires `processPublishQueue()` while a direct `publishTreeNow()` is in flight. Both try to publish the same tree simultaneously, causing double torrent creation and status corruption.

**Files:**
- Modify: `apps/extension/lib/services/publish-service.ts`

**Step 1: Add in-flight set**

At the top of the file, after the `DEBOUNCE_SECONDS` constant (line 9), add:

```typescript
const publishingTrees = new Set<TreeId>();
```

**Step 2: Guard `publishTreeNow()`**

At the beginning of `publishTreeNow()` (after line 66), add:

```typescript
  if (publishingTrees.has(treeId)) {
    console.log(`[publish] Skipping ${treeId} — already publishing`);
    return;
  }
  publishingTrees.add(treeId);
```

At the very end of the function (wrap the entire body after the guard check in a `try/finally`):

```typescript
  try {
    // ... existing body from "const store = getStore();" through the end ...
  } finally {
    publishingTrees.delete(treeId);
  }
```

**Step 3: Also guard the `processPublishQueue` loop**

In the "2. Publish items that have finished debouncing" loop (line 46-57), before `await publishTreeNow(...)`, add:

```typescript
    if (publishingTrees.has(item.treeId)) continue;
```

**Step 4: Commit**

```bash
git add apps/extension/lib/services/publish-service.ts
git commit -m "fix: add concurrency guard to prevent double tree publishing"
```

---

### Task 5: Add concurrency guard to `checkFollowUpdates`

**Problem:** `follow-service.ts:66-183` — Multiple triggers (alarm, push notification, manual add) can overlap, causing double downloads and interleaved writes to IndexedDB.

**Files:**
- Modify: `apps/extension/lib/services/follow-service.ts`

**Step 1: Add in-flight guard**

At the top of the file, after the imports (line 3), add:

```typescript
let checkInFlight = false;
```

**Step 2: Guard the function**

At the beginning of `checkFollowUpdates()` (after line 67), add:

```typescript
  if (checkInFlight) {
    console.log('[follow] Update check already in progress, skipping');
    return;
  }
  checkInFlight = true;
```

Wrap the entire existing body in `try/finally`:

```typescript
  try {
    // ... existing body ...
  } finally {
    checkInFlight = false;
  }
```

**Step 3: Commit**

```bash
git add apps/extension/lib/services/follow-service.ts
git commit -m "fix: add concurrency guard to checkFollowUpdates to prevent overlapping checks"
```

---

### Task 6: Make `createBranch` and `createSnip` atomic

**Problem:** `tree-service.ts:103-195` — Three separate DB operations (create node, update parent, update tree meta). If step 2 fails, parent's children array points to non-existent node, breaking the tree view.

**Files:**
- Modify: `apps/extension/lib/storage/dexie-store.ts`
- Modify: `apps/extension/lib/services/tree-service.ts`

**Step 1: Add a `createNodeAtomic` method to `DexieNodeStore`**

After the `create()` method in `DexieNodeStore` (line 195), add:

```typescript
  async createWithParentUpdate(treeId: TreeId, node: Node, parentId: NodeId): Promise<void> {
    await this.db.transaction('rw', this.db.nodes, async () => {
      // Create the node
      await this.db.nodes.add({
        id: this.key(treeId, node.id),
        treeId,
        nodeId: node.id,
        parentId: node.parentId,
        type: node.type,
        title: node.title,
        data: JSON.stringify(node),
        created: node.created,
        updated: node.updated,
      });

      // Update parent's children array
      const parentRow = await this.db.nodes.get(this.key(treeId, parentId));
      if (!parentRow) throw new Error(`Parent node ${parentId} not found in tree ${treeId}`);
      const parent: Node = JSON.parse(parentRow.data);
      parent.children.push(node.id);
      parent.updated = node.created;
      await this.db.nodes.put({
        id: this.key(treeId, parent.id),
        treeId,
        nodeId: parent.id,
        parentId: parent.parentId,
        type: parent.type,
        title: parent.title,
        data: JSON.stringify(parent),
        created: parent.created,
        updated: parent.updated,
      });
    });
  }
```

**Step 2: Update `INodeStore` interface**

In `packages/core/src/types.ts`, add to `INodeStore`:
```typescript
  createWithParentUpdate?(treeId: TreeId, node: Node, parentId: NodeId): Promise<void>;
```

**Step 3: Refactor `createBranch` in tree-service.ts**

Replace lines 122-130 (the non-atomic create + parent update) with:

```typescript
  if (store.nodes.createWithParentUpdate) {
    await store.nodes.createWithParentUpdate(treeId, node, parentId);
  } else {
    await store.nodes.create(treeId, node);
    const parent = await store.nodes.get(treeId, parentId);
    if (!parent) throw new Error(`Parent node ${parentId} not found in tree ${treeId}`);
    parent.children.push(nodeId);
    parent.updated = now;
    await store.nodes.update(treeId, parent);
  }
```

**Step 4: Same refactor for `createSnip`**

Replace lines 170-178 with the same pattern:

```typescript
  if (store.nodes.createWithParentUpdate) {
    await store.nodes.createWithParentUpdate(treeId, node, parentId);
  } else {
    await store.nodes.create(treeId, node);
    const parent = await store.nodes.get(treeId, parentId);
    if (!parent) throw new Error(`Parent node ${parentId} not found in tree ${treeId}`);
    parent.children.push(nodeId);
    parent.updated = now;
    await store.nodes.update(treeId, parent);
  }
```

**Step 5: Commit**

```bash
git add apps/extension/lib/storage/dexie-store.ts apps/extension/lib/services/tree-service.ts packages/core/src/types.ts
git commit -m "fix: make createBranch/createSnip atomic with Dexie transaction"
```

---

### Task 7: Fix `move()` off-by-one and add circular move validation

**Problem 1:** `dexie-store.ts:215-244` — When moving a node within the same parent, after removing from `children`, the insertion index may be wrong (off-by-one).

**Problem 2:** `tree-service.ts:293-308` — `moveNode()` doesn't validate against circular moves. Dragging a parent into its own child creates an infinite loop.

**Files:**
- Modify: `apps/extension/lib/storage/dexie-store.ts`
- Modify: `apps/extension/lib/services/tree-service.ts`

**Step 1: Fix off-by-one in `DexieNodeStore.move()`**

Replace the `move()` method body (lines 215-244):

```typescript
  async move(treeId: TreeId, nodeId: NodeId, newParentId: NodeId, index: number): Promise<void> {
    await this.db.transaction('rw', this.db.nodes, async () => {
      const node = await this.get(treeId, nodeId);
      if (!node) throw new Error(`Node ${nodeId} not found`);

      const oldParentId = node.parentId;
      const sameParent = oldParentId === newParentId;

      // Remove from old parent's children
      if (oldParentId) {
        const oldParent = await this.get(treeId, oldParentId);
        if (oldParent) {
          const oldIndex = oldParent.children.indexOf(nodeId);
          oldParent.children = oldParent.children.filter((id) => id !== nodeId);
          oldParent.updated = Date.now();

          if (sameParent) {
            // Adjust index: if removing from before insertion point, shift down
            const adjustedIndex = oldIndex < index ? index - 1 : index;
            oldParent.children.splice(adjustedIndex, 0, nodeId);
            await this.update(treeId, oldParent);
            // Update node timestamp
            node.updated = Date.now();
            await this.update(treeId, node);
            return; // Done — same parent, no parentId change needed
          }

          await this.update(treeId, oldParent);
        }
      }

      // Add to new parent's children at index
      const newParent = await this.get(treeId, newParentId);
      if (!newParent) throw new Error(`Parent ${newParentId} not found`);
      newParent.children.splice(index, 0, nodeId);
      newParent.updated = Date.now();
      await this.update(treeId, newParent);

      // Update node's parentId
      node.parentId = newParentId;
      node.updated = Date.now();
      await this.update(treeId, node);
    });
  }
```

**Step 2: Add circular move validation in `moveNode()`**

In `tree-service.ts`, replace the `moveNode` function (lines 293-308):

```typescript
export async function moveNode(
  treeId: TreeId,
  nodeId: NodeId,
  newParentId: NodeId,
  index: number,
): Promise<void> {
  if (nodeId === newParentId) {
    throw new Error('Cannot move a node into itself');
  }

  // Circular move check: walk from newParentId up to root,
  // ensure nodeId is not an ancestor of newParentId
  const store = getStore();
  let current = await store.nodes.get(treeId, newParentId);
  while (current && current.parentId !== null) {
    if (current.parentId === nodeId) {
      throw new Error('Cannot move a node into its own descendant');
    }
    current = await store.nodes.get(treeId, current.parentId);
  }

  await store.nodes.move(treeId, nodeId, newParentId, index);

  const tree = await store.trees.get(treeId);
  if (tree) {
    tree.meta.updated = Date.now();
    await store.trees.update(tree);
  }
  await markTreeDirty(treeId);
}
```

**Step 3: Commit**

```bash
git add apps/extension/lib/storage/dexie-store.ts apps/extension/lib/services/tree-service.ts
git commit -m "fix: correct move() off-by-one for same-parent reorder and prevent circular moves"
```

---

### Task 8: Add DHT timeout to relay `put`/`get`

**Problem:** `relay.ts:178-190` — The DHT `put`/`get` callbacks may never fire. A single slow lookup hangs the offscreen document forever.

**Files:**
- Modify: `packages/relay/src/relay.ts`

**Step 1: Add timeout to `put` handler**

Replace the `put` case Promise (lines 178-191) with:

```typescript
      case 'put': {
        if (!msg.k || !msg.v || msg.seq === undefined || !msg.sig) {
          return { id: msg.id, ok: false, error: 'Missing put params' };
        }
        const putOpts: Record<string, unknown> = {
          k: Buffer.from(msg.k, 'hex'),
          v: Buffer.from(msg.v, 'hex'),
          seq: msg.seq,
          sig: Buffer.from(msg.sig, 'hex'),
        };
        if (msg.salt) {
          putOpts.salt = Buffer.from(msg.salt, 'hex');
        }

        return new Promise<RelayResponse>((resolve) => {
          const timer = setTimeout(() => {
            resolve({ id: msg.id, ok: false, error: 'DHT put timed out' });
          }, 30_000);

          this.dht.put(putOpts, (err: Error | null, hash: Buffer) => {
            clearTimeout(timer);
            if (err) {
              resolve({ id: msg.id, ok: false, error: err.message });
            } else {
              const targetHex = hash.toString('hex');
              resolve({ id: msg.id, ok: true, hash: targetHex });
              this.notifySubscribers(targetHex, msg.seq!, msg.v!, sender);
            }
          });
        });
      }
```

**Step 2: Add timeout to `get` handler**

Replace the `get` case Promise (lines 198-219) with:

```typescript
      case 'get': {
        if (!msg.target) {
          return { id: msg.id, ok: false, error: 'Missing target' };
        }

        return new Promise<RelayResponse>((resolve) => {
          const timer = setTimeout(() => {
            resolve({ id: msg.id, ok: false, error: 'DHT get timed out' });
          }, 30_000);

          this.dht.get(Buffer.from(msg.target!, 'hex'), (err: Error | null, res: any) => {
            clearTimeout(timer);
            if (err) {
              resolve({ id: msg.id, ok: false, error: err.message });
            } else if (!res) {
              resolve({ id: msg.id, ok: true, data: undefined });
            } else {
              resolve({
                id: msg.id,
                ok: true,
                data: {
                  k: Buffer.from(res.k).toString('hex'),
                  v: Buffer.from(res.v).toString('hex'),
                  seq: res.seq,
                  sig: Buffer.from(res.sig).toString('hex'),
                  salt: res.salt ? Buffer.from(res.salt).toString('hex') : undefined,
                },
              });
            }
          });
        });
      }
```

**Step 3: Commit**

```bash
git add packages/relay/src/relay.ts
git commit -m "fix: add 30s timeout to DHT put/get to prevent relay from hanging forever"
```

---

### Task 9: Verify and fix BEP 44 target computation (spec compliance)

**Problem:** `resolver.ts:52-58` computes `target = SHA-1(publicKey + salt)`. BEP 44 spec confirms this IS correct for salted items. However, the relay's `notifySubscribers` uses the hash returned by `dht.put()` which is the target. The client subscribes to `computeTarget(pubKey)` (no salt) for forest — but for individual tree subscriptions, the target needs salt. Need to verify the full chain.

**Files:**
- Modify: `packages/core/src/resolver.ts` (potentially — verify first)
- Modify: `apps/extension/entrypoints/background.ts`

**Step 1: Verify `computeTarget` matches BEP 44 spec**

BEP 44 says:
- Without salt: `target = SHA-1(publicKey)` ← 32 bytes of ed25519 public key
- With salt: `target = SHA-1(publicKey + salt)` ← concatenation

Current implementation in `resolver.ts:52-58`:
```typescript
export function computeTarget(publicKey: Uint8Array, salt?: Uint8Array): string {
  const input = salt ? concatBytes(publicKey, salt) : publicKey;
  const hash = sha1(input);
  return Array.from(hash).map((b) => b.toString(16).padStart(2, '0')).join('');
}
```

This IS correct per BEP 44. No change needed to `computeTarget`.

**Step 2: Fix subscription targets — subscribe to BOTH forest and tree targets**

In `background.ts`, the `subscribeToFollows()` function (line 129-144) only subscribes to forest targets (no salt). This means we get push notifications when someone updates their forest, but NOT when they update individual trees. Since the forest is always re-published after a tree publish, forest-only subscription is actually sufficient.

However, the real issue is: when the user first follows someone and there are no cached trees yet, the initial `checkFollowUpdates` resolves the forest, then tries to resolve each tree. If the forest seq hasn't changed (because the follow was just added with `lastSeenSeq: 0`), it will download all trees. This works correctly.

**Verify the value stored in DHT matches BEP 46:**

BEP 46 says the value should be: `{"ih": "<20-byte infohash>"}` (bencoded dict).

Current implementation in `torrent-manager.ts` stores just raw infohash bytes (20 bytes), NOT the BEP 46 dict wrapper. This deviates from BEP 46 but is self-consistent (both publish and resolve use the same format). Since this is a private DHT relay (not public BEP 46 compatible), this is acceptable.

**However**, if we want BEP 46 compatibility for interop with standard BEP 46 clients:

The `v` field should be: `benEncode({ ih: infoHashBytes })` instead of raw `infoHashBytes`.

For now, since this is a closed system, leave as-is but add a comment documenting the deviation.

**Step 3: Add spec compliance comment to `torrent-manager.ts`**

In `torrent-manager.ts`, add a comment above `publishTree`'s signing section (before line 96):

```typescript
    // NOTE: BEP 46 specifies v = bencode({"ih": <20-byte infohash>}).
    // We store raw infohash bytes for simplicity since our relay is private.
    // For public BEP 46 interop, wrap in: benEncode({ ih: infoHashBytes })
```

**Step 4: Add spec compliance comment to `resolver.ts`**

In `resolver.ts`, update the JSDoc on `computeTarget` (replace lines 47-51):

```typescript
/**
 * Compute the BEP 44 target hash for a mutable item.
 * Per BEP 44: target = SHA-1(publicKey) when no salt,
 *             target = SHA-1(publicKey + salt) when salt provided.
 * Salt is the raw bytes (e.g. UTF-8 encoded treeId for per-tree entries).
 */
```

**Step 5: Commit**

```bash
git add packages/core/src/resolver.ts apps/extension/entrypoints/offscreen/torrent-manager.ts
git commit -m "docs: add BEP 44/46 spec compliance comments, verify target computation"
```

---

### Task 10: Sanitize HTML to prevent XSS in NodeDetail

**Problem:** `NodeDetail.tsx:501` — `dangerouslySetInnerHTML={{ __html: displayHtml }}` renders captured HTML from web pages with extension permissions. Scripts, event handlers, and `javascript:` URLs all execute.

**Files:**
- Modify: `apps/extension/package.json` (add DOMPurify dependency)
- Modify: `apps/extension/entrypoints/sidepanel/components/NodeDetail.tsx`

**Step 1: Install DOMPurify**

```bash
cd /home/shuib2/projekty/graft && pnpm add -F @graft/extension dompurify && pnpm add -D -F @graft/extension @types/dompurify
```

**Step 2: Add sanitization to NodeDetail.tsx**

At the top of `NodeDetail.tsx`, add import:
```typescript
import DOMPurify from 'dompurify';
```

Find the line where `displayHtml` is set/used. It's likely derived from blob data. Find where the HTML content is prepared and sanitize it before assignment. Search for where `displayHtml` is assigned — it will be something like:

```typescript
const displayHtml = ... // some HTML string from blob/snip data
```

Wrap it:
```typescript
const displayHtml = rawHtml ? DOMPurify.sanitize(rawHtml, {
  ALLOWED_TAGS: ['p', 'br', 'b', 'i', 'em', 'strong', 'a', 'ul', 'ol', 'li',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'code', 'pre',
    'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img', 'span', 'div',
    'mark', 'sup', 'sub', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'hr'],
  ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'class', 'id', 'target',
    'rel', 'colspan', 'rowspan', 'width', 'height'],
  ALLOW_DATA_ATTR: false,
}) : null;
```

Also fix the `title` attribute injection at `NodeDetail.tsx:74-90` — the `applyTextHighlights` function builds `<mark title="${linkedTitle}">` where `linkedTitle` is unescaped. Add escaping:

```typescript
function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
```

Use `escapeAttr(linkedTitle)` in the mark tag template.

**Step 3: Commit**

```bash
git add apps/extension/package.json apps/extension/entrypoints/sidepanel/components/NodeDetail.tsx pnpm-lock.yaml
git commit -m "fix: sanitize captured HTML with DOMPurify to prevent XSS"
```

---

### Task 11: Fix CAPTURE_READY race condition

**Problem:** `background.ts:835-842` — After opening the side panel, a 300ms `setTimeout` fires `CAPTURE_READY`. The side panel may not have mounted its message listener yet, causing the capture to silently fail.

**Files:**
- Modify: `apps/extension/entrypoints/background.ts`

**Step 1: Replace setTimeout with retry loop**

Find both instances of the `setTimeout(() => { ... CAPTURE_READY ... }, 300)` pattern (lines 835-842 and 878-885). Replace each with a retry loop:

```typescript
      // Retry sending CAPTURE_READY until side panel listener is ready
      const sendCaptureReady = async (captureData: any, maxRetries = 5, delay = 200) => {
        for (let i = 0; i < maxRetries; i++) {
          try {
            await browser.runtime.sendMessage({
              type: 'CAPTURE_READY',
              data: captureData,
            });
            return; // Success
          } catch {
            // Side panel not ready yet
            if (i < maxRetries - 1) {
              await new Promise((r) => setTimeout(r, delay));
            }
          }
        }
        console.warn('[background] CAPTURE_READY: side panel never acknowledged after retries');
      };
```

Extract this as a helper function near the top of `defineBackground()` and use it in both locations:

```typescript
      // Instead of setTimeout(() => { ... }, 300):
      sendCaptureReady(captureData);
```

Note: Remove the `setTimeout` wrappers and call `sendCaptureReady` directly (it handles its own delays).

**Step 2: Commit**

```bash
git add apps/extension/entrypoints/background.ts
git commit -m "fix: replace CAPTURE_READY setTimeout with retry loop for reliable delivery"
```

---

### Task 12: Fix `debounceUntil` coercion bug

**Problem:** `dexie-store.ts:446-448` — `debounceUntil: row.debounceUntil || undefined` uses `||` instead of `??`. When `debounceUntil` is `0` (falsy), it becomes `undefined`, losing the timing data. Same issue with `lastPublished`.

**Files:**
- Modify: `apps/extension/lib/storage/dexie-store.ts`

**Step 1: Fix the `get()` method**

In `DexiePublishQueueStore.get()` (around lines 440-449), replace:

```typescript
      debounceUntil: row.debounceUntil || undefined,
      lastPublished: row.lastPublished || undefined,
```

With:

```typescript
      debounceUntil: row.debounceUntil ?? undefined,
      lastPublished: row.lastPublished ?? undefined,
```

**Step 2: Fix the `listByStatus()` method**

In `DexiePublishQueueStore.listByStatus()` (around lines 474-482), replace:

```typescript
      debounceUntil: r.debounceUntil || undefined,
      lastPublished: r.lastPublished || undefined,
```

With:

```typescript
      debounceUntil: r.debounceUntil ?? undefined,
      lastPublished: r.lastPublished ?? undefined,
```

**Step 3: Commit**

```bash
git add apps/extension/lib/storage/dexie-store.ts
git commit -m "fix: use nullish coalescing for debounceUntil/lastPublished to preserve zero values"
```

---

## Summary

| Task | Bug | Severity | File(s) |
|------|-----|----------|---------|
| 1 | Identity lost on SW restart | Critical | identity-service.ts, background.ts |
| 2 | setup() race condition | High | identity-service.ts |
| 3 | markDirty() race condition | High | dexie-store.ts |
| 4 | Publish queue/immediate race | High | publish-service.ts |
| 5 | checkFollowUpdates overlap | High | follow-service.ts |
| 6 | createBranch/createSnip not atomic | High | dexie-store.ts, tree-service.ts, types.ts |
| 7 | move() off-by-one + circular moves | High | dexie-store.ts, tree-service.ts |
| 8 | DHT put/get hangs forever | High | relay.ts |
| 9 | BEP 44/46 spec verification | Medium | resolver.ts, torrent-manager.ts |
| 10 | XSS via dangerouslySetInnerHTML | Critical (security) | NodeDetail.tsx, package.json |
| 11 | CAPTURE_READY timing race | Medium | background.ts |
| 12 | debounceUntil coercion bug | Medium | dexie-store.ts |

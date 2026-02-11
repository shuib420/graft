# Codebase Audit — Resolved Issues

Issues that have been fixed, organized by when they were addressed.

---

## Round 1 (Phase 2 PR)

1. **syncForest() leaks private tree metadata to DHT** — FIXED: split into public/private forests with NaCl encryption
2. **SeqStore.increment() not atomic** — FIXED: wrapped in Dexie transaction
3. **publishTreeNow() doesn't store infohash** — FIXED: captures and stores result.infoHash
4. **TREE_DELETE doesn't stop seeding or republish forest** — FIXED: sends P2P_STOP_SEEDING + republishes
5. **Dual publish on visibility change** — FIXED: removed redundant markTreeDirty from setTreeVisibility
6. **Blob put/delete TOCTOU race** — FIXED: wrapped in Dexie transactions
7. **TREE_RENAME doesn't trigger publish** — FIXED: added publishIfPublic after rename

---

## Round 2 (P2P/Follow/Seeding UX fix)

### CRITICAL / HIGH

- **App.tsx:17-20** — `cached-tree` view type declared but never rendered. Clicking a followed user's tree did nothing. **FIXED:** Created `CachedTreeView` component and added render branch in App.tsx. (commit `20fb648`)
- **torrent-manager.ts:216-222** — Torrents not destroyed on timeout. Resource leak accumulates. **FIXED:** Clear timeout inside resolve callback in all 4 Promise patterns to prevent leaked torrents. (commit `12d3521`)
- **torrent-manager.ts:216-246, 276-305** — `resolveTree`/`resolveForest` could destroy actively seeded torrents via `client.add` returning existing torrent then `torrent.destroy()`. **FIXED:** Check if infohash is actively seeded before destroying. (commit `12d3521`)

### MEDIUM

- **publish-service.ts (entire file)** — Dual publish mechanism: queue+alarm AND direct immediate publish both active. Every public mutation publishes twice. **FIXED:** `publishNow` now marks queue item as clean after successful publish, preventing alarm-based re-publish. (commit `3736691`)
- **publish-service.ts:63-107** — `publishTreeNow()` sets status to `publishing` then `clean` without checking `result.ok`. Failed publishes permanently lost from queue. **FIXED:** Added `result.ok` check; throws error on failure so catch block reverts to dirty. (commit `3736691`)
- **background.ts:243-266** — `publishIfPublic` swallows errors silently (no `.catch()`). **FIXED:** Added `.catch()` handlers to all promise chains. (commit `3736691`)
- **messages.ts** — `P2P_UPDATE_RECEIVED`, `FOLLOW_CHANGED` not in MessageType union. **FIXED:** Both types already added to `MessageType` and `MessageMap`. (pre-existing fix, verified)
- **P2P_CONNECT destroyed all seeds on reconnect** — Sidepanel sends `P2P_CONNECT` on every `gate=ready`, destroying all active torrents. **FIXED:** Skip destroy/recreate if already connected. (commit `da35b2d`)
- **Alarm-triggered follow checks didn't notify UI** — `check-follows` alarm ran `checkFollowUpdates()` but never called `notifyUI('FOLLOW_CHANGED')`. **FIXED:** Added notification after alarm handler. (commit `3736691`)
- **Expanded trees showed stale data after TREE_CHANGED** — Cache invalidation didn't reload nodes for expanded trees. **FIXED:** TREE_CHANGED handler now reloads nodes for expanded trees. (commit `fce460e`)

### LOW

- **FollowSection.tsx:258** — Shows raw `treeId` instead of tree name for cached trees. **FIXED:** Added `treeName` field to `CachedTree` type, populated during cache, rendered in UI with fallback to treeId. (commit `43d9645`)

---

## Round 3 (Races, Reliability, Security)

### CRITICAL

- **identity-service.ts:17** — Module-level `currentIdentity` lost on MV3 service worker restart. All P2P ops silently fail. **FIXED:** Added `tryAutoUnlock()` using `chrome.storage.session` to restore identity on SW restart. (commit `82ccc8e`)
- **NodeDetail.tsx:502** — XSS via `dangerouslySetInnerHTML` without sanitization. Captured HTML executes scripts with extension permissions. **FIXED:** Added DOMPurify sanitization with strict tag/attribute allowlist. (commit `da37dc3`)
- **NodeDetail.tsx:74-90** — HTML injection via unescaped `linkedTitle` in `applyTextHighlights` mark tag `title` attribute. **FIXED:** Added `escapeAttr()` helper for attribute escaping. (commit `da37dc3`)

### HIGH

- **identity-service.ts:49-57** — Race condition in `setup()`. Concurrent calls could generate two identities. **FIXED:** Added `setupInFlight` boolean guard with try/finally. (commit `e3ba9f6`)
- **dexie-store.ts:403-415** — `markDirty()` race condition. Check-then-add not wrapped in transaction. **FIXED:** Wrapped in Dexie transaction. (commit `e3ba9f6`)
- **publish-service.ts:30-57** — Race between `processPublishQueue()` and `publishTreeNow()`. **FIXED:** Added `publishingTrees` Set to prevent double publishing. (commit `e3ba9f6`)
- **follow-service.ts:66-183** — `checkFollowUpdates()` no concurrency guard. Multiple triggers overlap. **FIXED:** Added `checkInFlight` guard with try/finally. (commit `e3ba9f6`)
- **tree-service.ts:103-195** — `createBranch()`/`createSnip()` not atomic. Partial failure leaves orphan nodes. **FIXED:** Added `createWithParentUpdate()` wrapping both ops in Dexie transaction. (commit `9c03475`)
- **dexie-store.ts:174-203** — `move()` same-parent reorder off-by-one bug. **FIXED:** Adjusted insertion index when removing from before target position. (commit `9c03475`)
- **tree-service.ts:293-308** — `moveNode()` no circular move validation. **FIXED:** Added ancestor walk to detect and prevent circular moves. (commit `9c03475`)
- **relay.ts:178-190** — DHT `put`/`get` callback Promise never rejects on timeout. Can hang forever. **FIXED:** Added 30s setTimeout to both handlers. (commit `ef392e9`)

### MEDIUM

- **resolver.ts:52-58 / relay.ts:183** — BEP 44 target computation for salted items. **VERIFIED:** `computeTarget` correctly implements `SHA-1(publicKey + salt)` per BEP 44 spec. Added spec compliance comments. (commit `ef392e9`)
- **background.ts:817-824** — `CAPTURE_READY` uses `setTimeout(300ms)` race condition. Side panel may not be ready. **FIXED:** Replaced with retry loop (5 attempts, 200ms intervals). (commit `ef392e9`)
- **dexie-store.ts:392-401** — `0 || undefined` coercion loses debounce timing. **FIXED:** Changed `||` to `??` for `debounceUntil` and `lastPublished`. (commit `e3ba9f6`)

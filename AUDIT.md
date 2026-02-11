# Codebase Audit Findings

Generated: 2026-02-11
Status: Remaining issues documented below for follow-up. See AUDIT_DONE.md for resolved items (Round 1: 7 fixes, Round 2: 10 fixes, Round 3: 12 fixes).

---

## REMAINING: Core Package (`packages/core/src/`)

### CRITICAL

- **crypto.ts:74** — `canonicalize()` does not recursively sort nested object keys. Uses `JSON.stringify(obj, Object.keys(obj).sort())` which only sorts top-level keys. Nested `NodeRef` objects in CrossLinks will have insertion-order keys, making signatures fragile across environments.
- **crypto.ts:72-75** — `canonicalize()` doc says "no null/undefined values" but `null` values are NOT stripped by `JSON.stringify` with array replacer. Misleading comment, potential signature mismatch.

### MEDIUM

- **identity.ts:105-111** — `hexToBytes()` has no input validation. Odd-length strings silently truncate. Invalid hex chars (e.g., "zz") silently produce `0x00` bytes via `parseInt` returning `NaN` → coerced to 0 in Uint8Array. Used on network data (DHT addresses).
- **bencode.ts:7** — `Uint8Array.from(Buffer)` is slow (byte-by-byte copy via iterable protocol) and may have browser compat issues with polyfilled Buffer.
- **crypto.ts:122,135** — `signDHTValue`/`verifyDHTValue` accept `seq` as JS `number` (float64). Non-integer values would produce wrong bencoded output.
- **(all)** — Zero test coverage for any core function. No test files exist.

### LOW

- **crypto.ts:96-98** — KDF uses `m: 4096` (4MB) vs spec's 64MB. Documented as browser-safe tradeoff but inconsistent with CLAUDE.md spec.
- **identity.ts:54-58** — Null check on `convertSecretKey` result is unnecessary (never returns null).
- **identity.ts:33-35** — BIP39 seed truncation to 32 bytes is non-standard (discards half the entropy). Different from NIP-06 HD derivation.
- **identity.ts:76** — Short address is 16 hex chars (8 bytes / 64 bits). Collision-safe for display but not for identity resolution.
- **bencode.ts:11** — `benDecode` returns `unknown` with no generic type parameter.
- **resolver.ts:55-57** — Duplicates `bytesToHex()` logic instead of importing it.
- **crypto.ts:122** — No BEP 44 `v` size validation (max 1000 bytes).
- **crypto.ts:122** — No BEP 44 `salt` size validation (max 64 bytes).

---

## REMAINING: Services (`apps/extension/lib/services/`)

### HIGH

- **crosslink-service.ts:35** — Cross-link `to` NodeRef always uses current user's address as `owner`. Cannot create cross-user links.

### MEDIUM

- **crosslink-service.ts:52** — Uses broken `canonicalize()` for signature payloads (see core issue above).
- **crosslink-service.ts:121-163** — `getCrossLinksForNode()` loads every tree from DB. O(n) full scan.
- **crosslink-service.ts:67-79** — Cross-tree link storage is not atomic. If second write fails, link exists on one tree only.
- **tree-service.ts:85-89** — `deleteTree()` does not clean up blob refcounts. Storage leak.
- **tree-service.ts:233-291** — `deleteNode()` does not clean up blob refcounts. Storage leak.
- **tree-service.ts:233-291** — `deleteNode()` does not remove cross-links referencing deleted nodes. Dangling references.
- **capture-service.ts:11-41** — `inboxPromise` never cleared on success. If Inbox tree is deleted, stale reference persists.

### LOW

- **identity-service.ts:49** — No passphrase validation. Empty string accepted.
- **identity-service.ts:63-79** — `unlock()` does not verify decrypted secret key matches stored public key.
- **crosslink-service.ts:74** — If `toTree` doesn't exist, link is silently half-stored.
- **tree-service.ts:85-89** — `deleteTree()` does not clean up publish queue entry.
- **tree-service.ts:347** — `setTreeVisibility()` uses `chrome.runtime.sendMessage` directly (circular routing).
- **follow-service.ts:169-173** — `trackedTrees` uses forest-level `seq` for all trees, not individual tree seqs.
- **follow-service.ts:9-34** — `addFollow()` does not validate address format.
- **follow-service.ts:169-173** — Trees marked `cached: true` even if download failed.
- **capture-service.ts:52-62** — Content always stored as `text/html` regardless of content type.
- **capture/index.ts:10-14** — `detectCaptureType()` defined but never used. Dead code.
- **capture/selection-engine.ts:24-30** — `buildAnchor()` returns empty placeholder data.

---

## REMAINING: Storage (`apps/extension/lib/storage/`)

### MEDIUM

- **dexie-store.ts:115-121** — Tree delete leaks blobs permanently (refcounts never decremented).
- **dexie-store.ts:263-287** — Search uses full table scan. `each()` does not support early termination in Dexie. Always scans entire table regardless of limit.
- **dexie-store.ts:170-172** — Store-level `nodes.delete()` doesn't cascade to children or update parent.

### LOW

- **schema.ts:168** — Multi-entry indexes `*title` and `*text` expect arrays but strings are stored. Indexes provide no benefit.
- **dexie-store.ts:372-375** — `touch()` updates indexed column but not JSON data field. Inconsistency.
- **dexie-store.ts:451-458** — `dequeue()` does not atomically mark item as `processing`. Race between concurrent callers.
- **dexie-store.ts:451-458** — `dequeue()` loads entire queued set into memory just to get first item.

---

## REMAINING: Relay (`packages/relay/`)

### CRITICAL (Security)

- **relay.ts (entire file)** — No rate limiting or per-client subscription cap. Unbounded memory consumption possible.
- **relay.ts:88** — No maximum concurrent client connections. No `maxPayload` configured (default 100MB).

### HIGH


### MEDIUM

- **relay.ts:169-176** — No input validation on hex-encoded fields. Invalid hex silently produces garbage.
- **relay.ts:170** — No BEP 44 value size enforcement (max 1000 bytes).
- **relay.ts:164-191** — No signature pre-verification on `put`.
- **relay.ts:250-254** — `destroy()` does not wait for DHT/WSS shutdown.
- **relay.ts:79** — `dht.listen()` error not handled (port already in use).
- **relay.ts:81-86** — DHT `ready` event may never fire. No bootstrap timeout.
- **index.ts:5-6** — No environment variable validation. Invalid port silently becomes `NaN`.

### LOW

- **package.json:12** — Unused `bencode` dependency.
- **relay.ts:238-244** — Stale WebSocket references in subscription sets.
- **relay.ts (entire)** — No authentication or authorization. Open proxy to DHT.
- **index.ts** — No unhandled rejection handler.

---

## REMAINING: Background / Extension Config

### MEDIUM

- **background.ts:114-121** — Secret key transmitted via extension messaging as hex string.
- **background.ts:694-714** — Heartbeat interval never cleared. Prevents service worker idle.
- **messages.ts:276** — `sendMessage` non-null assertion on `response.data!`.

### LOW

- **wxt.config.ts** — No `commands` entry in manifest for keyboard shortcuts.
- **wxt.config.ts:18-19** — `nodePolyfills` includes large modules (crypto, stream, buffer).
- **background.ts:64** — Hardcoded `offscreen.html` path.

---

## REMAINING: UI Components

### CRITICAL (Security)


### HIGH

- **NodeDetail.tsx:143-145** — Text selection offset always finds first occurrence via `indexOf`. Wrong crosslink data for repeated text.
- **NodeDetail.tsx:556** — `handleDeleteLink` always passes current `treeId`, not the link's tree. Can target wrong tree.

### MEDIUM

- **TreeList.tsx, SaveSnipDialog.tsx, GraftDialog.tsx** — Debounce timers not cleaned up on unmount.
- **NodeDetail.tsx** — Does not handle branch nodes gracefully (shows "Graft" button, says "Delete this snip?").
- **NodeDetail.tsx:186-224** — Conflates load error with "Node not found".
- **SaveSnipDialog.tsx:55-66** — Tree picker has no loading state.
- **FollowDialog.tsx:53-56** — Enter key bypasses disabled button state.
- **NodeDetail.tsx:487-524** — Permanent "Loading..." for snips with empty files array.
- **TreeList.tsx:159-168** — Tree list load failure shows "No trees yet" instead of error.
- **SaveSnipDialog.tsx:86-96** — `selectTree` has unhandled promise rejection.
- **sidepanel/index.html:6-8** — External Google Fonts dependency. Privacy leak + offline breakage.

### LOW

- **TreeList.tsx + SeedStatus.tsx** — Duplicate `P2P_SEED_STATUS` polling (2x, both every 10s).
- **TreeList.tsx + SeedStatus.tsx** — Duplicated `buildMagnetURI` / `TRACKERS` constants.
- **TreeList.tsx + SaveSnipDialog.tsx + GraftDialog.tsx** — Duplicated `contentTypeIcons` with inconsistent values.
- **TreeList.tsx + FollowSection.tsx** — Duplicated `timeAgo` with behavioral differences.
- **NodeDetail.tsx:155-159** — Floating toolbar can go offscreen (negative top, no right clamp).
- **SaveSnipDialog.tsx:40-41** — Does not auto-select single tree.
- **SaveSnipDialog.tsx:264** — Dead code in class string computation (both ternary branches produce empty string).
- **FollowDialog.tsx:30-50** — No self-follow prevention.
- **NodeDetail.tsx:384-396** — Breadcrumb items look clickable (cursor:pointer) but have no onClick.
- **GraftDialog.tsx:140** — Selected result comparison only checks `nodeId`, not `treeId`.
- **TreeList.tsx:117-123** — `copiedMagnet` timeout can stack across rapid clicks.
- **FollowSection.tsx:204** — Tracked tree count may not match cached tree count.
- **SeedStatus.tsx:135-153** — QR dialog missing Escape key handler.

### ACCESSIBILITY

- **SeedStatus.tsx:113-125** — Address copy area is `<span>` not `<button>`. Not keyboard-accessible.
- **SeedStatus.tsx:154-173** — Seed details toggle not keyboard-accessible (no tabIndex, role, onKeyDown).
- **All dialogs** — No focus trapping. User can Tab into hidden content behind overlay.
- **Multiple files** — Missing ARIA roles and labels (role="dialog", aria-modal, landmarks).

---

## REMAINING: Build / Dependencies

- **package.json (root)** — No `packageManager` field for corepack.
- **package.json (root)** — `lint` script defined but no linter installed.
- **packages/core, packages/relay** — No `build` script. Root `pnpm build` only builds extension.
- **apps/extension/package.json** — Missing transitive deps (`@noble/hashes`, `tweetnacl`, `@scure/bip39`, `ed2curve`, `nanoid`, `bencode`). Works via pnpm hoisting but fragile.
- **packages/core/package.json:18** — `ed2curve@0.3.0` unmaintained (last published 2018), no ESM.

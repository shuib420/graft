# SPEC-007: Implementation Plan

> What to build, in what order, and what to skip.
> Covers: MVP scope, phased delivery, risk mitigation, and tech validation.
> References: All previous specs.

**Status:** DRAFT
**Version:** 0.1
**Last Updated:** 2026-02-04

---

## 1. Philosophy

1. **Ship the snip loop first.** If users can't capture and organize content delightfully, nothing else matters. P2P, discovery, proof-of-seed — all secondary until the core loop works.
2. **Validate hard things early.** WebTorrent in MV3 offscreen documents is novel. BEP 46 mutable torrents in the browser is novel. Prove these work in week 1, not month 3.
3. **Local-first means local-only is fine.** The app is useful with zero network features. P2P is additive, not required.
4. **Chrome extension first, everything else later.** One platform. One browser. Ship it.

---

## 2. Phases Overview

```
PHASE 0: Spike (1-2 weeks)
  Validate risky technical assumptions.
  
PHASE 1: Local Snipper (3-4 weeks)
  Capture + organize + browse. No network.
  
PHASE 2: P2P Publishing (2-3 weeks)
  Publish trees to DHT. Follow users. Seed.
  
PHASE 3: Intelligence (2-3 weeks)
  LLM categorization. Cross-link suggestions. Search.
  
PHASE 4: Polish & Discovery (2-3 weeks)
  UX polish. Topic discovery. Onboarding.
  
PHASE 5: Mobile (4-6 weeks)
  React Native app. Share sheet. Sync.
  
PHASE 6: Advanced (ongoing)
  Proof-of-seed. Shared trees. Desktop app. Custom engines.
```

---

## 3. Phase 0: Technical Spikes (Weeks 1-2)

Before writing production code, validate the riskiest assumptions.

### 3.1 Spike: WebTorrent in MV3 Offscreen Document

```
QUESTION: Can WebTorrent run persistently in a Chrome MV3 offscreen document?

BUILD:
  1. Minimal extension with offscreen document
  2. Load WebTorrent in offscreen doc
  3. Create and seed a torrent
  4. Open another browser/tab as a peer
  5. Verify: file transfers successfully
  6. Verify: connection persists > 5 minutes
  7. Verify: survives service worker termination

RISKS:
  - Chrome may kill offscreen doc despite WebRTC
  - WebTorrent may not work in offscreen doc context
  - WebRTC ICE candidates may fail in this context
  
FALLBACK: 
  If offscreen doc doesn't work → companion desktop app (Electron)
  that runs WebTorrent natively, extension communicates via localhost.

SUCCESS CRITERIA:
  - Torrent seeds from offscreen doc for > 1 hour
  - Can serve pieces to external WebTorrent client
  - Service worker can communicate with offscreen doc
```

### 3.2 Spike: BEP 46 Mutable Torrents via Browser

```
QUESTION: Can we publish and resolve BEP 46 mutable entries from a browser?

BUILD:
  1. WebSocket connection to DHT relay
  2. ed25519 sign an infohash
  3. Publish as BEP 44 mutable item
  4. From another client: resolve by pubkey
  5. Verify signature
  6. Retrieve correct infohash

RISKS:
  - No existing browser-native DHT implementation
  - Need WebSocket relay (adds infrastructure)
  - Relay may not support BEP 44/46 operations
  
FALLBACK:
  - Run minimal DHT proxy: Node.js service (< 100 lines)
    that bridges WebSocket to DHT UDP
  - This is NOT a server (stateless, no storage, no auth)
    but it IS infrastructure
  - Multiple community-run instances for redundancy

SUCCESS CRITERIA:
  - Publish mutable entry from browser
  - Resolve from a different browser session
  - Round-trip time < 5 seconds
```

### 3.3 Spike: Content Capture Reliability

```
QUESTION: Can content scripts reliably capture from major sites?

BUILD:
  1. Text selection capture on 10 diverse sites
  2. Image capture on sites with various anti-hotlink protections
  3. YouTube metadata extraction
  4. Twitter/X post extraction (post-login DOM)

TEST SITES:
  - Wikipedia, NYT, Medium, Substack (article sites)
  - Twitter/X, Reddit, HackerNews (social)
  - YouTube, Vimeo (video)
  - GitHub (code)
  - ArXiv (academic PDF)

RISKS:
  - CSP may block content script injection on some sites
  - Shadow DOM / web components may hide content
  - Dynamic rendering (React etc.) may not have content at injection time
  
FALLBACK:
  - Region capture (screenshot + OCR) works on ANY site
  - Readability.js handles most article-style pages

SUCCESS CRITERIA:
  - Text selection capture works on 9/10 test sites
  - Image capture works on 8/10
  - YouTube metadata extraction works reliably
```

### 3.4 Spike Deliverable

A single throwaway extension with:
- Offscreen document running WebTorrent (seeding a test file)
- Content script that captures text selection on any page
- BEP 46 publish/resolve via DHT relay
- Results documented in a spike report

---

## 4. Phase 1: Local Snipper (Weeks 3-6)

### 4.1 Scope

```
IN:
  ✓ Identity generation (keypair + mnemonic)
  ✓ Tree CRUD (create, rename, delete trees)
  ✓ Branch CRUD (create, rename, move, delete branches)
  ✓ Text selection capture (SelectionEngine)
  ✓ Image capture (ImageEngine)
  ✓ Region capture (RegionCaptureEngine + Tesseract OCR)
  ✓ Full page capture (ReadabilityEngine)
  ✓ Save dialog (micro-popup + full dialog)
  ✓ Side panel (tree browser, node detail, recent snips)
  ✓ Keyboard shortcut (Cmd+Shift+S)
  ✓ Floating action button on text selection
  ✓ Context menu ("Snip to tree")
  ✓ IndexedDB storage (Dexie)
  ✓ Drag-and-drop tree reorganization
  ✓ Local search (titles, text, tags)
  ✓ Content preservation (HTML + clean text + screenshot)
  
OUT:
  ✗ WebTorrent / P2P (Phase 2)
  ✗ LLM categorization (Phase 3)
  ✗ Cross-links (Phase 3)
  ✗ Following users (Phase 2)
  ✗ Discovery (Phase 4)
  ✗ Proof-of-seed (Phase 6)
  ✗ Encryption (Phase 2)
  ✗ Video/audio capture (Phase 4)
  ✗ Site-specific engines (YouTube, Twitter) (Phase 4)
  ✗ Mobile app (Phase 5)
  ✗ Firefox support (Phase 4)
```

### 4.2 Task Breakdown

```
WEEK 3: Foundation
  [ ] Project setup (Vite + CRXJS + TypeScript + Preact)
  [ ] @kt/core package (types, IDs, timestamps)
  [ ] Identity module (keypair gen, mnemonic, storage)
  [ ] IndexedDB schema (Dexie, trees + nodes + blobs)
  [ ] Tree/node CRUD operations
  [ ] Basic service worker (lifecycle, message routing)

WEEK 4: Capture
  [ ] Content script injection framework
  [ ] SelectionEngine (text capture)
  [ ] ImageEngine (image capture)
  [ ] RegionCaptureEngine (screenshot + OCR via Tesseract)
  [ ] ReadabilityEngine (full page extraction)
  [ ] Screenshot via chrome.tabs.captureVisibleTab
  [ ] Content blob storage (sha256 deduplication)

WEEK 5: UI
  [ ] Save dialog (shadow DOM, micro-popup variant)
  [ ] Save dialog (full dialog variant)
  [ ] Floating action button
  [ ] Snip mode (overlay, element highlighting)
  [ ] Context menu registration
  [ ] Keyboard shortcut handler
  [ ] Side panel: tree list view
  [ ] Side panel: node/snip detail view

WEEK 6: Polish
  [ ] Side panel: drag-and-drop reorganization
  [ ] Side panel: recent snips view
  [ ] Local search (Lunr.js or Dexie full-text)
  [ ] "View in context" feature (navigate back to source)
  [ ] Empty states for all views
  [ ] Keyboard navigation throughout
  [ ] Bug fixes, edge cases, performance
  [ ] First-run setup flow (identity + first tree)
```

### 4.3 Phase 1 Deliverable

A Chrome extension that:
- Generates and stores a keypair
- Creates trees with branches
- Captures text, images, and screen regions from any page
- Saves snips with manual tree/branch selection
- Browses all snips in a side panel
- Searches across all content
- Drag-and-drop reorganizes the tree
- Works 100% offline, 100% local

**This is already useful.** It's a better bookmarking tool even without P2P.

---

## 5. Phase 2: P2P Publishing (Weeks 7-9)

### 5.1 Scope

```
IN:
  ✓ Offscreen document setup
  ✓ WebTorrent client in offscreen doc
  ✓ Torrent packaging (tree → files → torrent)
  ✓ BEP 46 publish (sign + DHT put)
  ✓ BEP 46 resolve (DHT get + verify + download)
  ✓ Tree visibility (public/private toggle)
  ✓ Private tree encryption (NaCl secretbox)
  ✓ Follow a user by pubkey
  ✓ Download followed users' trees
  ✓ Periodic update checking (alarms API)
  ✓ DHT republishing (keep entries alive)
  ✓ Seeding status in side panel
  ✓ Basic cross-device sync (own trees via DHT)

OUT:
  ✗ LLM (Phase 3)
  ✗ Cross-links (Phase 3 — data model exists but no UI yet)
  ✗ Discovery/topic channels (Phase 4)
  ✗ Proof-of-seed (Phase 6)
  ✗ Shared trees (Phase 6)
```

### 5.2 Task Breakdown

```
WEEK 7: Offscreen + WebTorrent
  [ ] Offscreen document creation and lifecycle
  [ ] WebTorrent client initialization
  [ ] Keepalive mechanism
  [ ] Message protocol (service worker ↔ offscreen)
  [ ] Torrent packager (tree → torrent files)
  [ ] Seed a tree as a torrent
  [ ] DHT relay connection (WebSocket bridge)

WEEK 8: Publish + Resolve
  [ ] BEP 46 signing (ed25519 → DHT mutable put)
  [ ] BEP 46 resolve (DHT get → verify → download)
  [ ] Debounced publishing on tree changes
  [ ] DHT republishing via chrome.alarms
  [ ] Tree visibility toggle (public/private)
  [ ] Private tree encryption (NaCl secretbox)
  [ ] Forest torrent (root mutable entry)

WEEK 9: Follow + Sync
  [ ] Follow a user (enter pubkey → resolve forest)
  [ ] Download followed user's public trees
  [ ] Periodic follow update checking
  [ ] Side panel: "Following" section
  [ ] Side panel: followed tree browsing (read-only)
  [ ] Side panel: seeding status view
  [ ] Cross-device sync (resolve own forest on new device)
  [ ] Import identity on new device
```

### 5.3 Phase 2 Deliverable

The extension can now:
- Publish public trees to the BitTorrent DHT
- Others can follow you by pubkey and browse your public trees
- You can follow others and browse their trees
- Private trees are encrypted, synced across your devices
- Everything still works offline (P2P sync happens when online)

---

## 6. Phase 3: Intelligence (Weeks 10-12)

### 6.1 Scope

```
IN:
  ✓ LLM integration (Ollama local + API opt-in)
  ✓ Auto-categorization on snip capture
  ✓ Title, summary, tags auto-generation
  ✓ Entity extraction
  ✓ Cross-link suggestion engine
  ✓ Cross-link creation UI
  ✓ Cross-link display in side panel
  ✓ Correction learning (few-shot from user edits)
  ✓ Heuristic categorization (no-LLM fallback)
  ✓ Full-text search upgrade (better ranking, entity search)

OUT:
  ✗ WebLLM (browser-local model — complex, defer)
  ✗ Sophisticated cross-link discovery across users (Phase 4)
```

### 6.2 Task Breakdown

```
WEEK 10: LLM Integration
  [ ] LLM runner in offscreen document
  [ ] Ollama connection (localhost:11434)
  [ ] API key configuration (Claude/OpenAI)
  [ ] Categorization prompt construction
  [ ] Response parsing (structured JSON)
  [ ] Heuristic fallback (domain mapping, recent tree)
  [ ] LLM settings UI in side panel

WEEK 11: Auto-Categorization
  [ ] Pre-fill save dialog with LLM suggestion
  [ ] Tree/branch fuzzy search in save dialog
  [ ] Auto-create branches from LLM suggestion
  [ ] Title + summary + tags auto-fill
  [ ] Entity extraction and storage
  [ ] Correction recording on user override
  [ ] Few-shot learning from corrections
  [ ] Auto-save mode (snip → save instantly)

WEEK 12: Cross-Links
  [ ] Cross-link data model (already in SPEC-001, implement)
  [ ] Cross-link creation UI
  [ ] Cross-link from LLM suggestions during save
  [ ] Cross-link display in snip detail view
  [ ] Cross-link section in side panel
  [ ] Cross-link verification (ed25519 signatures)
  [ ] Navigate cross-links (within own trees)
  [ ] Navigate cross-links (to followed users' trees)
  [ ] Search: include entities and cross-links
```

### 6.3 Phase 3 Deliverable

The snip flow is now magical:
- Highlight text → Cmd+Shift+S → system suggests the right tree + branch
- Tags, entities, summary auto-generated
- Cross-links suggested between related snips across trees
- Users mostly just press Enter to confirm

---

## 7. Phase 4: Polish & Discovery (Weeks 13-15)

### 7.1 Scope

```
IN:
  ✓ YouTube engine (metadata + thumbnail + transcript)
  ✓ Twitter/X engine (post + media + screenshot)
  ✓ Reddit engine
  ✓ GitHub engine (code + README)
  ✓ PDF engine (document + text extraction)
  ✓ Code block engine
  ✓ Topic channel announcements (DHT)
  ✓ Topic discovery browser
  ✓ Onboarding flow (first run wizard)
  ✓ Firefox compatibility
  ✓ Performance optimization
  ✓ Error handling polish
  ✓ Accessibility audit
  ✓ Dark mode

OUT:
  ✗ Mobile (Phase 5)
  ✗ Proof-of-seed (Phase 6)
  ✗ Shared trees (Phase 6)
  ✗ Desktop app (Phase 6)
```

### 7.2 Task Breakdown

```
WEEK 13: Site-Specific Engines
  [ ] YouTubeEngine (metadata, thumbnail, captions)
  [ ] TwitterEngine (post content, media, screenshot)
  [ ] RedditEngine (post + comments context)
  [ ] GitHubEngine (code files, README)
  [ ] PdfEngine (document capture + text extraction)
  [ ] CodeBlockEngine (language detection, syntax)
  [ ] Engine registry with priority resolution

WEEK 14: Discovery + Onboarding
  [ ] Topic channel announce (publish tree to topic key)
  [ ] Topic channel discover (scan DHT for topic)
  [ ] Discovery UI in side panel
  [ ] Cross-link graph visualization (simple)
  [ ] Onboarding wizard (SPEC-006 §2)
  [ ] Tutorial overlay for first snip
  [ ] Profile editing (display name, bio)

WEEK 15: Polish
  [ ] Firefox manifest + offscreen workaround
  [ ] Dark mode (prefers-color-scheme)
  [ ] Accessibility audit (keyboard, screen reader, contrast)
  [ ] Performance: large tree handling (virtual scrolling)
  [ ] Performance: search indexing optimization
  [ ] Error handling: every failure shows helpful message
  [ ] Edge cases: offline, quota full, LLM timeout
  [ ] Empty states for all views
```

---

## 8. Phase 5: Mobile (Weeks 16-21)

### 8.1 Scope

```
IN:
  ✓ React Native + Expo project setup
  ✓ @kt/core integration
  ✓ Identity import (mnemonic or QR)
  ✓ SQLite storage
  ✓ Tree browser (full CRUD)
  ✓ Snip detail view
  ✓ iOS Share Extension
  ✓ Android intent filter
  ✓ Background snip processing
  ✓ In-app browser with snip action
  ✓ Cross-device sync
  ✓ Follow users + browse trees

OUT:
  ✗ Mobile LLM (defer, use heuristic + deferred to extension)
  ✗ Mobile seeding (minimal, background only)
  ✗ Proof-of-seed
  ✗ Topic discovery (use extension for discovery, mobile for consumption)
```

### 8.2 Task Breakdown

```
WEEKS 16-17: Foundation
  [ ] Expo project setup
  [ ] @kt/core package integration
  [ ] SQLite schema
  [ ] Identity management (generate, import, Keychain/Keystore)
  [ ] Tree CRUD operations
  [ ] Navigation (Expo Router, tabs + stack)
  [ ] Home screen (tree list)
  [ ] Tree detail screen

WEEKS 18-19: Capture
  [ ] iOS Share Extension (Swift + App Group)
  [ ] Android Share receiver (Kotlin)
  [ ] Pending snip queue + background processing
  [ ] In-app browser (WebView)
  [ ] In-app browser: text selection → snip
  [ ] In-app browser: long-press image → snip
  [ ] Snip review screen
  [ ] Heuristic categorization (no LLM on mobile MVP)
  [ ] Notifications (snip processed, follow updated)

WEEKS 20-21: Sync + Polish
  [ ] WebTorrent integration (background service)
  [ ] Cross-device sync (resolve own forest from DHT)
  [ ] Follow users (resolve + download trees)
  [ ] Browse followed users' trees
  [ ] Onboarding flow (mobile)
  [ ] Dark mode
  [ ] iOS + Android platform polish
  [ ] TestFlight / Play Store internal testing
```

---

## 9. Phase 6: Advanced Features (Ongoing)

Features to build after the core product is stable:

### 9.1 Proof-of-Seed (2-3 weeks)

```
  [ ] Seed score calculation
  [ ] Challenge-response protocol
  [ ] Seed attestation storage
  [ ] Score display in user profile
  [ ] Discovery sorting by seed score
  [ ] Seed-gated content (optional)
```

### 9.2 Shared Trees (2-3 weeks)

```
  [ ] Member management (add/remove)
  [ ] Key wrapping for each member (NaCl box)
  [ ] Key rotation on member removal
  [ ] Role-based permissions (owner/editor/viewer)
  [ ] Shared tree indicator in UI
  [ ] Invite flow (share encrypted key via link/QR)
```

### 9.3 Desktop App (3-4 weeks)

```
  [ ] Tauri or Electron shell
  [ ] Native WebTorrent (full DHT, no relay needed)
  [ ] Always-on seeding daemon
  [ ] Global hotkey capture
  [ ] Larger local LLM support
  [ ] Hybrid peer (WebRTC + native BT bridge)
```

### 9.4 Advanced Features (backlog)

```
  [ ] Graph visualization (full knowledge graph explorer)
  [ ] Export (Markdown, Obsidian, Notion, PDF)
  [ ] Import (from bookmarks, Pocket, Instapaper, Obsidian)
  [ ] Collaborative cross-linking (others suggest links to your tree)
  [ ] Tree forking (clone someone's public tree as a starting point)
  [ ] Custom capture engine API (community plugins)
  [ ] Audio capture engine (podcast snippets, transcription)
  [ ] Video download engine (yt-dlp integration)
  [ ] Nostr identity bridge (same keypair for both)
  [ ] Web gateway (browse trees in a regular browser without extension)
  [ ] Embedded AI assistant (ask questions about your knowledge graph)
  [ ] Tree templates (pre-made structures for common topics)
  [ ] Conflict resolution UI (for sync conflicts)
  [ ] Multi-language OCR configuration
  [ ] Annotation layer (highlight and annotate within snip content)
```

---

## 10. Risk Register

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Chrome kills offscreen doc despite WebRTC | Medium | High | Spike validates this. Fallback: companion app. |
| BEP 46 unreliable in browsers | Medium | High | Spike validates. Fallback: simple HTTP relay for DHT ops. |
| WebTorrent tracker downtime | Low | Medium | Connect to 3+ trackers. Run our own as backup. |
| LLM categorization quality too low (local 7B) | Medium | Medium | API fallback. Heuristic fallback. Manual mode always works. |
| Content scripts blocked by CSP on some sites | Medium | Low | Region capture works everywhere. Most sites allow content scripts. |
| IndexedDB quota exhaustion | Low | Medium | Proactive warnings. Cache eviction. Suggest desktop app for heavy users. |
| Chrome Web Store rejection | Low | High | Comply with all MV3 policies. No remote code. Clear permissions justification. |
| Competitor ships similar product | Medium | Medium | Focus on decentralized architecture (unique differentiator). |
| Users don't understand keypair identity | High | Medium | Clear onboarding. Recovery phrase UX. "No account needed" messaging. |
| DHT relay becomes bottleneck | Medium | Medium | Relay is stateless, horizontally scalable. Anyone can run one. |

---

## 11. Success Metrics

### 11.1 Phase 1 (Local Snipper)

```
Target: "Would I use this myself every day?"

  - Capture success rate > 95% on top 50 websites
  - Time from selection to saved snip < 3 seconds
  - Tree reorganization feels as natural as file manager
  - Search finds relevant snips in < 200ms
  - Extension adds < 50ms to page load time
  - Memory: < 50MB when idle, < 200MB during capture
```

### 11.2 Phase 2 (P2P)

```
Target: "Can two users share knowledge?"

  - Publish → resolve round-trip < 10 seconds
  - Follow update detection < 15 minutes
  - Seeding doesn't noticeably impact browsing
  - Works through common NAT configurations
  - Private trees: zero information leakage to peers
```

### 11.3 Phase 3 (Intelligence)

```
Target: "Does the LLM actually help?"

  - LLM suggestion accepted without changes > 60% of the time
  - Cross-link suggestions rated useful > 40% of the time
  - Time from selection to saved snip < 2 seconds (including LLM)
  - Users create 2x more cross-links than in Phase 1
```

---

## 12. Tech Stack Summary

```
MONOREPO:
  pnpm workspaces
  
SHARED (@kt/core):
  TypeScript (strict)
  tweetnacl (crypto)
  nanoid (IDs)
  bencode (BitTorrent encoding)
  
EXTENSION:
  Vite + CRXJS
  Preact (UI)
  Dexie.js (IndexedDB)
  webtorrent (P2P)
  @aspect-build/rules_ts or tsup (build)
  Tesseract.js (OCR)
  @mozilla/readability (article extraction)
  lunr.js (local search)
  
MOBILE:
  React Native + Expo
  Expo Router (navigation)
  react-native-sqlite-storage (SQLite)
  react-native-webview (in-app browser)
  react-native-keychain (key storage)
  
TESTING:
  Vitest (unit)
  Playwright (e2e, extension testing)
  Detox (mobile e2e)
  
CI/CD:
  GitHub Actions
  Chrome Web Store publish
  TestFlight / Play Store
```

---

## 13. Decision Log

Decisions made during spec writing that should be revisited if assumptions change:

| Decision | Rationale | Revisit If... |
|----------|-----------|---------------|
| Chrome-first, Firefox later | Chrome has 65%+ market share + best MV3 support | Firefox MV3 matures significantly |
| Preact over React | 3KB vs 40KB, same API, extension size matters | Need complex React ecosystem lib |
| Dexie.js for IndexedDB | Best DX for IndexedDB, good TypeScript support | Performance issues at scale |
| Offscreen doc for WebTorrent | Only MV3 option for persistent WebRTC | Chrome adds better background APIs |
| ed25519 for identity | BEP 46 requires it, Nostr uses it, well-supported | — (locked in by protocol) |
| Local LLM default, API opt-in | Privacy-first, works offline | Local models too slow/bad |
| React Native for mobile | Code sharing with extension (TS) | RN performance is insufficient |
| No blockchain/tokens | Simplicity, no financial regulation, no gas fees | Clear use case for token economics |
| SQLite on mobile | Better than IndexedDB for RN, shared with extensions | — |
| Mnemonic backup | User-friendly, proven by crypto wallets | Users lose mnemonics constantly |

---

*End of SPEC-007. The seven specs together form a complete technical blueprint for Knowledge Tree.*

## Spec Index

```
SPEC-001  Data Model & Cryptography     Foundation types, identity, encryption
SPEC-002  Capture System                Content extraction, engines, save flow
SPEC-003  P2P Network Layer             WebTorrent, BEP 46, DHT, discovery
SPEC-004  Extension Architecture        MV3, offscreen doc, side panel, messages
SPEC-005  Mobile Architecture           React Native, share sheet, background sync
SPEC-006  UX Flows & Wireframes         Every user interaction, screen by screen
SPEC-007  Implementation Plan           Phases, priorities, risks, stack
```

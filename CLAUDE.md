# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Knowledge Tree (codename: graft)** is a decentralized, peer-to-peer knowledge capture and sharing system. Users capture web content (text snippets, images, articles, videos) into hierarchical "trees", which sync across devices and can be shared publicly via BitTorrent DHT—no servers required.

**Current Status:** Specification phase only. The `/spec` directory contains 7 comprehensive design documents. No implementation code exists yet.

## Architecture Summary

### Core Concepts

- **Identity:** One ed25519 keypair = one identity. No accounts, no passwords. Mnemonic phrase (BIP39, 12 words) for backup/recovery.
- **Forest:** Root container for all user's trees. Published as BEP 46 mutable torrent.
- **Tree:** Hierarchical container (like a folder). Can be public, private (encrypted), or shared.
- **Snip:** Content captured from the web—text, image, video metadata, PDF, code, etc.
- **Cross-links:** Signed references connecting nodes across trees/users, creating a knowledge graph.

### Platform Components

1. **Chrome Extension (MVP)** — MV3-native with:
   - Service worker (event dispatch, alarms)
   - Offscreen document (WebTorrent, DHT, LLM inference, OCR)
   - Content scripts (DOM capture)
   - Side panel (tree browser)

2. **React Native Mobile App** — Share extension for iOS/Android, SQLite storage, in-app browser

3. **Desktop App (future)** — Tauri/Electron with native WebTorrent

### Key Technical Decisions

| Decision | Rationale |
|----------|-----------|
| ed25519 keypair identity | Required by BEP 46, same as Nostr |
| Preact over React | 3KB vs 40KB—extension size critical |
| Offscreen doc for WebTorrent | Only MV3 option for persistent WebRTC |
| Local LLM default (Ollama) | Privacy-first, works offline |
| NaCl (tweetnacl) for crypto | XSalsa20-Poly1305, Argon2id KDF |

## Planned Tech Stack

```
Monorepo: pnpm workspaces

Shared (@kt/core):
  TypeScript (strict), tweetnacl, nanoid, bencode

Extension:
  Vite + CRXJS, Preact, Dexie.js, webtorrent
  Tesseract.js (OCR), @mozilla/readability, lunr.js

Mobile:
  React Native + Expo, expo-sqlite, Expo Router

Testing:
  Vitest (unit), Playwright (extension e2e), Detox (mobile e2e)
```

## Build Commands (when implemented)

```bash
pnpm install              # Install dependencies
pnpm build                # Build all packages
pnpm dev                  # Development mode
pnpm test                 # Run all tests
pnpm lint                 # Lint all packages
```

## Specification Documents

Read these in order for full context:

1. **SPEC-001-DATA-MODEL.md** — Identity, Forest/Tree/Node types, encryption
2. **SPEC-002-CAPTURE-SYSTEM.md** — Content extraction engines, save flow
3. **SPEC-003-P2P-NETWORK.md** — WebTorrent, BEP 46, DHT, discovery
4. **SPEC-004-EXTENSION-ARCH.md** — MV3 architecture, component communication
5. **SPEC-005-MOBILE-ARCH.md** — React Native, share extensions, sync
6. **SPEC-006-UX-FLOWS.md** — User interactions, wireframes
7. **SPEC-007-IMPLEMENTATION.md** — Phased plan, risks, tech stack

## Implementation Phases

- **Phase 0:** Technical spikes (validate WebTorrent in MV3, BEP 46 in browser)
- **Phase 1:** Local snipper MVP (capture + organize, no network)
- **Phase 2:** P2P publishing (DHT, following, seeding)
- **Phase 3:** Intelligence (LLM categorization, cross-links)
- **Phase 4:** Polish (site-specific engines, Firefox, dark mode)
- **Phase 5:** Mobile app
- **Phase 6:** Advanced (proof-of-seed, shared trees, desktop)

## Cryptography Notes

- Identity: ed25519 signing keypair, converted to x25519 for encryption
- Private trees: NaCl secretbox (XSalsa20-Poly1305) with user-derived key
- At-rest secrets: Argon2id KDF (64MB memory, 3 iterations)
- Content addressing: SHA-256 for blob deduplication

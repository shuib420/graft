# SPEC-003: P2P Network Layer

> How trees get published, synced, discovered, and seeded — with zero servers.
> Covers: WebTorrent, BEP 46 mutable torrents, DHT operations, torrent packaging,
> tree discovery, following, and proof-of-seed.
> References: SPEC-001 (Data Model), SPEC-002 (Capture System).

**Status:** DRAFT
**Version:** 0.1
**Last Updated:** 2026-02-04

---

## 1. Design Principles

1. **Zero servers.** No API servers, no databases, no auth servers. The BitTorrent DHT (millions of nodes, running for 20 years) and WebTorrent trackers (stateless signaling) are the only infrastructure.
2. **Works offline.** All data is local-first. Network operations are async and non-blocking. You can capture, organize, and browse your own trees with no internet.
3. **Publish is explicit.** Nothing leaves your device until you choose to publish a tree as public. Private trees never touch the network (except as encrypted blobs for your own cross-device sync).
4. **Seeding is participation.** If you browse someone's tree, you cache and re-seed it. The more popular a tree, the more available it becomes. This is BitTorrent economics.
5. **Identity = signing key.** Your ed25519 keypair from SPEC-001 is your BEP 46 key. One keypair, one address, no registration.

---

## 2. Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│ YOUR DEVICE (Extension Offscreen Doc / Mobile App / Desktop)│
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  ┌────────────────────────────┐                             │
│  │ WebTorrent Client          │                             │
│  │ ├── Seeding your trees     │                             │
│  │ ├── Downloading others'    │                             │
│  │ ├── WebRTC data channels   │                             │
│  │ └── Piece verification     │                             │
│  └──────────┬─────────────────┘                             │
│             │                                               │
│  ┌──────────┴─────────────────┐                             │
│  │ DHT Client (BEP 44/46)    │                              │
│  │ ├── Publish mutable entries│                              │
│  │ ├── Resolve pubkeys        │                              │
│  │ ├── Topic announcements    │                              │
│  │ └── Proof-of-seed proofs   │                              │
│  └──────────┬─────────────────┘                             │
│             │                                               │
│  ┌──────────┴─────────────────┐                             │
│  │ Torrent Packager           │                              │
│  │ ├── Tree → torrent files   │                              │
│  │ ├── Incremental updates    │                              │
│  │ └── Encryption (private)   │                              │
│  └────────────────────────────┘                             │
│                                                             │
└────────────────────┬────────────────────────────────────────┘
                     │ WebRTC + DHT (UDP over WebSocket bridge)
                     │
    ┌────────────────┼────────────────────────┐
    ▼                ▼                        ▼
┌────────┐    ┌────────────┐          ┌────────────┐
│ Peers  │    │ BitTorrent │          │ WebTorrent │
│ (other │    │ DHT        │          │ Trackers   │
│ users) │    │ (global,   │          │ (signaling │
│        │    │  millions  │          │  only, no  │
│        │    │  of nodes) │          │  content)  │
└────────┘    └────────────┘          └────────────┘
```

---

## 3. WebTorrent Client

### 3.1 Client Initialization

The WebTorrent client lives in the extension's offscreen document (desktop) or as a background service (mobile/desktop app).

```typescript
import WebTorrent from 'webtorrent'

interface TorrentClientConfig {
  // WebTorrent trackers for WebRTC signaling
  trackers: string[]
  
  // DHT bootstrap nodes
  dhtBootstrap: string[]
  
  // Maximum concurrent torrents seeding
  maxSeed: number
  
  // Storage backend
  storage: 'memory' | 'indexeddb' | 'filesystem'
}

const defaultConfig: TorrentClientConfig = {
  trackers: [
    'wss://tracker.openwebtorrent.com',
    'wss://tracker.webtorrent.dev',
    'wss://tracker.btorrent.xyz',
    // Users can add custom trackers in settings
  ],
  
  dhtBootstrap: [
    'router.bittorrent.com:6881',
    'dht.transmissionbt.com:6881',
    'router.utorrent.com:6881',
    'dht.libtorrent.org:25401',
  ],
  
  maxSeed: 50,
  storage: 'indexeddb',    // Persistent across sessions
}
```

### 3.2 Client Lifecycle (Extension)

```
Extension installed
    │
    ▼
Service worker creates offscreen document
    │
    ▼
Offscreen doc initializes WebTorrent client
    │
    ▼
Load all published trees from local DB
    │
    ▼
Begin seeding each public tree
    │
    ▼
Resolve followed users' trees (check for updates)
    │
    ▼
[Running: seeding + resolving + responding to challenges]
    │
    ▼
On tree update (new snip, reorganization):
    - Re-package tree torrent
    - Publish new infohash to DHT
    - Begin seeding new version
    - Stop seeding old version (after peers migrate)
    │
    ▼
On extension unload:
    - Gracefully disconnect from peers
    - DHT entries persist (expire after ~1 hour)
    - Content unavailable until extension reloads
```

### 3.3 Storage Backend

WebTorrent needs to store downloaded pieces somewhere. Options per platform:

| Platform          | Storage                  | Persistence     | Size Limit    |
|-------------------|--------------------------|-----------------|---------------|
| Chrome extension  | IndexedDB (via idb-chunk-store) | Permanent | ~80% of free disk |
| Firefox extension | IndexedDB               | Permanent       | Prompt at 50MB|
| iOS app           | App Documents directory  | Permanent       | Device storage|
| Android app       | Internal storage         | Permanent       | Device storage|
| Desktop app       | Filesystem               | Permanent       | Device storage|

For the extension, `idb-chunk-store` adapts WebTorrent's chunk-store interface to IndexedDB, providing persistent storage across sessions.

---

## 4. BEP 46: Mutable Torrents

### 4.1 How BEP 46 Works

BEP 46 allows a torrent to be updated by its publisher. Instead of identifying a torrent by its content hash (infohash), you identify it by a public key. The publisher signs the current infohash with their private key and stores it in the BitTorrent DHT.

```
IMMUTABLE TORRENT (traditional):
  magnet:?xt=urn:btih:<infohash>
  Content changes → new infohash → new magnet link → broken links

MUTABLE TORRENT (BEP 46):
  magnet:?xs=urn:btpk:<public-key-hex>
  Content changes → new infohash → signed DHT update → same magnet link!
  
  Optional salt for multiple torrents per key:
  magnet:?xs=urn:btpk:<public-key-hex>&s=<salt>
```

### 4.2 Publish Flow

When a user publishes or updates a tree:

```
Step 1: Package tree as torrent
  files = serializeTree(tree)                    // See §5
  torrent = createTorrent(files)
  infohash = torrent.infoHash                    // SHA-1 of info dict

Step 2: Sign the infohash
  salt = encode(tree.id)                          // Tree ID as salt
  seq = previousSeq + 1                           // Monotonic sequence
  message = bencode({ ih: infohash, seq: seq })
  signature = ed25519.sign(message, secretKey)

Step 3: Publish to DHT (BEP 44 mutable put)
  target = sha1(publicKey + salt)                 // DHT key
  dht.put({
    k: publicKey,                                 // 32 bytes
    v: bencode({ ih: infohash }),                 // Value (infohash)
    seq: seq,                                     // Sequence number
    sig: signature,                               // 64 bytes
    salt: salt                                    // Optional salt
  })

Step 4: Begin seeding the torrent
  client.seed(files, { name: `${address}_${tree.id}` })

Result:
  Anyone can resolve: magnet:?xs=urn:btpk:<hex(publicKey)>&s=<tree.id>
  → DHT lookup at sha1(publicKey + salt)
  → Get signed infohash
  → Download torrent
  → Verify content
```

### 4.3 Resolve Flow

When viewing someone else's tree:

```
Step 1: Construct DHT key
  target = sha1(ownerPublicKey + salt)

Step 2: DHT get
  result = dht.get(target)
  // Returns: { k, v, seq, sig, salt }

Step 3: Verify signature
  valid = ed25519.verify(
    bencode({ ih: result.v.ih, seq: result.seq }),
    result.sig,
    result.k
  )
  if (!valid) throw new Error('Invalid signature — tampered or wrong key')

Step 4: Extract infohash and download
  infohash = result.v.ih
  torrent = client.add(infohash, { /* tracker list */ })

Step 5: Parse tree
  treeJson = torrent.files.find(f => f.path.endsWith('tree.json'))
  tree = JSON.parse(await treeJson.arrayBuffer())

Step 6: Cache locally
  Store tree in local DB for offline access
  Continue seeding (you're now a peer for this content)
```

### 4.4 DHT Entry Expiration

BEP 44 DHT entries are not permanent. Nodes in the DHT may drop entries after roughly 1-2 hours without refresh.

**Solution: Periodic republishing**

```
Every 30 minutes:
  For each public tree:
    Re-sign with same seq number
    Re-publish to DHT
    
This keeps your entries alive as long as your device is online.

When you go offline:
  - Entries expire after ~1-2 hours
  - Your trees become unresolvable by pubkey (but peers who have the
    infohash can still share with each other)
  - When you come back online, republish immediately

Desktop app advantage:
  - Always-on seeding daemon
  - Never expires
  - Acts as your personal "always-on node"
```

### 4.5 Multiple Trees Per Identity

Using BEP 46 salt, one keypair publishes multiple independent trees:

```
Forest root:    magnet:?xs=urn:btpk:<pk>                    (no salt)
Cinema tree:    magnet:?xs=urn:btpk:<pk>&s=Hk8mPq2nR4wX     (salt = tree ID)
Engineering:    magnet:?xs=urn:btpk:<pk>&s=Yt3nKp7mW9vB     (salt = tree ID)

Each resolves independently. Updating one tree doesn't affect others.
The forest root torrent lists all public trees (forest.json from SPEC-001).
```

---

## 5. Torrent Packaging

### 5.1 Tree → Torrent Files

When publishing a tree, the content is laid out as described in SPEC-001 §3.2:

```
<tree-id>/
├── tree.json                      # Tree structure + metadata + cross-links
├── snippets/
│   ├── <node-id>/
│   │   ├── content.html
│   │   ├── clean.txt
│   │   ├── screenshot.webp
│   │   └── meta.json
│   ├── <node-id>/
│   │   ├── image.jpg
│   │   ├── thumb.webp
│   │   └── meta.json
│   └── ...
└── index.html                     # Static browsable version (bonus)
```

### 5.2 Incremental Updates

Re-packaging the entire tree on every snip is wasteful. Strategy:

```
APPROACH: Piece-aligned updates

BitTorrent splits files into fixed-size pieces (typically 256KB-1MB).
When you add a snip:
  1. New files (snippets/<new-node-id>/*) are new pieces entirely
  2. tree.json changes (new node entry) — this re-hashes ONE piece
  3. All other pieces remain identical

Result: peers who already have the old version only need to download:
  - The updated tree.json piece(s)
  - The new snippet files
  
Everything else is already cached from the previous version.

WebTorrent handles this automatically when you create a new torrent 
from mostly-the-same files — peers exchange have/need bitmaps and
only transfer what's changed.
```

### 5.3 Piece Size Selection

```
Heuristic:
  totalSize < 1 MB     → pieceLength = 16 KB
  totalSize < 10 MB    → pieceLength = 64 KB
  totalSize < 100 MB   → pieceLength = 256 KB
  totalSize < 1 GB     → pieceLength = 1 MB
  totalSize > 1 GB     → pieceLength = 2 MB

Smaller pieces = better granularity for updates, but more overhead.
Larger pieces = less overhead, but more data re-transferred on changes.
```

### 5.4 Debounced Publishing

Rapid edits (adding multiple snips quickly) are batched:

```
DEBOUNCE STRATEGY:

On tree change:
  1. Write to local DB immediately (instant local access)
  2. Mark tree as "dirty"
  3. Start/reset debounce timer: 60 seconds
  4. When timer fires:
     a. Collect all pending changes
     b. Re-package torrent
     c. Sign + publish to DHT
     d. Begin seeding new version
     e. Mark tree as "clean"
  5. If another change arrives during debounce: reset timer

Configurable:
  settings.publishDebounceMs = 60000  // 1 minute default
  settings.publishDebounceMax = 300000 // 5 minute maximum wait
  
  (Even if changes keep coming, publish at least every 5 minutes)
```

### 5.5 Forest Torrent

The forest root (no salt) contains:
```
/
├── forest.json      # Lists all public trees with metadata
├── profile.json     # Display name, bio, avatar reference
└── _encrypted/      # Encrypted private tree blobs (for self-sync)
    └── ...
```

Updated whenever:
- A new tree is created/deleted
- A tree's visibility changes
- Profile info changes
- A private tree updates (encrypted blob refreshed)

---

## 6. Discovery

### 6.1 Discovery Layers

Discovery is how users find trees they don't already know about. No central index exists. Instead, multiple complementary mechanisms layer on top of each other:

```
LAYER 1: Direct (always works)
  Share your pubkey as text, QR code, link, NFC.

LAYER 2: Cross-link traversal (organic)
  Browse Alice's tree → she links to Bob → discover Bob.

LAYER 3: Topic channels (DHT-based)
  Announce your tree on topic keys. Others scan topics.

LAYER 4: Curated directories (human-powered)
  Someone maintains a "directory" tree listing other trees.

LAYER 5: Social graph import (bootstrap)
  Import follows from Nostr, Mastodon, contacts.

LAYER 6: Proof-of-seed reputation (signal)
  Sort discoveries by seeding reputation.
```

### 6.2 Direct Sharing

Your address is a URI:

```
knowledgetree://<hex-pubkey>
knowledgetree://<hex-pubkey>/<tree-id>
knowledgetree://<hex-pubkey>/<tree-id>/<node-id>

Short form (first 16 hex chars, resolved via DHT scan):
knowledgetree://a3f8c9d2e1b4a7f6

QR code: encodes the full URI
NFC: same URI as NDEF record
Link: https://browse.knowledgetree.net/#/a3f8c9d2e1b4a7f6  
      (web gateway, optional convenience — NOT required)
```

### 6.3 Topic Channels

Anyone can announce their tree on a "topic channel" — a well-known DHT key.

```
Topic key derivation:
  topic_key = sha1("kt:topic:" + normalize(topic_name))
  
  normalize() = lowercase, trim, collapse whitespace
  
  Example:
  sha1("kt:topic:cinema")        → DHT key for cinema topic
  sha1("kt:topic:machine learning") → DHT key for ML topic
```

**Announcing:**

```typescript
async function announceOnTopic(topic: string, tree: TreeMeta, identity: Identity) {
  const topicKey = sha1(`kt:topic:${normalize(topic)}`)
  
  // BEP 44 immutable put (anyone can write)
  // Key = sha1(value), so each unique announcement has its own slot
  const announcement = bencode({
    pk: toHex(identity.signingPublicKey),
    tree: tree.id,
    name: tree.name,
    tags: tree.tags,
    nodes: tree.nodeCount,
    ts: Date.now()
  })
  
  await dht.put({
    v: announcement
    // No key/sig = immutable item, key = sha1(v)
  })
}
```

**Discovering:**

```typescript
async function discoverTopic(topic: string): Promise<TreeAnnouncement[]> {
  const topicKey = sha1(`kt:topic:${normalize(topic)}`)
  
  // Scan DHT neighborhood for announcements
  // This is a best-effort scan — won't find everything
  const results = await dht.getMultiple(topicKey, { maxResults: 50 })
  
  return results
    .map(r => bdecode(r.v))
    .filter(a => a.pk && a.tree && a.name)
    .sort((a, b) => b.nodes - a.nodes)  // Sort by tree size (proxy for quality)
}
```

**Limitations:**
- BEP 44 immutable items are content-addressed, so the same announcement always maps to the same key. Different users' announcements go to different DHT keys.
- Discovery requires scanning, which is imprecise. Not all announcements will be found.
- This is a SUPPLEMENT to direct sharing and cross-link traversal, not a replacement.

### 6.4 Following

When you follow a user, you subscribe to their forest updates:

```typescript
interface Follow {
  address: Address          // Who you're following
  displayName?: string      // Their name (cached)
  followedAt: Timestamp
  lastChecked: Timestamp
  lastSeenSeq: number       // BEP 46 sequence number you last saw
  
  // Which of their trees you're tracking
  trackedTrees: {
    treeId: TreeId
    lastSeenSeq: number
    cached: boolean          // Do you have a local copy
  }[]
}
```

**Update checking:**

```
Every 15 minutes (configurable):
  For each followed user:
    1. Resolve their forest root: dht.get(sha1(theirPubKey))
    2. If seq > lastSeenSeq:
       a. Download updated forest.json
       b. Check each tracked tree for updates
       c. Download updated trees
       d. Notify user: "🌲 Alice updated her Cinema tree"
    3. Update lastChecked and lastSeenSeq

Optimization:
  - Only check users whose DHT entries might have changed
  - Batch DHT lookups
  - Prioritize recently active follows
```

### 6.5 Cross-Link Traversal

When viewing a tree and encountering a cross-link to another user's tree:

```
1. CrossLink.to.owner = <other user's pubkey>
2. Client checks: do we already follow this user?
3. If yes: navigate to their tree (cached or fetch)
4. If no: 
   a. Resolve their forest: dht.get(sha1(otherPubKey))
   b. Find the referenced tree
   c. Download just enough to display the linked node
   d. Show: "This links to Alice's Film Theory tree"
   e. Option: [Follow Alice] [View just this node] [Back]
```

---

## 7. Proof-of-Seed

### 7.1 Concept

Proof-of-Seed is a reputation system where your credibility comes from what you're actively seeding. The "work" IS the useful work — you earn reputation by contributing to the network.

### 7.2 Seed Score Calculation

```typescript
interface SeedScore {
  address: Address
  totalScore: number
  breakdown: SeedScoreEntry[]
  calculatedAt: Timestamp
}

interface SeedScoreEntry {
  infohash: string
  treeName: string
  treeOwner: Address
  
  // Factors
  rarity: number            // 1 / numKnownSeeders (higher = rarer = more valuable)
  size: number              // Total bytes being seeded
  uptime: number            // Fraction of time online seeding this (0-1)
  
  // Score for this torrent
  score: number             // rarity * log(size) * uptime
}

function calculateSeedScore(myTorrents: TorrentStatus[]): number {
  return myTorrents.reduce((total, t) => {
    const rarity = 1 / Math.max(t.numPeers, 1)
    const sizeFactor = Math.log2(Math.max(t.totalSize, 1024))  // Diminishing returns on size
    const uptime = t.myUptimeHours / t.torrentAgeHours
    
    return total + (rarity * sizeFactor * uptime)
  }, 0)
}
```

**Key properties:**
- Seeding popular content (many peers) = low score per torrent
- Seeding rare content (few peers) = high score per torrent
- Larger torrents worth more (but logarithmic — a 100GB torrent isn't 100x a 1GB torrent)
- Uptime matters — intermittent seeding is worth less than continuous

### 7.3 Challenge-Response Protocol

Seed score is self-reported. To prevent lying, any peer can challenge you:

```
CHALLENGE PROTOCOL:

1. Challenger selects a random torrent from your claimed list
2. Challenger selects a random piece index within that torrent
3. Challenger sends: { infohash, pieceIndex, nonce }
4. Prover must respond with: hash(pieceData || nonce || proverPubKey)
5. Challenger verifies hash against known piece hash + nonce

If prover fails:
  - That torrent's score is zeroed
  - Repeated failures → address flagged as unreliable

If prover succeeds:
  - Score for that torrent is confirmed
  - Challenger signs an attestation (optional, for third-party verification)
```

```typescript
// Challenge message
interface SeedChallenge {
  challengerPubKey: Address
  infohash: string
  pieceIndex: number
  nonce: Uint8Array         // 32 random bytes
  timestamp: Timestamp
}

// Response message
interface SeedProof {
  proverPubKey: Address
  challengeHash: string     // sha256(challenge message)
  proof: string             // sha256(pieceData || nonce || proverPubKey)
  timestamp: Timestamp
  signature: string         // ed25519 sign of the proof
}

// Verification (challenger side)
function verifySeedProof(
  challenge: SeedChallenge,
  proof: SeedProof,
  knownPieceHash: string    // From torrent metadata
): boolean {
  // 1. Verify signature
  if (!ed25519.verify(proof.proof, proof.signature, proof.proverPubKey)) return false
  
  // 2. The prover claims sha256(pieceData || nonce || pubkey) = proof.proof
  //    We can't directly verify without the piece data, BUT:
  //    The piece data must hash to knownPieceHash (from torrent info dict)
  //    So we verify by requesting the actual bytes and checking both
  
  // 3. Request piece data via WebTorrent (normal piece download)
  //    If the prover can serve the piece → they have it
  //    The challenge adds the nonce to prevent pre-computation
  
  return true
}
```

### 7.4 Reputation Usage

Seed score enables several features without requiring any centralized authority:

```
1. DISCOVERY SORTING
   When browsing topic channels, trees from high-rep users appear first.
   Client-side sort — no server ranking.

2. CROSS-LINK WEIGHTING
   Cross-links from high-rep users are displayed more prominently.
   "Trusted curator" emerges organically.

3. SPAM RESISTANCE
   New accounts with zero seed score are not hidden, but visually
   de-emphasized. Earning score requires actual resource commitment.

4. OPTIONAL: SEED-GATED CONTENT
   A tree owner can set a minimum seed score to view their public tree.
   This incentivizes newcomers to seed something before consuming.
   (Controversial — should be optional and off by default.)
```

### 7.5 Proof-of-Seed Economics

```
SEEDING POPULAR CONTENT:
  Linux ISOs, blockbuster movies → many seeders → low rarity → low score
  Easy to do, but not very valuable to the network

SEEDING RARE CONTENT:
  Obscure research papers, old documentaries → few seeders → high rarity → high score
  Harder to find, but extremely valuable to the network

RESULT:
  People are incentivized to seek out and preserve rare knowledge.
  The system automatically values preservation over popularity.
  The Long Tail becomes the treasure chest.

NO TOKENS NEEDED:
  Score is computed locally by each peer.
  Verified via challenge-response.
  No consensus mechanism required.
  No blockchain. No mining. No gas fees.
```

---

## 8. Cross-Device Sync

### 8.1 The Problem

A user has the same identity on their laptop (extension), phone (app), and desktop (app). How do they sync without a server?

### 8.2 Solution: Self-Sync via Mutable Torrent

```
1. Your forest torrent includes encrypted private tree blobs
2. All your devices seed your forest torrent
3. When Device A updates a private tree:
   a. Re-encrypt the tree
   b. Update the forest torrent
   c. Publish new infohash to DHT
4. Device B periodically checks your own DHT entry
   (it knows your pubkey — it IS you)
5. Device B sees new seq number → downloads update → decrypts
6. Conflict resolution: highest sequence number wins
   (same as BEP 46 guarantees)
```

### 8.3 Conflict Resolution

If two devices update the same tree simultaneously:

```
Device A publishes seq=5 with changes [add snip X]
Device B publishes seq=5 with changes [add snip Y]

DHT nodes keep the higher seq. If equal seq, different nodes may
have different versions (split-brain).

Resolution when devices reconnect:
1. Both devices resolve their own pubkey from DHT
2. They may get the other device's version
3. Merge strategy: UNION of changes
   - Both snip X and snip Y are kept
   - tree.json is merged (both nodes added)
   - New merged version published as seq=6
4. Edge case (same node edited differently):
   - Last-write-wins based on node.updated timestamp
   - Both versions preserved in a "_conflicts" section
   - User resolves manually

For MVP: last-write-wins is acceptable. Advanced merge later.
```

---

## 9. Network Configuration

### 9.1 Tracker List

Default trackers (WebSocket, for browser WebRTC signaling):

```
wss://tracker.openwebtorrent.com
wss://tracker.webtorrent.dev
wss://tracker.btorrent.xyz
wss://tracker.files.fm:7073/announce
```

Users can add custom trackers. Running your own tracker is trivial (bittorrent-tracker npm package, ~20 lines of code).

### 9.2 DHT Bootstrap

Default bootstrap nodes:

```
router.bittorrent.com:6881
dht.transmissionbt.com:6881
router.utorrent.com:6881
dht.libtorrent.org:25401
```

After initial bootstrap, the client maintains its own routing table and reconnects directly to known peers.

### 9.3 Connectivity Considerations

```
BROWSERS:
  - Can only use WebRTC for peer connections
  - Need WebSocket trackers for signaling
  - Cannot participate in "native" BitTorrent DHT directly
  - Use DHT bridge: WebSocket connection to a DHT gateway
    that translates to/from UDP-based DHT

NATIVE APPS (desktop, mobile):
  - Can use native UDP for DHT
  - Can use TCP/uTP for peer connections
  - Can talk to regular BitTorrent clients
  - Can also use WebRTC to talk to browser peers

BRIDGE BETWEEN WORLDS:
  - "Hybrid peers" run both WebRTC (for browsers) and native protocols
  - Anyone running the desktop app IS a hybrid peer
  - This bridges browser-only users into the wider BitTorrent network
```

### 9.4 NAT Traversal

```
WebRTC handles NAT traversal via ICE:
  1. Try direct connection (works if one peer has open port)
  2. Try STUN (works for most NAT types)
  3. Fall back to TURN relay (works always, but relayed)

Default STUN servers:
  stun:stun.l.google.com:19302
  stun:stun1.l.google.com:19302
  stun:global.stun.twilio.com:3478

TURN is needed for ~10-15% of connections. Options:
  - Community-run TURN servers
  - User-provided TURN (in settings)
  - Cloudflare Calls (free tier)

TURN servers see encrypted WebRTC traffic. They relay but cannot read.
```

---

## 10. Bandwidth & Resource Management

### 10.1 Seeding Limits

```
Default limits:
  Upload rate:     1 MB/s  (configurable)
  Max connections: 50      (per torrent)
  Max torrents:    50      (seeding simultaneously)

Mobile defaults (more conservative):
  Upload rate:     256 KB/s
  Max connections: 10
  Max torrents:    10
  Only seed on WiFi (configurable)
  Pause seeding on low battery (< 20%)
```

### 10.2 Cache Management

```
Downloaded trees from other users consume disk space.

Cache policy:
  1. Trees from followed users: always kept
  2. Trees browsed in last 7 days: kept
  3. Trees not accessed in 7+ days: eligible for eviction
  4. Eviction is LRU (least recently used)
  5. User can pin specific trees to prevent eviction
  6. Total cache limit: configurable (default: 1 GB for extension, 5 GB for desktop)
```

### 10.3 Selective Downloading

Large trees with video content can be huge. Users don't need to download everything:

```
When resolving a tree:
  1. Always download: tree.json (small, contains structure)
  2. On demand: snippet content (when user navigates to that node)
  3. Background: thumbnails for visible nodes
  4. Never auto: full video/audio (user must explicitly request)

WebTorrent supports per-file priority. Set video files to 
priority 0 (don't download) unless explicitly requested.
```

---

## 11. Security Considerations

### 11.1 Threat Model

```
THREAT: Malicious peer sends fake tree data
MITIGATION: BEP 46 signature verification. Every tree update is signed
by the owner's ed25519 key. Can't forge without the secret key.

THREAT: DHT poisoning (fake entries for a pubkey)
MITIGATION: BEP 44 mutable items include signature verification at the 
DHT node level. Nodes reject entries with invalid signatures.

THREAT: Content injection in downloaded torrents
MITIGATION: BitTorrent piece hashes. Every piece is verified against 
the infohash (which is signed by the tree owner).

THREAT: Tracking via torrent participation
MITIGATION: 
  - Private trees are encrypted (can't determine content from traffic)
  - Public tree participation is intentionally visible (you choose to be public)
  - IP address is exposed to peers (same as any BitTorrent usage)
  - Optional: VPN/Tor for IP privacy (user responsibility)

THREAT: Sybil attack on proof-of-seed reputation
MITIGATION: Proof-of-seed requires actual bandwidth commitment.
Creating 1000 fake identities requires seeding from 1000 IPs with 
real bandwidth. Cost scales linearly with attack size.

THREAT: Eclipse attack (surrounding a peer with malicious nodes)
MITIGATION: Connect to multiple independent trackers + DHT.
Diverse peer sources make eclipse attacks impractical.
```

### 11.2 Content Safety

```
The system is designed for knowledge curation, not anonymous file sharing.
However, since content is user-published and distributed:

1. Each tree is clearly attributed to a public key (identity)
2. Cross-links create an audit trail
3. Proof-of-seed creates accountability (reputation at stake)
4. No anonymity layer by default (IP is visible to peers)
5. Client can optionally block/report trees (local blocklist)
6. Community-curated blocklists can be shared as trees themselves
```

---

## 12. Implementation Dependencies

### 12.1 Core Libraries

```
webtorrent           - WebTorrent client (WebRTC-based BitTorrent)
bittorrent-dht       - DHT client (for native apps)
bep46-mutable-store  - BEP 46 mutable torrent wrapper
create-torrent       - Torrent file creation
parse-torrent        - Torrent file parsing
tweetnacl            - Ed25519 signing + X25519 encryption
idb-chunk-store      - IndexedDB storage backend for WebTorrent
bencode              - BitTorrent bencoding
```

### 12.2 Browser-Specific

```
For extension (offscreen document):
  webtorrent/webtorrent.min.js  - Browser build
  
For DHT in browsers:
  Need a WebSocket→DHT bridge since browsers can't do raw UDP.
  Options:
    a. bittorrent-dht-relay  (connect to a relay that bridges to DHT)
    b. Run DHT operations through hybrid peers
    c. Use simple HTTP DHT gateway (minimal server, just proxies DHT)
  
  For MVP: option (a) is simplest. Anyone can run a relay.
  Long term: option (b) with desktop app as hybrid peer.
```

---

## 13. Summary: What Runs Where

```
┌──────────────────────┬──────────────┬──────────────┬──────────────┐
│ Component            │ Extension    │ Mobile App   │ Desktop App  │
├──────────────────────┼──────────────┼──────────────┼──────────────┤
│ WebTorrent client    │ Offscreen doc│ Background   │ Main process │
│ DHT client           │ Via relay*   │ Native UDP   │ Native UDP   │
│ Torrent packaging    │ Offscreen doc│ Background   │ Main process │
│ Seeding              │ Offscreen doc│ Background   │ Always-on    │
│ BEP 46 publish       │ Via relay*   │ Native       │ Native       │
│ BEP 46 resolve       │ Via relay*   │ Native       │ Native       │
│ Proof-of-seed        │ Offscreen doc│ Background   │ Main process │
│ DHT republish cron   │ Alarms API  │ WorkManager  │ setInterval  │
│ Cache storage        │ IndexedDB   │ SQLite/Files │ Filesystem   │
│ Hybrid peer (WebRTC  │ No          │ No           │ Yes          │
│   + native BT)       │             │              │              │
└──────────────────────┴──────────────┴──────────────┴──────────────┘

* "Via relay" = WebSocket bridge to DHT. Relay is stateless, 
  anyone can run one, multiple available by default.
```

---

*End of SPEC-003. Next: SPEC-004 (Extension Architecture) — MV3 structure, offscreen document details, side panel, message passing.*

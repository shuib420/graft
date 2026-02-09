# SPEC-001: Data Model & Cryptography

> Foundation spec for the Knowledge Tree system.
> All other specs reference this document for core types and invariants.

**Status:** DRAFT
**Version:** 0.1
**Last Updated:** 2026-02-04

---

## 1. Design Principles

1. **One keypair = one identity.** No usernames, no passwords, no servers. You are your keys.
2. **Offline-first.** Every operation works without network. Sync is eventual.
3. **Content-addressed where possible.** Snip content is hashed; identical captures deduplicate.
4. **Trees are hierarchical with cross-links.** Each node has exactly one parent within its tree. Cross-links provide the DAG/graph layer across trees without complicating the core tree structure.
5. **Private by default.** New trees are private. Publicizing is an explicit action.
6. **Append-friendly.** The data model favors appending new data over mutating existing data, which maps well to torrent re-packaging (only changed files need re-hashing).

---

## 2. Identity

### 2.1 Keypair

Every user generates exactly one ed25519 signing keypair. This keypair is the root of all identity, signing, and encryption operations.

```
Identity = {
  signingPublicKey:  Uint8Array[32]    // ed25519 public key
  signingSecretKey:  Uint8Array[64]    // ed25519 secret key
}
```

Derived (computed, never stored separately):

```
encryptionPublicKey:  Uint8Array[32]   // x25519, converted from ed25519 pub
encryptionSecretKey:  Uint8Array[32]   // x25519, converted from ed25519 sec
address:              string           // hex(signingPublicKey), 64 hex chars
shortAddress:         string           // first 16 hex chars (for display)
```

### 2.2 Key Generation

Two methods supported:

**Method A: Random generation**
```
keypair = nacl.sign.keyPair()
```

**Method B: Mnemonic-derived (recommended for users)**
```
mnemonic   = generateMnemonic(128)                     // 12 words, BIP39
seed       = mnemonicToSeed(mnemonic)                  // 64 bytes
keypair    = nacl.sign.keyPair.fromSeed(seed[0..31])   // First 32 bytes as seed
```

Same mnemonic always produces same keypair. Users back up words, recover identity on any device.

### 2.3 Key Storage

Secret keys are NEVER stored in plaintext.

**At rest:**
```
passphrase       = user-provided or device biometric
salt             = random 16 bytes (generated once)
kdfOutput        = argon2id(passphrase, salt, { m: 64MB, t: 3, p: 1 })
nonce            = random 24 bytes
encryptedSecret  = nacl.secretbox(signingSecretKey, nonce, kdfOutput)
```

**Storage locations by platform:**
| Platform         | Storage                                   | Unlock           |
|------------------|-------------------------------------------|------------------|
| Chrome extension | chrome.storage.local (encrypted blob)     | Passphrase       |
| Firefox extension| browser.storage.local (encrypted blob)    | Passphrase       |
| iOS app          | Keychain Services                         | Face ID / Touch  |
| Android app      | Android Keystore                          | Biometric / PIN  |
| Desktop app      | OS keychain (Keyring/Keychain/Credential) | OS auth          |

### 2.4 Ed25519 → X25519 Conversion

Required for NaCl box encryption (private/shared trees, DMs).

The conversion is a standard birational map from the twisted Edwards curve (Ed25519) to the Montgomery curve (Curve25519). It is deterministic, one-way (pub→pub, sec→sec), and universally supported.

```
Library options:
  - libsodium-wrappers:  crypto_sign_ed25519_pk_to_curve25519()
  - @stablelib/x25519:   convertPublicKey() / convertSecretKey()
  - tweetnacl + manual:   see Reference Implementation appendix
```

### 2.5 Identity Portability

A user can run the same identity on multiple devices by:
1. Entering their mnemonic phrase on the new device, OR
2. Exporting an encrypted keyfile (QR code or file) and importing it

No server coordination needed. The identity IS the keypair. Any device with the secret key is "logged in."

---

## 3. Forest

A Forest is the root container for all of a user's trees. One identity has exactly one forest.

```typescript
interface Forest {
  version: 1                          // Schema version
  owner: Address                      // hex(signingPublicKey)
  displayName?: string                // Optional human-readable name
  bio?: string                        // Optional short description
  avatar?: ContentRef                 // Reference to image file in torrent
  created: Timestamp                  // Unix ms
  updated: Timestamp                  // Unix ms
  
  trees: TreeMeta[]                   // List of tree metadata
}
```

### 3.1 Forest Publication

The forest is published as the "root" mutable torrent for this identity.

```
BEP 46 magnet:  magnet:?xs=urn:btpk:<hex(signingPublicKey)>
DHT key:        sha1(signingPublicKey)
Payload:        signed({ seq: N, ih: <infohash of forest torrent> })
```

When someone "follows" you, they resolve this magnet link to get your forest, which lists all your public trees.

### 3.2 Forest File Layout (Torrent Contents)

```
/
├── forest.json                   // Forest metadata (public trees only listed here)
├── profile.json                  // Display name, bio, etc.
├── trees/
│   ├── <tree-id>/                // One directory per public tree
│   │   └── (see Tree spec below)
│   └── <tree-id>/
└── _encrypted/                   // Private/shared trees (opaque blobs)
    ├── <tree-id>.enc             // Encrypted tree bundles
    └── <tree-id>.enc
```

**Only public trees are browsable by others.** Private/shared trees are published as encrypted blobs purely for the owner's cross-device sync. Others who download the torrent see opaque `.enc` files they cannot decrypt.

---

## 4. Tree

A Tree is a rooted hierarchy of nodes within a forest.

### 4.1 TreeMeta (stored in forest.json)

```typescript
interface TreeMeta {
  id: TreeId                          // nanoid(12) — URL-safe, collision-resistant
  name: string                        // Human-readable name
  icon?: string                       // Single emoji
  visibility: 'private' | 'public' | 'shared'
  created: Timestamp
  updated: Timestamp
  nodeCount: number                   // Total nodes in tree
  snipCount: number                   // Total snips (leaf content)
  totalSize: number                   // Total bytes of content in tree
  tags?: string[]                     // User-assigned topic tags
}
```

### 4.2 Tree (full structure, stored in tree.json within tree directory)

```typescript
interface Tree {
  version: 1
  id: TreeId
  meta: TreeMeta
  rootNodeId: NodeId                  // Every tree has exactly one root node
  
  nodes: Record<NodeId, Node>         // All nodes, keyed by ID
  
  crossLinks: CrossLink[]            // Cross-references to/from other trees/owners
  
  // Only present for shared trees
  sharing?: {
    members: SharedMember[]
    keyVersion: number                // Incremented on member removal (key rotation)
  }
}
```

### 4.3 Tree Invariants

1. Every tree has exactly one root node whose `parentId` is `null`.
2. Every non-root node has exactly one `parentId` pointing to another node in the same tree.
3. No cycles: following `parentId` from any node always reaches the root.
4. Node IDs are unique within a tree. Globally unique by convention (nanoid collision probability is negligible).
5. `children` arrays define ordering of child nodes (user-controllable via drag-and-drop).

### 4.4 Tree-Level Operations

| Operation       | Effect on torrent                           |
|-----------------|---------------------------------------------|
| Add snip        | New node + content files, tree.json updated |
| Move node       | tree.json updated (parentId + children)     |
| Rename node     | tree.json updated                           |
| Delete node     | tree.json updated, content files removed    |
| Add cross-link  | tree.json updated (crossLinks array)        |
| Change visibility | forest.json updated, encryption changes  |

---

## 5. Node

A Node is either a **branch** (organizational container) or a **snip** (captured content).

### 5.1 Node Structure

```typescript
interface Node {
  id: NodeId                          // nanoid(16)
  type: 'branch' | 'snip'
  title: string                       // Display name
  parentId: NodeId | null             // null only for root node
  children: NodeId[]                  // Ordered child IDs
  created: Timestamp
  updated: Timestamp
  
  // Only present for type === 'snip'
  snip?: SnipData
  
  // User-provided
  note?: string                       // Markdown annotation
  tags?: string[]                     // User tags (in addition to LLM tags)
}
```

### 5.2 Branch Nodes

Branches are purely organizational. They have a title, optional note, and children. They contain no captured content.

```
Example tree structure:

Cinema (root, branch)
├── Directors (branch)
│   ├── Christopher Nolan (branch)
│   │   ├── "Nolan's ship was real" (snip)
│   │   ├── "Interstellar black hole" (snip)
│   │   └── Techniques (branch)
│   │       ├── "Practical effects philosophy" (snip)
│   │       └── "IMAX camera usage" (snip)
│   └── David Lynch (branch)
│       └── "Lynch on transcendental meditation" (snip)
└── Theory (branch)
    └── "Auteur theory origins" (snip)
```

### 5.3 Snip Nodes

Snips are leaf-level (or near-leaf) nodes that contain captured content.

```typescript
interface SnipData {
  // Source information
  source: {
    url: string                       // Original URL
    domain: string                    // Extracted domain
    capturedAt: Timestamp             // When the snip was taken
    pageTitle: string                 // <title> of source page
    author?: string                   // Extracted author if available
    publishedAt?: Timestamp           // Original publish date if available
  }
  
  // What type of content was captured
  contentType: ContentType            // See §5.4
  
  // Files stored in the torrent (relative paths from tree root)
  // Example: "snippets/n_a1b2c3/content.html"
  files: SnipFile[]
  
  // Anchor for "view in context" feature
  anchor?: {
    selector: string                  // CSS selector or XPath
    textBefore: string                // 200 chars before selection
    textAfter: string                 // 200 chars after selection
    scrollY?: number                  // Approximate scroll position
  }
  
  // LLM-generated analysis (can be regenerated)
  analysis?: SnipAnalysis
}
```

### 5.4 Content Types

```typescript
type ContentType = 
  | 'text'           // Selected text / article
  | 'image'          // Image capture
  | 'video'          // Video (metadata + optional full file)
  | 'audio'          // Audio (metadata + optional full file)
  | 'pdf'            // PDF document
  | 'code'           // Code snippet
  | 'social'         // Social media post (tweet, reddit, etc.)
  | 'region'         // Screen region capture (screenshot + OCR)
  | 'file'           // Arbitrary file (dragged in, shared)
  | 'note'           // Pure user-written note (no external source)
```

### 5.5 Snip Files

```typescript
interface SnipFile {
  path: string                        // Relative path within tree dir
  filename: string                    // Human-readable filename
  mimeType: string                    // MIME type
  size: number                        // Bytes
  sha256: string                      // Content hash (hex)
  role: FileRole                      // What this file represents
}

type FileRole =
  | 'primary'          // The main captured content
  | 'clean-text'       // Extracted plain text
  | 'original-html'    // Original HTML with formatting
  | 'screenshot'       // Visual snapshot
  | 'thumbnail'        // Smaller preview image
  | 'transcript'       // Text transcript of audio/video
  | 'subtitles'        // SRT/VTT subtitle file
  | 'metadata'         // Extended metadata JSON
  | 'media'            // Embedded media (images in article, etc.)
  | 'full-media'       // Full video/audio download
  | 'ocr'              // OCR output text
```

### 5.6 Content Type → File Mapping

Each content type produces a standard set of files:

```
text:
  ├── content.html        (primary)        ~1-50 KB
  ├── clean.txt           (clean-text)     ~1-20 KB
  ├── screenshot.webp     (screenshot)     ~50-500 KB
  └── meta.json           (metadata)       ~1 KB

image:
  ├── image.{ext}         (primary)        ~100 KB - 20 MB
  ├── thumb.webp          (thumbnail)      ~10-50 KB
  └── meta.json           (metadata)       ~1 KB

video:
  ├── thumb.webp          (thumbnail)      ~20-100 KB
  ├── transcript.txt      (transcript)     ~5-50 KB
  ├── subtitles.vtt       (subtitles)      ~5-50 KB
  ├── meta.json           (metadata)       ~2 KB
  └── video.mp4           (full-media)     ~50 MB - 2 GB  [OPTIONAL]

audio:
  ├── thumb.webp          (thumbnail)      ~10-50 KB
  ├── transcript.txt      (transcript)     ~5-100 KB
  ├── meta.json           (metadata)       ~2 KB
  └── audio.{ext}         (full-media)     ~20-200 MB     [OPTIONAL]

pdf:
  ├── document.pdf        (primary)        ~100 KB - 50 MB
  ├── clean.txt           (clean-text)     ~5-500 KB
  ├── thumb.webp          (thumbnail)      ~20-100 KB
  └── meta.json           (metadata)       ~1 KB

code:
  ├── code.{ext}          (primary)        ~1-100 KB
  ├── meta.json           (metadata)       ~1 KB
  └── screenshot.webp     (screenshot)     ~20-100 KB     [OPTIONAL]

social:
  ├── post.json           (primary)        ~1-10 KB
  ├── screenshot.webp     (screenshot)     ~50-500 KB
  ├── media/              (media)          ~0-20 MB
  └── meta.json           (metadata)       ~2 KB

region:
  ├── capture.webp        (primary)        ~50-500 KB
  ├── ocr.txt             (ocr)            ~1-10 KB
  └── meta.json           (metadata)       ~1 KB

note:
  └── note.md             (primary)        ~1-50 KB
```

### 5.7 Snip Analysis (LLM-generated)

```typescript
interface SnipAnalysis {
  version: number                     // Analysis schema version
  model: string                       // Which model generated this
  generatedAt: Timestamp
  
  summary: string                     // One-line summary
  entities: Entity[]                  // Extracted named entities
  tags: string[]                      // Auto-generated tags
  
  suggestedLinks: SuggestedLink[]     // Potential cross-links
  
  // Content-type-specific
  keyQuotes?: string[]                // For text: notable quotes
  speakers?: string[]                 // For audio/video: identified speakers
  codeLanguage?: string               // For code: detected language
  sentiment?: 'positive' | 'neutral' | 'negative' | 'mixed'
}

interface Entity {
  name: string                        // "Christopher Nolan"
  type: 'person' | 'org' | 'place' | 'concept' | 'work' | 'event'
  salience: number                    // 0-1, how central to the snip
}

interface SuggestedLink {
  targetOwner: Address                // Pubkey of target tree owner
  targetTree: TreeId
  targetNode: NodeId
  reason: string                      // Why the LLM thinks these are related
  confidence: number                  // 0-1
}
```

---

## 6. Cross-Links

Cross-links are the connective tissue of the knowledge graph. They connect nodes across trees and across users.

### 6.1 CrossLink Structure

```typescript
interface CrossLink {
  id: string                          // nanoid(16)
  
  from: NodeRef                       // Source node
  to: NodeRef                         // Target node
  
  createdBy: Address                  // Who created this link
  created: Timestamp
  
  label?: string                      // Relationship description
  bidirectional: boolean              // If true, both sides acknowledge
  
  // Cryptographic proof that createdBy actually made this link
  signature: string                   // hex(ed25519.sign(canonical(from, to, label, created), secretKey))
}

interface NodeRef {
  owner: Address                      // Tree owner's pubkey
  tree: TreeId
  node: NodeId
}
```

### 6.2 Cross-Link Types

```
INTERNAL:  from.owner === to.owner && from.tree === to.tree
           Link within the same tree. Rare (trees are hierarchical),
           but useful for "see also" references.

INTRA-FOREST: from.owner === to.owner && from.tree !== to.tree
           Link between your own trees.
           Example: Cinema/Nolan/Techniques ↔ Engineering/Prototyping

INTER-FOREST: from.owner !== to.owner
           Link between different users' trees.
           Example: Your Cinema tree ↔ Alice's Film Theory tree
           This is the discovery mechanism.
```

### 6.3 Cross-Link Storage

Cross-links are stored in the tree.json of the **creator's** tree (the `from` side).

If the link is bidirectional and the `to` owner is a different user, the `to` owner may optionally store a reciprocal link in their tree.json. This is not enforced — either side can independently create/delete their reference.

### 6.4 Cross-Link Verification

Anyone can verify a cross-link is authentic:
```
signature_valid = ed25519.verify(
  canonical_bytes(from, to, label, created),
  link.signature,
  public_key_of(link.createdBy)
)
```

This prevents forgery — you can't create a cross-link pretending to be someone else.

### 6.5 Cross-Link Discovery

When viewing a node, the client can:
1. Check local cross-links (in the tree.json)
2. Check cross-links from followed users (in their tree.jsons)
3. Optionally: query known peers for cross-links pointing to this node

This is purely client-side aggregation. No server indexes cross-links.

---

## 7. Encryption

### 7.1 Algorithms

```
Symmetric encryption:  XSalsa20-Poly1305 (NaCl secretbox)
  - Key:   32 bytes
  - Nonce: 24 bytes
  - Auth:  Built-in (Poly1305 MAC)

Asymmetric encryption: X25519-XSalsa20-Poly1305 (NaCl box)
  - Uses x25519 keys derived from ed25519 identity
  - Ephemeral nonce per message

Key derivation:        Argon2id (for passphrase → encryption key)
  - Memory:  64 MB
  - Iterations: 3
  - Parallelism: 1
```

### 7.2 Private Tree Encryption

```
1. Generate random symmetric key K (32 bytes)
2. Encrypt all tree content with K:
     encrypted_tree = secretbox(serialize(tree), nonce_t, K)
     encrypted_files = for each file: secretbox(file_bytes, nonce_f, K)
3. Wrap K for the owner:
     wrapped_key = box(K, nonce_k, owner.encryptionPub, owner.encryptionSec)
4. Store:
     _encrypted/<treeId>.enc = {
       version: 1,
       wrappedKey: wrapped_key,
       nonce_k: nonce_k,
       tree: { nonce: nonce_t, data: encrypted_tree },
       files: [{ path, nonce, data }]
     }
```

### 7.3 Shared Tree Encryption

Same as private, except step 3 wraps K for each member:

```
wrapped_keys = members.map(member => ({
  recipient: member.address,
  wrappedKey: box(K, nonce_k, member.encryptionPub, owner.encryptionSec),
  nonce: nonce_k
}))
```

### 7.4 Key Rotation (Member Removal)

When a member is removed from a shared tree:
1. Generate new symmetric key K'
2. Re-encrypt all content with K'
3. Wrap K' for remaining members only
4. Increment `sharing.keyVersion`
5. Republish torrent

The removed member may still have the old content cached, but cannot decrypt future updates.

### 7.5 Shared Tree Member Management

```typescript
interface SharedMember {
  address: Address                    // Member's pubkey
  displayName?: string
  role: 'owner' | 'editor' | 'viewer'
  added: Timestamp
  addedBy: Address
}
```

| Role    | Can read | Can add snips | Can edit structure | Can add/remove members |
|---------|----------|---------------|--------------------|-----------------------|
| viewer  | ✓        |               |                    |                       |
| editor  | ✓        | ✓             | ✓                  |                       |
| owner   | ✓        | ✓             | ✓                  | ✓                     |

---

## 8. Timestamps & Ordering

### 8.1 Timestamp Format

All timestamps are Unix milliseconds (int64). Displayed in user's local timezone by the client.

```typescript
type Timestamp = number   // Date.now() — milliseconds since Unix epoch
```

### 8.2 Ordering

Within a tree:
- Nodes are ordered by their position in the parent's `children` array (user-controlled via drag-and-drop)
- Snips have a `created` timestamp for chronological views

Across the network:
- BEP 46 sequence numbers provide total ordering of tree versions
- Higher sequence number = newer version, always wins

---

## 9. Content Addressing

### 9.1 Snip Content Hashing

Every file stored in a snip has a SHA-256 hash recorded in the `SnipFile.sha256` field.

Uses:
1. **Integrity verification** — confirm downloaded content matches
2. **Deduplication** — if two snips capture the same image, we can detect it
3. **Cross-referencing** — "find all snips that reference this image"

### 9.2 Torrent-Level Addressing

Each tree version is a standard BitTorrent infohash (SHA-1 of torrent info dict). BEP 46 maps your pubkey to the latest infohash via DHT.

```
Address resolution:

btpk:<pubkey>
    → DHT lookup: sha1(pubkey)
    → Signed entry: { ih: <infohash>, seq: N }
    → Torrent download: infohash → files
    → Parse forest.json → list trees
    → Navigate to specific tree
```

---

## 10. Size Constraints & Limits

| Item                    | Limit                | Rationale                                    |
|-------------------------|----------------------|----------------------------------------------|
| Tree name               | 100 UTF-8 chars      | Display sanity                               |
| Node title              | 500 UTF-8 chars      | Display sanity                               |
| User note               | 50,000 UTF-8 chars   | ~10 pages of notes                           |
| Tags per node           | 20                   | Prevent tag spam                             |
| Tag length              | 50 UTF-8 chars       | Display sanity                               |
| Children per node       | 10,000               | Performance (rendering, torrent packaging)   |
| Nodes per tree          | 100,000              | Torrent size, tree.json parsing              |
| Trees per forest        | 1,000                | Forest.json size                             |
| Single file size        | 2 GB                 | WebTorrent piece size limits                 |
| Total tree size         | 50 GB                | Practical seeding limit                      |
| Cross-links per tree    | 50,000               | tree.json size                               |
| Shared tree members     | 100                  | Key wrapping overhead                        |
| Display name            | 50 UTF-8 chars       | Display sanity                               |
| Bio                     | 500 UTF-8 chars      | Display sanity                               |

---

## 11. Serialization

### 11.1 JSON Encoding

All `.json` files use UTF-8 encoded JSON. Keys are camelCase. Null values are omitted (not included as `null`).

### 11.2 Canonical Serialization (for signatures)

When signing data (cross-links, DHT entries), we need deterministic byte output:

```
canonical(object) = JSON.stringify(object, Object.keys(object).sort())
```

Keys sorted alphabetically, no whitespace, no undefined/null values. This ensures the same logical object always produces the same bytes for signing.

### 11.3 File Paths

All file paths within a torrent use forward slashes, are relative to the torrent root, and contain only ASCII alphanumeric characters, hyphens, underscores, dots, and forward slashes.

```
Valid:    snippets/n_a1b2c3/content.html
Valid:    snippets/n_a1b2c3/media/img-01.webp
Invalid:  snippets/n a1b2c3/content.html     (space)
Invalid:  snippets\n_a1b2c3\content.html     (backslash)
```

---

## 12. Type Summary (Quick Reference)

```
Identity
  ├── signingPublicKey: bytes[32]
  ├── signingSecretKey: bytes[64]   (encrypted at rest)
  └── derived: encryptionPub, encryptionSec, address

Forest
  ├── owner: Address
  ├── displayName?, bio?, avatar?
  ├── trees: TreeMeta[]
  └── published as: btpk:<owner>

TreeMeta
  ├── id: TreeId
  ├── name, icon?, visibility, tags?
  ├── nodeCount, snipCount, totalSize
  └── timestamps

Tree
  ├── meta: TreeMeta
  ├── rootNodeId: NodeId
  ├── nodes: { [NodeId]: Node }
  ├── crossLinks: CrossLink[]
  └── sharing?: { members, keyVersion }

Node
  ├── id: NodeId
  ├── type: 'branch' | 'snip'
  ├── title, parentId, children[]
  ├── note?, tags?
  └── snip?: SnipData

SnipData
  ├── source: { url, domain, capturedAt, ... }
  ├── contentType: ContentType
  ├── files: SnipFile[]
  ├── anchor?: { selector, textBefore, textAfter }
  └── analysis?: SnipAnalysis

CrossLink
  ├── from: NodeRef, to: NodeRef
  ├── createdBy: Address
  ├── label?, bidirectional
  └── signature: bytes
```

---

## Appendix A: ID Generation

```typescript
import { nanoid } from 'nanoid'

function generateTreeId(): TreeId   { return nanoid(12) }
function generateNodeId(): NodeId   { return nanoid(16) }
function generateLinkId(): string   { return nanoid(16) }
```

nanoid properties:
- URL-safe alphabet: `A-Za-z0-9_-`
- 16 chars ≈ 2^95 combinations (effectively zero collision probability)
- No sequential component (privacy-preserving)

## Appendix B: Example forest.json

```json
{
  "version": 1,
  "owner": "a3f8c9d2e1b4a7f6c3d8e2b5a9f1c4d7e6b3a8f2c5d9e1b7a4f6c8d2e3b5a9f1",
  "displayName": "Marco",
  "bio": "Film nerd. Systems thinker.",
  "created": 1733155200000,
  "updated": 1738627200000,
  "trees": [
    {
      "id": "Hk8mPq2nR4wX",
      "name": "Cinema",
      "icon": "🎬",
      "visibility": "public",
      "created": 1733155200000,
      "updated": 1738627200000,
      "nodeCount": 47,
      "snipCount": 31,
      "totalSize": 52428800,
      "tags": ["film", "directors", "cinema"]
    },
    {
      "id": "Yt3nKp7mW9vB",
      "name": "Engineering",
      "icon": "🔧",
      "visibility": "public",
      "created": 1733241600000,
      "updated": 1738540800000,
      "nodeCount": 24,
      "snipCount": 19,
      "totalSize": 15728640,
      "tags": ["engineering", "systems", "design"]
    },
    {
      "id": "Lm5wQr8nP2xK",
      "name": "Journal",
      "icon": "📓",
      "visibility": "private",
      "created": 1733328000000,
      "updated": 1738627200000,
      "nodeCount": 156,
      "snipCount": 142,
      "totalSize": 8388608
    }
  ]
}
```

## Appendix C: Example tree.json (partial)

```json
{
  "version": 1,
  "id": "Hk8mPq2nR4wX",
  "meta": {
    "id": "Hk8mPq2nR4wX",
    "name": "Cinema",
    "icon": "🎬",
    "visibility": "public",
    "created": 1733155200000,
    "updated": 1738627200000,
    "nodeCount": 5,
    "snipCount": 2,
    "totalSize": 1048576,
    "tags": ["film", "directors"]
  },
  "rootNodeId": "n_root_cinema_01",
  "nodes": {
    "n_root_cinema_01": {
      "id": "n_root_cinema_01",
      "type": "branch",
      "title": "Cinema",
      "parentId": null,
      "children": ["n_directors_01"],
      "created": 1733155200000,
      "updated": 1738627200000
    },
    "n_directors_01": {
      "id": "n_directors_01",
      "type": "branch",
      "title": "Directors",
      "parentId": "n_root_cinema_01",
      "children": ["n_nolan_01"],
      "created": 1733155200000,
      "updated": 1738627200000
    },
    "n_nolan_01": {
      "id": "n_nolan_01",
      "type": "branch",
      "title": "Christopher Nolan",
      "parentId": "n_directors_01",
      "children": ["n_snip_ship", "n_snip_imax"],
      "created": 1733155200000,
      "updated": 1738627200000
    },
    "n_snip_ship": {
      "id": "n_snip_ship",
      "type": "snip",
      "title": "Nolan's Dunkirk ship was real",
      "parentId": "n_nolan_01",
      "children": [],
      "created": 1738627200000,
      "updated": 1738627200000,
      "note": "Example of his commitment to practical effects",
      "tags": ["practical-effects"],
      "snip": {
        "source": {
          "url": "https://www.vanityfair.com/nolan-dunkirk-interview",
          "domain": "vanityfair.com",
          "capturedAt": 1738627200000,
          "pageTitle": "Christopher Nolan on Making Dunkirk"
        },
        "contentType": "text",
        "files": [
          {
            "path": "snippets/n_snip_ship/content.html",
            "filename": "content.html",
            "mimeType": "text/html",
            "size": 4096,
            "sha256": "a1b2c3d4...",
            "role": "primary"
          },
          {
            "path": "snippets/n_snip_ship/clean.txt",
            "filename": "clean.txt",
            "mimeType": "text/plain",
            "size": 1024,
            "sha256": "e5f6a7b8...",
            "role": "clean-text"
          },
          {
            "path": "snippets/n_snip_ship/screenshot.webp",
            "filename": "screenshot.webp",
            "mimeType": "image/webp",
            "size": 204800,
            "sha256": "c9d0e1f2...",
            "role": "screenshot"
          }
        ],
        "anchor": {
          "selector": "#article-body > p:nth-child(7)",
          "textBefore": "...spent months preparing for the sequence. ",
          "textAfter": " The director explained that CGI simply..."
        },
        "analysis": {
          "version": 1,
          "model": "llama-3.1-8b",
          "generatedAt": 1738627201000,
          "summary": "Nolan built a full-scale ship for Dunkirk, reflecting his practical effects philosophy",
          "entities": [
            { "name": "Christopher Nolan", "type": "person", "salience": 0.95 },
            { "name": "Dunkirk", "type": "work", "salience": 0.85 }
          ],
          "tags": ["practical-effects", "filmmaking", "production-design"],
          "suggestedLinks": [],
          "keyQuotes": ["insisted on building a full-scale ship"]
        }
      }
    }
  },
  "crossLinks": [
    {
      "id": "cl_pract_eng_01",
      "from": {
        "owner": "a3f8c9d2e1b4a7f6...",
        "tree": "Hk8mPq2nR4wX",
        "node": "n_snip_ship"
      },
      "to": {
        "owner": "a3f8c9d2e1b4a7f6...",
        "tree": "Yt3nKp7mW9vB",
        "node": "n_prototyping_03"
      },
      "createdBy": "a3f8c9d2e1b4a7f6...",
      "created": 1738627300000,
      "label": "Physical prototyping vs digital simulation",
      "bidirectional": true,
      "signature": "f1e2d3c4b5a6..."
    }
  ]
}
```

---

*End of SPEC-001. Next: SPEC-002 (Capture System) and SPEC-003 (P2P Network Layer).*

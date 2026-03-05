// SPEC-001: Data Model Types
// All core types for Knowledge Tree

// --- Primitives ---

/** Unix milliseconds timestamp */
export type Timestamp = number;

/** hex(ed25519 public key), 64 hex chars */
export type Address = string;

/** nanoid(12) — URL-safe tree identifier */
export type TreeId = string;

/** nanoid(16) — URL-safe node identifier */
export type NodeId = string;

/** SHA-256 hex hash of content */
export type ContentHash = string;

/** Reference to a file within a torrent */
export type ContentRef = string;

// --- Identity ---

export interface Identity {
  signingPublicKey: Uint8Array; // 32 bytes
  signingSecretKey: Uint8Array; // 64 bytes
}

export interface EncryptionKeys {
  encryptionPublicKey: Uint8Array; // 32 bytes, x25519
  encryptionSecretKey: Uint8Array; // 32 bytes, x25519
}

export interface StoredIdentity {
  publicKey: string; // hex
  encryptedSecret: string; // base64
  nonce: string; // base64
  salt: string; // base64
}

// --- Forest ---

export interface Forest {
  version: 1;
  owner: Address;
  displayName?: string;
  bio?: string;
  avatar?: ContentRef;
  created: Timestamp;
  updated: Timestamp;
  trees: TreeMeta[];
}

// --- Tree ---

export type TreeVisibility = 'private' | 'public' | 'shared';

export interface TreeMeta {
  id: TreeId;
  name: string;
  icon?: string;
  visibility: TreeVisibility;
  created: Timestamp;
  updated: Timestamp;
  nodeCount: number;
  snipCount: number;
  totalSize: number;
  tags?: string[];
  /** Current torrent infohash when published. Included in forest so followers can download directly. */
  infohash?: string;
}

export interface Tree {
  version: 1;
  id: TreeId;
  meta: TreeMeta;
  rootNodeId: NodeId;
  nodes: Record<NodeId, Node>;
  crossLinks: CrossLink[];
  sharing?: {
    members: SharedMember[];
    keyVersion: number;
  };
}

export type MemberRole = 'owner' | 'editor' | 'viewer';

export interface SharedMember {
  address: Address;
  displayName?: string;
  role: MemberRole;
  added: Timestamp;
  addedBy: Address;
}

// --- Node ---

export type NodeType = 'branch' | 'snip';

export interface Node {
  id: NodeId;
  type: NodeType;
  title: string;
  parentId: NodeId | null;
  children: NodeId[];
  created: Timestamp;
  updated: Timestamp;
  snip?: SnipData;
  note?: string;
  tags?: string[];
}

// --- Snip ---

export type ContentType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'code'
  | 'social'
  | 'region'
  | 'file'
  | 'note';

export interface SnipSource {
  url: string;
  domain: string;
  capturedAt: Timestamp;
  pageTitle: string;
  author?: string;
  publishedAt?: Timestamp;
}

export interface SnipAnchor {
  selector: string;
  textBefore: string;
  textAfter: string;
  scrollY?: number;
}

export type FileRole =
  | 'primary'
  | 'clean-text'
  | 'original-html'
  | 'screenshot'
  | 'thumbnail'
  | 'transcript'
  | 'subtitles'
  | 'metadata'
  | 'media'
  | 'full-media'
  | 'ocr';

export interface SnipFile {
  path: string;
  filename: string;
  mimeType: string;
  size: number;
  sha256: ContentHash;
  role: FileRole;
  /** Relative path to file on disk (app storage). Used for copied/downloaded files. */
  storagePath?: string;
  /** Absolute path to original file on device. File stays in place, no copy. */
  contentUri?: string;
}

export interface SnipData {
  source: SnipSource;
  contentType: ContentType;
  files: SnipFile[];
  anchor?: SnipAnchor;
  analysis?: SnipAnalysis;
}

// --- Analysis (LLM-generated) ---

export type EntityType = 'person' | 'org' | 'place' | 'concept' | 'work' | 'event';
export type Sentiment = 'positive' | 'neutral' | 'negative' | 'mixed';

export interface Entity {
  name: string;
  type: EntityType;
  salience: number; // 0-1
}

export interface SuggestedLink {
  targetOwner: Address;
  targetTree: TreeId;
  targetNode: NodeId;
  reason: string;
  confidence: number; // 0-1
}

export interface SnipAnalysis {
  version: number;
  model: string;
  generatedAt: Timestamp;
  summary: string;
  entities: Entity[];
  tags: string[];
  suggestedLinks: SuggestedLink[];
  keyQuotes?: string[];
  speakers?: string[];
  codeLanguage?: string;
  sentiment?: Sentiment;
}

// --- Cross-Links ---

export interface NodeRef {
  owner: Address;
  tree: TreeId;
  node: NodeId;
}

export interface TextRange {
  text: string;
  startOffset: number;
  endOffset: number;
}

export interface CrossLink {
  id: string;
  from: NodeRef;
  to: NodeRef;
  createdBy: Address;
  created: Timestamp;
  label?: string;
  textRange?: TextRange;
  bidirectional: boolean;
  signature: string; // hex(ed25519 signature)
}

// --- Follow (Phase 2) ---

export interface TrackedTree {
  treeId: TreeId;
  lastSeenSeq: number;
  cached: boolean;
}

export interface Follow {
  address: Address;
  displayName?: string;
  followedAt: Timestamp;
  lastChecked: Timestamp;
  lastSeenSeq: number;
  trackedTrees: TrackedTree[];
}

// --- Cached Tree (Phase 2) ---

export interface CachedTree {
  ownerAddress: Address;
  treeId: TreeId;
  treeName?: string;
  lastAccessed: Timestamp;
  totalSize: number;
  infohash: string;
  seq: number;
  pinned: boolean;
}

// --- Publish Queue (Phase 2) ---

export type PublishStatus = 'dirty' | 'debouncing' | 'publishing' | 'clean';

export interface PublishQueueItem {
  treeId: TreeId;
  status: PublishStatus;
  debounceUntil?: Timestamp;
  lastPublished?: Timestamp;
}

// --- LLM Queue (Phase 3) ---

export type QueueStatus = 'queued' | 'processing' | 'complete' | 'failed';

export interface LLMQueueItem {
  id: string;
  snipId: NodeId;
  status: QueueStatus;
  content: string;
  created: Timestamp;
  result?: SnipAnalysis;
}

// --- Download Queue (Phase 4) ---

export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'processing'
  | 'complete'
  | 'failed';

export interface DownloadQueueItem {
  id: string;
  snipId: NodeId;
  url: string;
  type: 'video' | 'audio';
  status: DownloadStatus;
  progress: number;
  attempts: number;
  maxAttempts: number;
  created: Timestamp;
  fileSize?: number;
  downloadedBytes?: number;
}

// --- Correction (Phase 3) ---

export interface CorrectionRecord {
  id: string;
  contentType: ContentType;
  domain: string;
  suggested: { tree: string; path: string[] };
  actual: { tree: string; path: string[] };
  keywords: string[];
  created: Timestamp;
}

// --- Seed Attestation (Phase 6) ---

export interface SeedAttestation {
  id: string;
  address: Address;
  infohash: string;
  pieceIndex: number;
  nonce: string; // hex
  proof?: string;
  signature?: string;
  verified: boolean;
  created: Timestamp;
}

export interface SeedScoreEntry {
  infohash: string;
  treeName: string;
  treeOwner: Address;
  rarity: number;
  size: number;
  uptime: number;
  score: number;
}

export interface SeedScore {
  address: Address;
  totalScore: number;
  breakdown: SeedScoreEntry[];
  calculatedAt: Timestamp;
}

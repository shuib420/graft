import Dexie, { type EntityTable } from 'dexie';

// --- Dexie table row types (flat, storage-oriented) ---

// Phase 1: Core

export interface IdentityRow {
  id: 'current'; // singleton
  publicKey: string;
  encryptedSecret: string;
  nonce: string;
  salt: string;
}

export interface ForestRow {
  id: string; // 'public' or 'private'
  data: string; // JSON-serialized Forest (public) or JSON { ciphertext, nonce } (private)
}

export interface TreeRow {
  id: string; // TreeId
  data: string; // JSON-serialized Tree
  name: string; // denormalized for listing
  visibility: string;
  updated: number;
}

export interface NodeRow {
  id: string; // `${treeId}/${nodeId}` compound key
  treeId: string;
  nodeId: string;
  parentId: string | null;
  type: string;
  title: string;
  data: string; // JSON-serialized Node
  created: number;
  updated: number;
}

export interface BlobRow {
  hash: string; // SHA-256 hex
  data: Uint8Array;
  mimeType: string;
  size: number;
  refCount: number;
}

export interface SearchRow {
  id: string; // `${treeId}/${nodeId}`
  treeId: string;
  nodeId: string;
  title: string;
  text: string; // searchable text content
  contentType?: string;
}

// Phase 2: Network

export interface FollowRow {
  address: string; // PK
  lastChecked: number;
  data: string; // JSON-serialized Follow
}

export interface CachedTreeRow {
  id: string; // `${ownerAddress}/${treeId}` compound key
  ownerAddress: string;
  treeId: string;
  lastAccessed: number;
  totalSize: number;
  pinned: number; // 0 | 1 (Dexie indexes booleans poorly)
  data: string; // JSON-serialized { meta: CachedTree, tree: Tree }
}

export interface PublishQueueRow {
  treeId: string; // PK
  status: string;
  debounceUntil: number;
  lastPublished: number;
}

// Phase 3: Intelligence

export interface LLMQueueRow {
  id: string; // PK
  status: string;
  created: number;
  data: string; // JSON-serialized LLMQueueItem
}

export interface CorrectionRow {
  id: string; // PK
  created: number;
  data: string; // JSON-serialized CorrectionRecord
}

// Phase 4: Downloads

export interface DownloadQueueRow {
  id: string; // PK
  status: string;
  created: number;
  data: string; // JSON-serialized DownloadQueueItem
}

// Phase 6: Proof-of-Seed

export interface SeedAttestationRow {
  id: string; // PK
  address: string;
  infohash: string;
  verified: number; // 0 | 1
  data: string; // JSON-serialized SeedAttestation
}

export interface SeedScoreRow {
  address: string; // PK
  data: string; // JSON-serialized SeedScore
}

// Phase 2: Seq numbers (for BEP 44 monotonic sequences)

export interface SeqNumberRow {
  key: string; // PK — treeId or '__forest__'
  seq: number;
}

// --- Database ---

export class GraftDB extends Dexie {
  // Phase 1: Core
  identity!: EntityTable<IdentityRow, 'id'>;
  forest!: EntityTable<ForestRow, 'id'>;
  trees!: EntityTable<TreeRow, 'id'>;
  nodes!: EntityTable<NodeRow, 'id'>;
  blobs!: EntityTable<BlobRow, 'hash'>;
  search!: EntityTable<SearchRow, 'id'>;

  // Phase 2: Network
  follows!: EntityTable<FollowRow, 'address'>;
  cachedTrees!: EntityTable<CachedTreeRow, 'id'>;
  publishQueue!: EntityTable<PublishQueueRow, 'treeId'>;

  // Phase 3: Intelligence
  llmQueue!: EntityTable<LLMQueueRow, 'id'>;
  corrections!: EntityTable<CorrectionRow, 'id'>;

  // Phase 4: Downloads
  downloadQueue!: EntityTable<DownloadQueueRow, 'id'>;

  // Phase 6: Proof-of-Seed
  seedAttestations!: EntityTable<SeedAttestationRow, 'id'>;
  seedScores!: EntityTable<SeedScoreRow, 'address'>;

  // Phase 2: Seq numbers
  seqNumbers!: EntityTable<SeqNumberRow, 'key'>;

  constructor() {
    super('graft');

    this.version(1).stores({
      // Phase 1: Core
      identity: 'id',
      forest: 'id',
      trees: 'id, name, visibility, updated',
      nodes: 'id, treeId, nodeId, parentId, type, title, [treeId+parentId], created, updated',
      blobs: 'hash, mimeType',
      search: 'id, treeId, nodeId, *title, *text',

      // Phase 2: Network
      follows: 'address, lastChecked',
      cachedTrees: 'id, ownerAddress, treeId, lastAccessed, pinned',
      publishQueue: 'treeId, status',

      // Phase 3: Intelligence
      llmQueue: 'id, status, created',
      corrections: 'id, created',

      // Phase 4: Downloads
      downloadQueue: 'id, status, created',

      // Phase 6: Proof-of-Seed
      seedAttestations: 'id, address, infohash, verified',
      seedScores: 'address',
    });

    // Phase 2: Add seqNumbers table
    this.version(2).stores({
      seqNumbers: 'key',
    });
  }
}

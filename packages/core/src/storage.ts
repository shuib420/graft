// Storage interfaces — implement per platform (Dexie, SQLite, etc.)
// The app only depends on these interfaces, never on concrete storage.

import type {
  Address,
  Timestamp,
  Forest,
  TreeId,
  TreeMeta,
  Tree,
  NodeId,
  Node,
  StoredIdentity,
  Follow,
  CachedTree,
  PublishQueueItem,
  PublishStatus,
  LLMQueueItem,
  DownloadQueueItem,
  CorrectionRecord,
  SeedAttestation,
  SeedScore,
} from './types.js';

// ─── Phase 1: Core ──────────────────────────────────────────────

export interface IIdentityStore {
  save(identity: StoredIdentity): Promise<void>;
  load(): Promise<StoredIdentity | null>;
  clear(): Promise<void>;
}

export interface IForestStore {
  getPublic(): Promise<Forest | null>;
  savePublic(forest: Forest): Promise<void>;
  getPrivate(key: Uint8Array): Promise<Forest | null>;
  savePrivate(forest: Forest, key: Uint8Array): Promise<void>;
}

export interface ITreeStore {
  list(): Promise<TreeMeta[]>;
  get(id: TreeId): Promise<Tree | null>;
  create(tree: Tree): Promise<void>;
  update(tree: Tree): Promise<void>;
  delete(id: TreeId): Promise<void>;
}

export interface INodeStore {
  get(treeId: TreeId, nodeId: NodeId): Promise<Node | null>;
  getByTree(treeId: TreeId): Promise<Node[]>;
  create(treeId: TreeId, node: Node): Promise<void>;
  update(treeId: TreeId, node: Node): Promise<void>;
  delete(treeId: TreeId, nodeId: NodeId): Promise<void>;
  move(treeId: TreeId, nodeId: NodeId, newParentId: NodeId, index: number): Promise<void>;
  createWithParentUpdate?(treeId: TreeId, node: Node, parentId: NodeId): Promise<void>;
}

export interface IBlobStore {
  put(data: Uint8Array, mimeType: string): Promise<string>;
  get(hash: string): Promise<{ data: Uint8Array; mimeType: string } | null>;
  has(hash: string): Promise<boolean>;
  delete(hash: string): Promise<void>;
}

export interface SearchResult {
  treeId: TreeId;
  nodeId: NodeId;
  title: string;
  snippet: string;
  score: number;
  contentType?: string;
}

export interface ISearchStore {
  index(treeId: TreeId, node: Node, text?: string): Promise<void>;
  remove(treeId: TreeId, nodeId: NodeId): Promise<void>;
  search(query: string, limit?: number): Promise<SearchResult[]>;
}

// ─── Phase 2: Network ───────────────────────────────────────────

export interface IFollowStore {
  list(): Promise<Follow[]>;
  get(address: Address): Promise<Follow | null>;
  add(follow: Follow): Promise<void>;
  update(follow: Follow): Promise<void>;
  remove(address: Address): Promise<void>;
}

export interface ICacheStore {
  get(ownerAddress: Address, treeId: TreeId): Promise<{ meta: CachedTree; tree: Tree } | null>;
  put(meta: CachedTree, tree: Tree): Promise<void>;
  remove(ownerAddress: Address, treeId: TreeId): Promise<void>;
  listByOwner(ownerAddress?: Address): Promise<CachedTree[]>;
  /** Update lastAccessed timestamp. */
  touch(ownerAddress: Address, treeId: TreeId): Promise<void>;
  /** Evict unpinned entries not accessed since `before`. Returns count evicted. */
  evict(before: Timestamp): Promise<number>;
}

export interface IPublishQueueStore {
  get(treeId: TreeId): Promise<PublishQueueItem | null>;
  markDirty(treeId: TreeId): Promise<void>;
  update(item: PublishQueueItem): Promise<void>;
  listByStatus(status: PublishStatus): Promise<PublishQueueItem[]>;
}

// ─── Phase 3: Intelligence ──────────────────────────────────────

export interface ILLMQueueStore {
  enqueue(item: LLMQueueItem): Promise<void>;
  /** Get next queued item (FIFO by created). */
  dequeue(): Promise<LLMQueueItem | null>;
  update(item: LLMQueueItem): Promise<void>;
  remove(id: string): Promise<void>;
}

export interface ICorrectionStore {
  add(correction: CorrectionRecord): Promise<void>;
  /** Most recent corrections for LLM context. Default limit: 20. */
  recent(limit?: number): Promise<CorrectionRecord[]>;
}

// ─── Phase 4: Downloads ─────────────────────────────────────────

export interface IDownloadQueueStore {
  enqueue(item: DownloadQueueItem): Promise<void>;
  dequeue(): Promise<DownloadQueueItem | null>;
  update(item: DownloadQueueItem): Promise<void>;
  remove(id: string): Promise<void>;
}

// ─── Phase 2: Seq Numbers ───────────────────────────────────────

export interface ISeqStore {
  /** Get current sequence number for a key (returns 0 if not found). */
  get(key: string): Promise<number>;
  /** Atomically increment and return the new sequence number. */
  increment(key: string): Promise<number>;
}

// ─── Phase 6: Proof-of-Seed ─────────────────────────────────────

export interface ISeedStore {
  addAttestation(attestation: SeedAttestation): Promise<void>;
  getAttestation(id: string): Promise<SeedAttestation | null>;
  getScore(address: Address): Promise<SeedScore | null>;
  saveScore(score: SeedScore): Promise<void>;
}

// ─── Combined Store ─────────────────────────────────────────────

/** Single entry point for all storage. Swap this to swap the entire backend. */
export interface IStore {
  // Phase 1: Core
  identity: IIdentityStore;
  forest: IForestStore;
  trees: ITreeStore;
  nodes: INodeStore;
  blobs: IBlobStore;
  search: ISearchStore;

  // Phase 2: Network
  follows: IFollowStore;
  cache: ICacheStore;
  publishQueue: IPublishQueueStore;
  seq: ISeqStore;

  // Phase 3: Intelligence
  llmQueue: ILLMQueueStore;
  corrections: ICorrectionStore;

  // Phase 4: Downloads
  downloadQueue: IDownloadQueueStore;

  // Phase 6: Proof-of-Seed
  seed: ISeedStore;

  close(): Promise<void>;
}

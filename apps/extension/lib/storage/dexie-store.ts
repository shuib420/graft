import type {
  IStore,
  IIdentityStore,
  IForestStore,
  ITreeStore,
  INodeStore,
  IBlobStore,
  ISearchStore,
  IFollowStore,
  ICacheStore,
  IPublishQueueStore,
  ILLMQueueStore,
  ICorrectionStore,
  IDownloadQueueStore,
  ISeqStore,
  ISeedStore,
  SearchResult,
  Forest,
  Tree,
  TreeMeta,
  TreeId,
  NodeId,
  Node,
  Address,
  Timestamp,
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
} from '@kt/core';
import { secretboxEncrypt, secretboxDecrypt, encode, decode } from '@kt/core';
import { GraftDB } from './schema';

// ─── Helpers: Base64 ↔ Uint8Array ───────────────────────────────

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// ─── Phase 1: Core ──────────────────────────────────────────────

class DexieIdentityStore implements IIdentityStore {
  constructor(private db: GraftDB) {}

  async save(identity: StoredIdentity): Promise<void> {
    await this.db.identity.put({ id: 'current', ...identity });
  }

  async load(): Promise<StoredIdentity | null> {
    const row = await this.db.identity.get('current');
    if (!row) return null;
    return {
      publicKey: row.publicKey,
      encryptedSecret: row.encryptedSecret,
      nonce: row.nonce,
      salt: row.salt,
    };
  }

  async clear(): Promise<void> {
    await this.db.identity.delete('current');
  }
}

class DexieForestStore implements IForestStore {
  constructor(private db: GraftDB) {}

  async getPublic(): Promise<Forest | null> {
    const row = await this.db.forest.get('public');
    if (!row) return null;
    return JSON.parse(row.data);
  }

  async savePublic(forest: Forest): Promise<void> {
    await this.db.forest.put({ id: 'public', data: JSON.stringify(forest) });
  }

  async getPrivate(key: Uint8Array): Promise<Forest | null> {
    const row = await this.db.forest.get('private');
    if (!row) return null;
    const envelope = JSON.parse(row.data) as { ciphertext: string; nonce: string };
    const ciphertext = base64ToBytes(envelope.ciphertext);
    const nonce = base64ToBytes(envelope.nonce);
    const decrypted = secretboxDecrypt(ciphertext, nonce, key);
    if (!decrypted) return null;
    return JSON.parse(decode(decrypted));
  }

  async savePrivate(forest: Forest, key: Uint8Array): Promise<void> {
    const plaintext = encode(JSON.stringify(forest));
    const { encrypted, nonce } = secretboxEncrypt(plaintext, key);
    const envelope = {
      ciphertext: bytesToBase64(encrypted),
      nonce: bytesToBase64(nonce),
    };
    await this.db.forest.put({ id: 'private', data: JSON.stringify(envelope) });
  }
}

class DexieTreeStore implements ITreeStore {
  constructor(private db: GraftDB) {}

  async list(): Promise<TreeMeta[]> {
    const rows = await this.db.trees.orderBy('updated').reverse().toArray();
    return rows.map((r) => {
      const tree: Tree = JSON.parse(r.data);
      return tree.meta;
    });
  }

  async get(id: TreeId): Promise<Tree | null> {
    const row = await this.db.trees.get(id);
    if (!row) return null;
    return JSON.parse(row.data);
  }

  async create(tree: Tree): Promise<void> {
    await this.db.trees.add({
      id: tree.id,
      data: JSON.stringify(tree),
      name: tree.meta.name,
      visibility: tree.meta.visibility,
      updated: tree.meta.updated,
    });
  }

  async update(tree: Tree): Promise<void> {
    await this.db.trees.put({
      id: tree.id,
      data: JSON.stringify(tree),
      name: tree.meta.name,
      visibility: tree.meta.visibility,
      updated: tree.meta.updated,
    });
  }

  async delete(id: TreeId): Promise<void> {
    await this.db.transaction('rw', [this.db.trees, this.db.nodes, this.db.search], async () => {
      await this.db.trees.delete(id);
      await this.db.nodes.where('treeId').equals(id).delete();
      await this.db.search.where('treeId').equals(id).delete();
    });
  }
}

class DexieNodeStore implements INodeStore {
  constructor(private db: GraftDB) {}

  private key(treeId: TreeId, nodeId: NodeId): string {
    return `${treeId}/${nodeId}`;
  }

  async get(treeId: TreeId, nodeId: NodeId): Promise<Node | null> {
    const row = await this.db.nodes.get(this.key(treeId, nodeId));
    if (!row) return null;
    return JSON.parse(row.data);
  }

  async getByTree(treeId: TreeId): Promise<Node[]> {
    const rows = await this.db.nodes.where('treeId').equals(treeId).toArray();
    return rows.map((r) => JSON.parse(r.data));
  }

  async create(treeId: TreeId, node: Node): Promise<void> {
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
  }

  async createWithParentUpdate(treeId: TreeId, node: Node, parentId: NodeId): Promise<void> {
    await this.db.transaction('rw', this.db.nodes, async () => {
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

  async update(treeId: TreeId, node: Node): Promise<void> {
    await this.db.nodes.put({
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
  }

  async delete(treeId: TreeId, nodeId: NodeId): Promise<void> {
    await this.db.nodes.delete(this.key(treeId, nodeId));
  }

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
            // Adjust index: if we removed from before the target, shift down by 1
            const adjustedIndex = oldIndex < index ? index - 1 : index;
            oldParent.children.splice(adjustedIndex, 0, nodeId);
            await this.update(treeId, oldParent);
            node.updated = Date.now();
            await this.update(treeId, node);
            return;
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
}

class DexieBlobStore implements IBlobStore {
  constructor(private db: GraftDB) {}

  async put(data: Uint8Array, mimeType: string): Promise<string> {
    const hash = await sha256hex(data);
    await this.db.transaction('rw', this.db.blobs, async () => {
      const existing = await this.db.blobs.get(hash);
      if (existing) {
        await this.db.blobs.update(hash, { refCount: existing.refCount + 1 });
      } else {
        await this.db.blobs.add({ hash, data, mimeType, size: data.byteLength, refCount: 1 });
      }
    });
    return hash;
  }

  async get(hash: string): Promise<{ data: Uint8Array; mimeType: string } | null> {
    const row = await this.db.blobs.get(hash);
    if (!row) return null;
    return { data: row.data, mimeType: row.mimeType };
  }

  async has(hash: string): Promise<boolean> {
    return (await this.db.blobs.get(hash)) !== null;
  }

  async delete(hash: string): Promise<void> {
    await this.db.transaction('rw', this.db.blobs, async () => {
      const row = await this.db.blobs.get(hash);
      if (!row) return;
      if (row.refCount > 1) {
        await this.db.blobs.update(hash, { refCount: row.refCount - 1 });
      } else {
        await this.db.blobs.delete(hash);
      }
    });
  }
}

class DexieSearchStore implements ISearchStore {
  constructor(private db: GraftDB) {}

  private key(treeId: TreeId, nodeId: NodeId): string {
    return `${treeId}/${nodeId}`;
  }

  async index(treeId: TreeId, node: Node, text?: string): Promise<void> {
    await this.db.search.put({
      id: this.key(treeId, node.id),
      treeId,
      nodeId: node.id,
      title: node.title.toLowerCase(),
      text: (text ?? '').toLowerCase(),
      contentType: node.snip?.contentType,
    });
  }

  async remove(treeId: TreeId, nodeId: NodeId): Promise<void> {
    await this.db.search.delete(this.key(treeId, nodeId));
  }

  async search(query: string, limit = 20): Promise<SearchResult[]> {
    const q = query.toLowerCase();
    const results: SearchResult[] = [];

    await this.db.search.each((row) => {
      if (results.length >= limit) return;
      const titleMatch = row.title.includes(q);
      const textMatch = row.text.includes(q);
      if (titleMatch || textMatch) {
        const snippet = textMatch
          ? extractSnippet(row.text, q)
          : row.title;
        results.push({
          treeId: row.treeId,
          nodeId: row.nodeId,
          title: row.title,
          snippet,
          score: titleMatch ? 2 : 1,
          contentType: row.contentType,
        });
      }
    });

    return results.sort((a, b) => b.score - a.score);
  }
}

// ─── Phase 2: Network ───────────────────────────────────────────

class DexieFollowStore implements IFollowStore {
  constructor(private db: GraftDB) {}

  async list(): Promise<Follow[]> {
    const rows = await this.db.follows.toArray();
    return rows.map((r) => JSON.parse(r.data));
  }

  async get(address: Address): Promise<Follow | null> {
    const row = await this.db.follows.get(address);
    if (!row) return null;
    return JSON.parse(row.data);
  }

  async add(follow: Follow): Promise<void> {
    await this.db.follows.add({
      address: follow.address,
      lastChecked: follow.lastChecked,
      data: JSON.stringify(follow),
    });
  }

  async update(follow: Follow): Promise<void> {
    await this.db.follows.put({
      address: follow.address,
      lastChecked: follow.lastChecked,
      data: JSON.stringify(follow),
    });
  }

  async remove(address: Address): Promise<void> {
    await this.db.follows.delete(address);
  }
}

class DexieCacheStore implements ICacheStore {
  constructor(private db: GraftDB) {}

  private key(ownerAddress: Address, treeId: TreeId): string {
    return `${ownerAddress}/${treeId}`;
  }

  async get(
    ownerAddress: Address,
    treeId: TreeId,
  ): Promise<{ meta: CachedTree; tree: Tree } | null> {
    const row = await this.db.cachedTrees.get(this.key(ownerAddress, treeId));
    if (!row) return null;
    return JSON.parse(row.data);
  }

  async put(meta: CachedTree, tree: Tree): Promise<void> {
    await this.db.cachedTrees.put({
      id: this.key(meta.ownerAddress, meta.treeId),
      ownerAddress: meta.ownerAddress,
      treeId: meta.treeId,
      lastAccessed: meta.lastAccessed,
      totalSize: meta.totalSize,
      pinned: meta.pinned ? 1 : 0,
      data: JSON.stringify({ meta, tree }),
    });
  }

  async remove(ownerAddress: Address, treeId: TreeId): Promise<void> {
    await this.db.cachedTrees.delete(this.key(ownerAddress, treeId));
  }

  async listByOwner(ownerAddress?: Address): Promise<CachedTree[]> {
    let rows;
    if (ownerAddress) {
      rows = await this.db.cachedTrees.where('ownerAddress').equals(ownerAddress).toArray();
    } else {
      rows = await this.db.cachedTrees.toArray();
    }
    return rows.map((r) => {
      const { meta, tree } = JSON.parse(r.data) as { meta: CachedTree; tree: Tree };
      if (!meta.treeName && tree?.meta?.name) {
        meta.treeName = tree.meta.name;
      }
      return meta;
    });
  }

  async touch(ownerAddress: Address, treeId: TreeId): Promise<void> {
    const key = this.key(ownerAddress, treeId);
    await this.db.cachedTrees.update(key, { lastAccessed: Date.now() });
  }

  async evict(before: Timestamp): Promise<number> {
    const stale = await this.db.cachedTrees
      .where('lastAccessed')
      .below(before)
      .and((row) => row.pinned === 0)
      .toArray();
    const keys = stale.map((r) => r.id);
    await this.db.cachedTrees.bulkDelete(keys);
    return keys.length;
  }
}

class DexiePublishQueueStore implements IPublishQueueStore {
  constructor(private db: GraftDB) {}

  async get(treeId: TreeId): Promise<PublishQueueItem | null> {
    const row = await this.db.publishQueue.get(treeId);
    if (!row) return null;
    return {
      treeId: row.treeId,
      status: row.status as PublishStatus,
      debounceUntil: row.debounceUntil ?? undefined,
      lastPublished: row.lastPublished ?? undefined,
    };
  }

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

  async update(item: PublishQueueItem): Promise<void> {
    await this.db.publishQueue.put({
      treeId: item.treeId,
      status: item.status,
      debounceUntil: item.debounceUntil ?? 0,
      lastPublished: item.lastPublished ?? 0,
    });
  }

  async listByStatus(status: PublishStatus): Promise<PublishQueueItem[]> {
    const rows = await this.db.publishQueue.where('status').equals(status).toArray();
    return rows.map((r) => ({
      treeId: r.treeId,
      status: r.status as PublishStatus,
      debounceUntil: r.debounceUntil ?? undefined,
      lastPublished: r.lastPublished ?? undefined,
    }));
  }
}

// ─── Phase 3: Intelligence ──────────────────────────────────────

class DexieLLMQueueStore implements ILLMQueueStore {
  constructor(private db: GraftDB) {}

  async enqueue(item: LLMQueueItem): Promise<void> {
    await this.db.llmQueue.add({
      id: item.id,
      status: item.status,
      created: item.created,
      data: JSON.stringify(item),
    });
  }

  async dequeue(): Promise<LLMQueueItem | null> {
    const row = await this.db.llmQueue
      .where('status')
      .equals('queued')
      .sortBy('created');
    if (row.length === 0) return null;
    return JSON.parse(row[0].data);
  }

  async update(item: LLMQueueItem): Promise<void> {
    await this.db.llmQueue.put({
      id: item.id,
      status: item.status,
      created: item.created,
      data: JSON.stringify(item),
    });
  }

  async remove(id: string): Promise<void> {
    await this.db.llmQueue.delete(id);
  }
}

class DexieCorrectionStore implements ICorrectionStore {
  constructor(private db: GraftDB) {}

  async add(correction: CorrectionRecord): Promise<void> {
    await this.db.corrections.add({
      id: correction.id,
      created: correction.created,
      data: JSON.stringify(correction),
    });
  }

  async recent(limit = 20): Promise<CorrectionRecord[]> {
    const rows = await this.db.corrections
      .orderBy('created')
      .reverse()
      .limit(limit)
      .toArray();
    return rows.map((r) => JSON.parse(r.data));
  }
}

// ─── Phase 4: Downloads ─────────────────────────────────────────

class DexieDownloadQueueStore implements IDownloadQueueStore {
  constructor(private db: GraftDB) {}

  async enqueue(item: DownloadQueueItem): Promise<void> {
    await this.db.downloadQueue.add({
      id: item.id,
      status: item.status,
      created: item.created,
      data: JSON.stringify(item),
    });
  }

  async dequeue(): Promise<DownloadQueueItem | null> {
    const row = await this.db.downloadQueue
      .where('status')
      .equals('queued')
      .sortBy('created');
    if (row.length === 0) return null;
    return JSON.parse(row[0].data);
  }

  async update(item: DownloadQueueItem): Promise<void> {
    await this.db.downloadQueue.put({
      id: item.id,
      status: item.status,
      created: item.created,
      data: JSON.stringify(item),
    });
  }

  async remove(id: string): Promise<void> {
    await this.db.downloadQueue.delete(id);
  }
}

// ─── Phase 6: Proof-of-Seed ─────────────────────────────────────

class DexieSeedStore implements ISeedStore {
  constructor(private db: GraftDB) {}

  async addAttestation(attestation: SeedAttestation): Promise<void> {
    await this.db.seedAttestations.add({
      id: attestation.id,
      address: attestation.address,
      infohash: attestation.infohash,
      verified: attestation.verified ? 1 : 0,
      data: JSON.stringify(attestation),
    });
  }

  async getAttestation(id: string): Promise<SeedAttestation | null> {
    const row = await this.db.seedAttestations.get(id);
    if (!row) return null;
    return JSON.parse(row.data);
  }

  async getScore(address: Address): Promise<SeedScore | null> {
    const row = await this.db.seedScores.get(address);
    if (!row) return null;
    return JSON.parse(row.data);
  }

  async saveScore(score: SeedScore): Promise<void> {
    await this.db.seedScores.put({
      address: score.address,
      data: JSON.stringify(score),
    });
  }
}

// ─── Phase 2: Seq Numbers ───────────────────────────────────────

class DexieSeqStore implements ISeqStore {
  constructor(private db: GraftDB) {}

  async get(key: string): Promise<number> {
    const row = await this.db.seqNumbers.get(key);
    return row?.seq ?? 0;
  }

  async increment(key: string): Promise<number> {
    return this.db.transaction('rw', this.db.seqNumbers, async () => {
      const existing = await this.db.seqNumbers.get(key);
      const newSeq = (existing?.seq ?? 0) + 1;
      await this.db.seqNumbers.put({ key, seq: newSeq });
      return newSeq;
    });
  }
}

// ─── Combined Store ─────────────────────────────────────────────

export class DexieStore implements IStore {
  private db: GraftDB;

  identity: IIdentityStore;
  forest: IForestStore;
  trees: ITreeStore;
  nodes: INodeStore;
  blobs: IBlobStore;
  search: ISearchStore;
  follows: IFollowStore;
  cache: ICacheStore;
  publishQueue: IPublishQueueStore;
  seq: ISeqStore;
  llmQueue: ILLMQueueStore;
  corrections: ICorrectionStore;
  downloadQueue: IDownloadQueueStore;
  seed: ISeedStore;

  constructor() {
    this.db = new GraftDB();
    this.identity = new DexieIdentityStore(this.db);
    this.forest = new DexieForestStore(this.db);
    this.trees = new DexieTreeStore(this.db);
    this.nodes = new DexieNodeStore(this.db);
    this.blobs = new DexieBlobStore(this.db);
    this.search = new DexieSearchStore(this.db);
    this.follows = new DexieFollowStore(this.db);
    this.cache = new DexieCacheStore(this.db);
    this.publishQueue = new DexiePublishQueueStore(this.db);
    this.seq = new DexieSeqStore(this.db);
    this.llmQueue = new DexieLLMQueueStore(this.db);
    this.corrections = new DexieCorrectionStore(this.db);
    this.downloadQueue = new DexieDownloadQueueStore(this.db);
    this.seed = new DexieSeedStore(this.db);
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

// ─── Helpers ────────────────────────────────────────────────────

async function sha256hex(data: Uint8Array): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function extractSnippet(text: string, query: string, radius = 60): string {
  const idx = text.indexOf(query);
  if (idx === -1) return text.slice(0, radius * 2);
  const start = Math.max(0, idx - radius);
  const end = Math.min(text.length, idx + query.length + radius);
  let snippet = text.slice(start, end);
  if (start > 0) snippet = '...' + snippet;
  if (end < text.length) snippet = snippet + '...';
  return snippet;
}

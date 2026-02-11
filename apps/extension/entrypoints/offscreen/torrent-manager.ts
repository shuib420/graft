// TorrentManager — WebTorrent lifecycle + DHT publishing orchestration.
// Seeds local trees as torrents and resolves remote trees from the DHT.

import WebTorrent from 'webtorrent';
import type { IResolver, Identity, Tree, Forest } from '@kt/core';
import {
  signDHTValue,
  verifyDHTValue,
  computeTarget,
  encode,
  bytesToHex,
  hexToBytes,
} from '@kt/core';
import { TreePackager } from './tree-packager';

const TRACKERS = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.webtorrent.dev',
];

export interface SeedingInfo {
  treeId: string;
  infoHash: string;
  uploaded: number;
  numPeers: number;
}

export interface ResolveResult {
  tree: Tree;
  infoHash: string;
  seq: number;
}

type BlobGetter = (hash: string) => Promise<{ data: Uint8Array; mimeType: string } | null>;
type BlobSaver = (data: Uint8Array, mimeType: string) => Promise<string>;
type SeqGetter = (key: string) => Promise<number>;
type SeqIncrementer = (key: string) => Promise<number>;

export class TorrentManager {
  private client: InstanceType<typeof WebTorrent>;
  private resolver: IResolver;
  private packager = new TreePackager();
  // Our own published torrents: treeId (or '__forest__') → torrent
  private activeTorrents = new Map<string, any>();
  // Downloaded torrents we keep seeding: "ownerHex:treeId" (or "ownerHex:__forest__") → torrent
  private downloadedTorrents = new Map<string, any>();

  constructor(resolver: IResolver) {
    this.resolver = resolver;
    this.client = new WebTorrent({
      dht: false,
      lsd: false,
      utp: false,
    } as any);

    this.client.on('error', (err: Error) => {
      console.error('[torrent-manager] WebTorrent error:', err.message);
    });
  }

  /**
   * Package, seed, and publish a tree to the DHT.
   */
  async publishTree(
    tree: Tree,
    identity: Identity,
    blobGetter: BlobGetter,
    _getSeq: SeqGetter,
    incrementSeq: SeqIncrementer,
  ): Promise<{ infoHash: string; seq: number }> {
    // 1. Package tree into files
    const { files, pieceLength } = await this.packager.packageTree(tree, blobGetter);

    // 2. Destroy old torrent for this tree if exists
    const oldTorrent = this.activeTorrents.get(tree.id);
    if (oldTorrent) {
      oldTorrent.destroy();
      this.activeTorrents.delete(tree.id);
    }

    // 3. Seed files as torrent
    console.log(`[torrent-manager] publishTree: seeding ${files.length} files (pieceLength=${pieceLength})...`);
    const torrent = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Torrent seed timed out')), 30_000);
      this.client.seed(files as any, {
        announce: TRACKERS,
        pieceLength,
      } as any, (t: any) => {
        clearTimeout(timer);
        console.log(`[torrent-manager] publishTree: torrent created, infoHash=${t.infoHash}`);
        resolve(t);
      });
    });

    this.activeTorrents.set(tree.id, torrent);

    // 4. Sign and publish to DHT
    const seq = await incrementSeq(tree.id);
    // NOTE: BEP 46 specifies v = bencode({"ih": <20-byte infohash>}).
    // We store raw infohash bytes for simplicity since our relay is private.
    // For public BEP 46 interop, wrap in: benEncode({ ih: infoHashBytes })
    const infoHashBytes = hexToBytes(torrent.infoHash);
    const salt = encode(tree.id);

    const sig = signDHTValue(
      identity.signingSecretKey,
      seq,
      infoHashBytes,
      salt,
    );

    await this.resolver.put({
      k: identity.signingPublicKey,
      v: infoHashBytes,
      seq,
      sig,
      salt,
    });

    console.log(`[torrent-manager] Published tree ${tree.id} seq=${seq} infoHash=${torrent.infoHash}`);
    return { infoHash: torrent.infoHash, seq };
  }

  /**
   * Package, seed, and publish the forest manifest to the DHT.
   */
  async publishForest(
    forest: Forest,
    identity: Identity,
    _getSeq: SeqGetter,
    incrementSeq: SeqIncrementer,
  ): Promise<{ infoHash: string; seq: number }> {
    const { files, pieceLength } = this.packager.packageForest(forest);

    // Destroy old forest torrent
    const oldTorrent = this.activeTorrents.get('__forest__');
    if (oldTorrent) {
      oldTorrent.destroy();
      this.activeTorrents.delete('__forest__');
    }

    const torrent = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Forest torrent seed timed out')), 30_000);
      this.client.seed(files as any, {
        announce: TRACKERS,
        pieceLength,
      } as any, (t: any) => {
        clearTimeout(timer);
        resolve(t);
      });
    });

    this.activeTorrents.set('__forest__', torrent);

    const seq = await incrementSeq('__forest__');
    const infoHashBytes = hexToBytes(torrent.infoHash);

    const sig = signDHTValue(
      identity.signingSecretKey,
      seq,
      infoHashBytes,
      // No salt for forest (root entry)
    );

    await this.resolver.put({
      k: identity.signingPublicKey,
      v: infoHashBytes,
      seq,
      sig,
    });

    console.log(`[torrent-manager] Published forest seq=${seq} infoHash=${torrent.infoHash}`);
    return { infoHash: torrent.infoHash, seq };
  }

  /**
   * Resolve a tree from the DHT by owner's public key and treeId.
   * If knownInfoHash is provided (from forest metadata), skip DHT lookup
   * and download the torrent directly — much more reliable.
   */
  async resolveTree(
    ownerPubKeyHex: string,
    treeId: string,
    knownInfoHash?: string,
    blobSaver?: BlobSaver,
  ): Promise<ResolveResult | null> {
    console.log(`[torrent-manager] resolveTree: owner=${ownerPubKeyHex.slice(0, 16)}... treeId=${treeId} knownInfoHash=${knownInfoHash ?? 'none'}`);

    let infoHash: string;
    let seq = 0;

    if (knownInfoHash) {
      // Fast path: infohash from forest metadata, skip DHT lookup
      infoHash = knownInfoHash;
      console.log(`[torrent-manager] resolveTree: using known infohash=${infoHash}`);
    } else {
      // Slow path: DHT lookup
      const ownerPubKey = hexToBytes(ownerPubKeyHex);
      const salt = encode(treeId);
      const target = computeTarget(ownerPubKey, salt);
      console.log(`[torrent-manager] resolveTree: computed target=${target}`);

      const entry = await this.resolver.get(target);
      if (!entry) {
        console.log('[torrent-manager] resolveTree: DHT get returned null (not found)');
        return null;
      }
      console.log(`[torrent-manager] resolveTree: DHT entry found, seq=${entry.seq}, v=${bytesToHex(entry.v)}`);

      // Verify signature
      if (!verifyDHTValue(entry.k, entry.sig, entry.seq, entry.v, entry.salt)) {
        console.warn('[torrent-manager] resolveTree: Invalid DHT signature for tree', treeId);
        return null;
      }
      console.log('[torrent-manager] resolveTree: signature verified');

      infoHash = bytesToHex(entry.v);
      seq = entry.seq;
    }

    console.log(`[torrent-manager] resolveTree: downloading torrent infoHash=${infoHash}`);

    const isOwnTorrent = Array.from(this.activeTorrents.values()).some(
      (t: any) => t.infoHash === infoHash,
    );

    // Download torrent (WebTorrent deduplicates internally if already active)
    const torrent = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Torrent download timed out')), 60_000);
      this.client.add(infoHash, { announce: TRACKERS } as any, (t: any) => {
        clearTimeout(timer);
        console.log(`[torrent-manager] resolveTree: torrent ready, ${t.files.length} files, ${t.numPeers} peers`);
        resolve(t);
      });
    });

    // Find and parse tree.json
    const treeFile = torrent.files.find(
      (f: any) => f.name === 'tree.json' || f.path.endsWith('/tree.json'),
    );
    if (!treeFile) {
      console.warn('[torrent-manager] resolveTree: tree.json not found in torrent files:', torrent.files.map((f: any) => f.path));
      if (!isOwnTorrent) {
        torrent.destroy();
      }
      return null;
    }

    const treeData = await new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const stream = treeFile.createReadStream();
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
      stream.on('error', reject);
    });

    const tree: Tree = JSON.parse(treeData);
    console.log(`[torrent-manager] resolveTree: parsed tree "${tree.meta?.name ?? treeId}" with ${Object.keys(tree.nodes).length} nodes`);

    // Extract and save blob files (images, HTML, etc.) from the torrent
    if (blobSaver) {
      const blobFiles = torrent.files.filter(
        (f: any) => f !== treeFile,
      );
      if (blobFiles.length > 0) {
        // Build MIME type lookup from tree's snip file entries
        // Path pattern: <treeId>/snippets/<nodeId>/<role><ext>
        const mimeByPrefix = new Map<string, string>();
        for (const [nodeId, node] of Object.entries(tree.nodes)) {
          if (node.type !== 'snip' || !node.snip) continue;
          for (const sf of node.snip.files) {
            mimeByPrefix.set(`snippets/${nodeId}/${sf.role}`, sf.mimeType);
          }
        }

        console.log(`[torrent-manager] resolveTree: extracting ${blobFiles.length} blob files...`);
        for (const file of blobFiles) {
          try {
            const data = await new Promise<Buffer>((resolve, reject) => {
              const chunks: Buffer[] = [];
              const stream = file.createReadStream();
              stream.on('data', (chunk: Buffer) => chunks.push(chunk));
              stream.on('end', () => resolve(Buffer.concat(chunks)));
              stream.on('error', reject);
            });
            // Match torrent file path to snip entry for MIME type
            const treePrefix = tree.id + '/';
            const relativePath = file.path.startsWith(treePrefix)
              ? file.path.slice(treePrefix.length)
              : file.path;
            const lastDot = relativePath.lastIndexOf('.');
            const prefix = lastDot >= 0 ? relativePath.slice(0, lastDot) : relativePath;
            const mimeType = mimeByPrefix.get(prefix) || 'application/octet-stream';

            const hash = await blobSaver(new Uint8Array(data), mimeType);
            console.log(`[torrent-manager] resolveTree: saved blob ${file.path} (${data.byteLength} bytes, hash=${hash.slice(0, 12)}...)`);
          } catch (err) {
            console.warn(`[torrent-manager] resolveTree: failed to extract blob ${file.path}:`, err);
          }
        }
      }
    }

    // Keep torrent alive for re-seeding to other peers (the whole point of BitTorrent).
    // If we already had an older version of this torrent, destroy it first.
    if (!isOwnTorrent) {
      const downloadKey = `${ownerPubKeyHex}:${treeId}`;
      const oldDownload = this.downloadedTorrents.get(downloadKey);
      if (oldDownload && oldDownload.infoHash !== infoHash) {
        oldDownload.destroy();
      }
      this.downloadedTorrents.set(downloadKey, torrent);
      console.log(`[torrent-manager] resolveTree: keeping torrent alive for re-seeding (key=${downloadKey})`);
    }

    return { tree, infoHash, seq };
  }

  /**
   * Resolve a forest manifest from the DHT by owner's public key.
   */
  async resolveForest(ownerPubKeyHex: string): Promise<{ forest: Forest; seq: number } | null> {
    console.log(`[torrent-manager] resolveForest: owner=${ownerPubKeyHex.slice(0, 16)}...`);
    const ownerPubKey = hexToBytes(ownerPubKeyHex);
    const target = computeTarget(ownerPubKey);
    console.log(`[torrent-manager] resolveForest: computed target=${target}`);

    const entry = await this.resolver.get(target);
    if (!entry) {
      console.log('[torrent-manager] resolveForest: DHT get returned null (not found)');
      return null;
    }
    console.log(`[torrent-manager] resolveForest: DHT entry found, seq=${entry.seq}, v=${bytesToHex(entry.v)}`);

    if (!verifyDHTValue(entry.k, entry.sig, entry.seq, entry.v)) {
      console.warn('[torrent-manager] resolveForest: Invalid DHT signature');
      return null;
    }
    console.log('[torrent-manager] resolveForest: signature verified');

    const infoHash = bytesToHex(entry.v);
    console.log(`[torrent-manager] resolveForest: downloading torrent infoHash=${infoHash}`);

    const isOwnTorrent = this.activeTorrents.has('__forest__') &&
      (this.activeTorrents.get('__forest__') as any).infoHash === infoHash;

    const torrent = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Forest torrent download timed out')), 60_000);
      this.client.add(infoHash, { announce: TRACKERS } as any, (t: any) => {
        clearTimeout(timer);
        console.log(`[torrent-manager] resolveForest: torrent ready, ${t.files.length} files, ${t.numPeers} peers`);
        resolve(t);
      });
    });

    const forestFile = torrent.files.find(
      (f: any) => f.name === 'forest.json' || f.path.endsWith('forest.json'),
    );
    if (!forestFile) {
      console.warn('[torrent-manager] resolveForest: forest.json not found in torrent files:', torrent.files.map((f: any) => f.path));
      if (!isOwnTorrent) {
        torrent.destroy();
      }
      return null;
    }

    const forestData = await new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const stream = forestFile.createReadStream();
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
      stream.on('error', reject);
    });

    const forest: Forest = JSON.parse(forestData);
    console.log(`[torrent-manager] resolveForest: parsed forest with ${forest.trees.length} trees`);

    // Keep forest torrent alive for re-seeding
    if (!isOwnTorrent) {
      const downloadKey = `${ownerPubKeyHex}:__forest__`;
      const oldDownload = this.downloadedTorrents.get(downloadKey);
      if (oldDownload && oldDownload.infoHash !== infoHash) {
        oldDownload.destroy();
      }
      this.downloadedTorrents.set(downloadKey, torrent);
      console.log(`[torrent-manager] resolveForest: keeping torrent alive for re-seeding`);
    }

    return { forest, seq: entry.seq };
  }

  /**
   * Re-publish all active entries to keep them alive in the DHT.
   * Uses same seq number (just re-signs and re-puts).
   */
  async republishAll(
    identity: Identity,
    getSeq: SeqGetter,
  ): Promise<void> {
    for (const [key, torrent] of this.activeTorrents) {
      try {
        const seq = await getSeq(key);
        if (seq === 0) continue; // Never published

        const infoHashBytes = hexToBytes(torrent.infoHash);
        const salt = key === '__forest__' ? undefined : encode(key);

        const sig = signDHTValue(
          identity.signingSecretKey,
          seq,
          infoHashBytes,
          salt,
        );

        await this.resolver.put({
          k: identity.signingPublicKey,
          v: infoHashBytes,
          seq,
          sig,
          salt,
        });

        console.log(`[torrent-manager] Republished ${key} seq=${seq}`);
      } catch (err) {
        console.error(`[torrent-manager] Failed to republish ${key}:`, err);
      }
    }
  }

  /**
   * Get seeding status for all torrents (own + downloaded from follows).
   */
  getStatus(): SeedingInfo[] {
    const result: SeedingInfo[] = [];
    for (const [treeId, torrent] of this.activeTorrents) {
      result.push({
        treeId,
        infoHash: torrent.infoHash,
        uploaded: torrent.uploaded ?? 0,
        numPeers: torrent.numPeers ?? 0,
      });
    }
    for (const [key, torrent] of this.downloadedTorrents) {
      result.push({
        treeId: key, // "ownerHex:treeId"
        infoHash: torrent.infoHash,
        uploaded: torrent.uploaded ?? 0,
        numPeers: torrent.numPeers ?? 0,
      });
    }
    return result;
  }

  /**
   * Stop seeding a specific own tree.
   */
  stopSeeding(treeId: string): void {
    const torrent = this.activeTorrents.get(treeId);
    if (torrent) {
      torrent.destroy();
      this.activeTorrents.delete(treeId);
      console.log(`[torrent-manager] Stopped seeding own tree ${treeId}`);
    }
  }

  /**
   * Stop seeding all downloaded torrents for a specific owner (on unfollow).
   */
  stopSeedingForOwner(ownerAddress: string): void {
    const prefix = ownerAddress + ':';
    for (const [key, torrent] of this.downloadedTorrents) {
      if (key.startsWith(prefix)) {
        torrent.destroy();
        this.downloadedTorrents.delete(key);
        console.log(`[torrent-manager] Stopped seeding downloaded ${key}`);
      }
    }
  }

  /**
   * Destroy all torrents and the WebTorrent client.
   */
  destroy(): void {
    for (const [, torrent] of this.activeTorrents) {
      torrent.destroy();
    }
    this.activeTorrents.clear();
    for (const [, torrent] of this.downloadedTorrents) {
      torrent.destroy();
    }
    this.downloadedTorrents.clear();
    this.client.destroy();
    console.log('[torrent-manager] Destroyed');
  }
}

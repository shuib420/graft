// Offscreen document — P2P engine for WebTorrent + DHT relay.
// Shares IndexedDB with background/sidepanel (same origin), so blob reads are direct.

import { WebSocketResolver } from './dht-bridge';
import { TorrentManager } from './torrent-manager';
import type { SeedingInfo } from './torrent-manager';
import { getStore } from '../../lib/storage';
import type { Identity, Tree, Forest } from '@kt/core';
import { hexToBytes } from '@kt/core';

let resolver: WebSocketResolver | null = null;
let torrentManager: TorrentManager | null = null;

// Seq number storage (uses ISeqStore from shared Dexie)
async function getSeq(key: string): Promise<number> {
  const store = getStore();
  return store.seq.get(key);
}

async function incrementSeq(key: string): Promise<number> {
  const store = getStore();
  return store.seq.increment(key);
}

// Blob getter — reads directly from shared IndexedDB
async function blobGetter(hash: string): Promise<{ data: Uint8Array; mimeType: string } | null> {
  const store = getStore();
  return store.blobs.get(hash);
}

// Listen for commands from service worker.
// IMPORTANT: Only handle messages with _target === 'offscreen'.
// Without this filter, runtime.sendMessage broadcasts to ALL extension contexts,
// so messages from the sidepanel (meant for background) would also arrive here
// and the offscreen would race with the background to respond.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message._target !== 'offscreen') {
    // Not for us — let the background handler respond
    return false;
  }
  handleMessage(message)
    .then(sendResponse)
    .catch((err) => {
      console.error('[offscreen] Error handling message:', message.type, err);
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
    });
  return true; // Keep channel open for async response
});

async function handleMessage(message: { type: string; data?: any }): Promise<any> {
  switch (message.type) {
    case 'P2P_CONNECT': {
      const relays = message.data?.relays as string[] | undefined;
      resolver = new WebSocketResolver(relays);
      await resolver.connect();
      torrentManager = new TorrentManager(resolver);
      return { ok: true };
    }

    case 'P2P_PUBLISH_TREE': {
      if (!torrentManager || !resolver?.isConnected()) {
        return { ok: false, error: 'Not connected to relay' };
      }
      const { treeId, identity: identityData } = message.data;
      const identity = deserializeIdentity(identityData);

      // Read tree directly from shared IndexedDB
      const store = getStore();
      const tree = await store.trees.get(treeId);
      if (!tree) {
        return { ok: false, error: `Tree ${treeId} not found` };
      }

      // Also load all nodes into the tree.nodes map for packaging
      const nodes = await store.nodes.getByTree(treeId);
      for (const node of nodes) {
        tree.nodes[node.id] = node;
      }

      const result = await torrentManager.publishTree(
        tree,
        identity,
        blobGetter,
        getSeq,
        incrementSeq,
      );
      return { ok: true, ...result };
    }

    case 'P2P_PUBLISH_FOREST': {
      if (!torrentManager || !resolver?.isConnected()) {
        return { ok: false, error: 'Not connected to relay' };
      }
      const { identity: identityData } = message.data;
      const identity = deserializeIdentity(identityData);

      // Read forest directly from shared IndexedDB
      const store = getStore();
      const forest = await store.forest.get();
      if (!forest) {
        return { ok: false, error: 'No forest found' };
      }

      const result = await torrentManager.publishForest(
        forest,
        identity,
        getSeq,
        incrementSeq,
      );
      return { ok: true, ...result };
    }

    case 'P2P_RESOLVE_TREE': {
      if (!torrentManager || !resolver?.isConnected()) {
        return { ok: false, error: 'Not connected to relay' };
      }
      const { ownerAddress, treeId } = message.data;
      const result = await torrentManager.resolveTree(ownerAddress, treeId);
      return { ok: true, data: result };
    }

    case 'P2P_RESOLVE_FOREST': {
      if (!torrentManager || !resolver?.isConnected()) {
        return { ok: false, error: 'Not connected to relay' };
      }
      const { ownerAddress } = message.data;
      const result = await torrentManager.resolveForest(ownerAddress);
      return { ok: true, data: result };
    }

    case 'P2P_REPUBLISH_ALL': {
      if (!torrentManager || !resolver?.isConnected()) {
        return { ok: true }; // Silently skip if not connected
      }
      const { identity: identityData } = message.data;
      const identity = deserializeIdentity(identityData);
      await torrentManager.republishAll(identity, getSeq);
      return { ok: true };
    }

    case 'P2P_SEED_STATUS': {
      const status: SeedingInfo[] = torrentManager?.getStatus() ?? [];
      return {
        ok: true,
        connected: resolver?.isConnected() ?? false,
        seeds: status,
      };
    }

    case 'P2P_STOP_SEEDING': {
      const { treeId } = message.data;
      torrentManager?.stopSeeding(treeId);
      return { ok: true };
    }

    case 'P2P_DESTROY': {
      torrentManager?.destroy();
      torrentManager = null;
      await resolver?.disconnect();
      resolver = null;
      return { ok: true };
    }

    case 'P2P_PING': {
      return {
        ok: true,
        connected: resolver?.isConnected() ?? false,
        seeding: torrentManager?.getStatus().length ?? 0,
      };
    }

    default:
      return { ok: false, error: `Unknown message type: ${message.type}` };
  }
}

/**
 * Deserialize identity from message data (hex strings → Uint8Arrays).
 */
function deserializeIdentity(data: {
  signingPublicKey: string;
  signingSecretKey: string;
}): Identity {
  return {
    signingPublicKey: hexToBytes(data.signingPublicKey),
    signingSecretKey: hexToBytes(data.signingSecretKey),
  };
}

// Keep offscreen document alive
setInterval(() => {
  // Heartbeat: no-op to prevent garbage collection of the offscreen document
}, 20_000);

console.log('[offscreen] P2P engine loaded, waiting for commands');

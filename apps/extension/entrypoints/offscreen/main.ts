// Offscreen document — P2P engine for WebTorrent + DHT relay.
// Shares IndexedDB with background/sidepanel (same origin), so blob reads are direct.

import { WebSocketResolver } from './dht-bridge';
import { TorrentManager } from './torrent-manager';
import type { SeedingInfo } from './torrent-manager';
import { getStore } from '../../lib/storage';
import type { Identity } from '@kt/core';
import { hexToBytes } from '@kt/core';
import { installLogInterceptor, getAndDrainLogs, clearLogs } from '../../lib/debug/log-interceptor';

installLogInterceptor('offscreen');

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

// Blob saver — stores downloaded blobs from resolved torrents into shared IndexedDB
async function blobSaver(data: Uint8Array, mimeType: string): Promise<string> {
  const store = getStore();
  return store.blobs.put(data, mimeType);
}

// Listen for commands from service worker.
// IMPORTANT: Only handle messages with _target === 'offscreen'.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message._target !== 'offscreen') {
    return false;
  }
  handleMessage(message)
    .then(sendResponse)
    .catch((err) => {
      console.error('[offscreen] Error handling message:', message.type, err);
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
    });
  return true;
});

async function handleMessage(message: { type: string; data?: any }): Promise<any> {
  switch (message.type) {
    case 'P2P_CONNECT': {
      // Skip reconnect if already connected — prevents destroying active seeds
      if (resolver?.isConnected() && torrentManager) {
        console.log('[offscreen] P2P already connected, skipping reconnect');
        return { ok: true };
      }

      // Destroy old instances to prevent leaks on reconnect
      if (torrentManager) {
        torrentManager.destroy();
        torrentManager = null;
      }
      if (resolver) {
        await resolver.disconnect();
        resolver = null;
      }

      const relays = message.data?.relays as string[] | undefined;
      resolver = new WebSocketResolver(relays);

      // Set up push notification handler — when a followed user publishes,
      // the relay notifies us and we forward to background for immediate resolution
      resolver.onUpdate((notification) => {
        console.log(`[offscreen] Push update for target ${notification.target.slice(0, 16)}... seq=${notification.seq}`);
        // Forward to background so it can trigger checkFollowUpdates
        chrome.runtime.sendMessage({
          type: 'P2P_UPDATE_RECEIVED',
          data: { target: notification.target, seq: notification.seq, v: notification.v },
        }).catch(() => {});
      });

      await resolver.connect();
      torrentManager = new TorrentManager(resolver);
      return { ok: true };
    }

    case 'P2P_SUBSCRIBE': {
      if (!resolver?.isConnected()) {
        return { ok: false, error: 'Not connected to relay' };
      }
      const { targets } = message.data;
      await resolver.subscribe(targets);
      return { ok: true };
    }

    case 'P2P_UNSUBSCRIBE': {
      if (!resolver?.isConnected()) {
        return { ok: true };
      }
      const { targets } = message.data;
      await resolver.unsubscribe(targets);
      return { ok: true };
    }

    case 'P2P_PUBLISH_TREE': {
      if (!torrentManager || !resolver?.isConnected()) {
        return { ok: false, error: 'Not connected to relay' };
      }
      const { treeId, identity: identityData } = message.data;
      const identity = deserializeIdentity(identityData);

      const store = getStore();
      const tree = await store.trees.get(treeId);
      if (!tree) {
        return { ok: false, error: `Tree ${treeId} not found` };
      }

      // Replace nodes entirely (not append) to avoid stale deleted nodes
      tree.nodes = {};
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

      const store = getStore();
      const forest = await store.forest.getPublic();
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
      const { ownerAddress, treeId, infoHash } = message.data;
      const result = await torrentManager.resolveTree(ownerAddress, treeId, infoHash, blobSaver);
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
        return { ok: true };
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

    case 'P2P_STOP_SEEDING_OWNER': {
      const { ownerAddress } = message.data;
      torrentManager?.stopSeedingForOwner(ownerAddress);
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

    case 'DEBUG_COLLECT_OFFSCREEN_LOGS': {
      return { ok: true, logs: getAndDrainLogs(), messages: [] };
    }

    case 'DEBUG_CLEAR_LOGS': {
      clearLogs();
      return { ok: true };
    }

    default:
      return { ok: false, error: `Unknown message type: ${message.type}` };
  }
}

function deserializeIdentity(data: {
  signingPublicKey: string;
  signingSecretKey: string;
}): Identity {
  return {
    signingPublicKey: hexToBytes(data.signingPublicKey),
    signingSecretKey: hexToBytes(data.signingSecretKey),
  };
}

setInterval(() => {}, 20_000);

console.log('[offscreen] P2P engine loaded, waiting for commands');

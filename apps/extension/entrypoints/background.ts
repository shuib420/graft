import {
  createTree,
  listTrees,
  getTree,
  renameTree,
  deleteTree,
  createBranch,
  createSnip,
  renameNode,
  deleteNode,
  moveNode,
  getNode,
  getNodesByTree,
  updateNodeNote,
  setTreeVisibility,
} from '../lib/services/tree-service';
import { captureContent, saveSnip } from '../lib/services/capture-service';
import {
  isSetUp,
  isUnlocked,
  setup,
  unlock,
  getCurrentIdentity,
} from '../lib/services/identity-service';
import {
  createCrossLink,
  deleteCrossLink,
  getCrossLinksForNode,
} from '../lib/services/crosslink-service';
import {
  addFollow,
  removeFollow,
  listFollows,
  checkFollowUpdates,
} from '../lib/services/follow-service';
import { getStore } from '../lib/storage';
import { defineBackground } from 'wxt/utils/define-background';
import type { Message, MessageResponse, MessageType } from '../lib/messages';
import { bytesToHex, computeTarget, hexToBytes } from '@kt/core';
import { installLogInterceptor, getAndDrainLogs, clearLogs } from '../lib/debug/log-interceptor';
import { trackSender, trackIncoming, getAndDrainMessages, clearMessages } from '../lib/debug/message-tracker';
import type { DebugCollectResponse } from '../lib/debug/types';

installLogInterceptor('background');

// --- Offscreen document management ---

let creatingOffscreen = false;
const OFFSCREEN_MAX_RETRIES = 3;
const OFFSCREEN_RETRY_DELAY = 2_000;

async function ensureOffscreen(): Promise<void> {
  const contexts = await chrome.runtime.getContexts?.({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
  });

  if (contexts && contexts.length > 0) return;
  if (creatingOffscreen) return;

  creatingOffscreen = true;
  try {
    for (let attempt = 0; attempt < OFFSCREEN_MAX_RETRIES; attempt++) {
      try {
        await chrome.offscreen.createDocument({
          url: 'offscreen.html',
          reasons: ['WORKERS' as any],
          justification: 'WebTorrent P2P engine requires WebRTC and persistent connections',
        });
        return; // Success
      } catch (err) {
        // Check if it already exists (race condition)
        const check = await chrome.runtime.getContexts?.({
          contextTypes: ['OFFSCREEN_DOCUMENT'],
        });
        if (check && check.length > 0) return;

        if (attempt < OFFSCREEN_MAX_RETRIES - 1) {
          console.warn(`[background] Offscreen creation attempt ${attempt + 1} failed, retrying...`);
          await new Promise((r) => setTimeout(r, OFFSCREEN_RETRY_DELAY));
        } else {
          console.error('[background] Failed to create offscreen after retries:', err);
        }
      }
    }
  } finally {
    creatingOffscreen = false;
  }
}

async function _sendToOffscreen(msg: { type: string; data?: any }): Promise<any> {
  await ensureOffscreen();

  // Retry loop: offscreen document may be created but JS not loaded yet.
  // Two failure modes:
  //   1. "Receiving end does not exist" — no listener registered yet
  //   2. Response is undefined/missing `ok` — another listener (e.g. sidepanel)
  //      consumed the broadcast before offscreen's listener was ready
  const MAX_RETRIES = 4;
  const RETRY_DELAY = 750;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const response = await chrome.runtime.sendMessage({ ...msg, _target: 'offscreen' });
      // Validate response came from offscreen (has `ok` property)
      if (response && typeof response === 'object' && 'ok' in response) {
        return response;
      }
      // Got undefined or invalid response — offscreen JS not loaded yet,
      // another extension context (sidepanel) handled the broadcast instead
      if (attempt < MAX_RETRIES - 1) {
        console.log(`[background] Offscreen not ready (invalid response), retry ${attempt + 1}/${MAX_RETRIES} in ${RETRY_DELAY}ms`);
        await new Promise((r) => setTimeout(r, RETRY_DELAY));
        continue;
      }
      return response;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (errMsg.includes('Receiving end does not exist') && attempt < MAX_RETRIES - 1) {
        console.log(`[background] Offscreen not ready, retry ${attempt + 1}/${MAX_RETRIES} in ${RETRY_DELAY}ms`);
        await new Promise((r) => setTimeout(r, RETRY_DELAY));
        continue;
      }
      throw err;
    }
  }
}

const sendToOffscreen = trackSender(_sendToOffscreen, 'bg \u2192 offscreen');

function serializeIdentity(): { signingPublicKey: string; signingSecretKey: string } | null {
  if (!isUnlocked()) return null;
  const identity = getCurrentIdentity();
  return {
    signingPublicKey: bytesToHex(identity.signingPublicKey),
    signingSecretKey: bytesToHex(identity.signingSecretKey),
  };
}

// --- Broadcast notifications to UI components ---

function _notifyUI(type: string, data?: Record<string, unknown>): void {
  browser.runtime.sendMessage({ type, data }).catch(() => {});
}

function notifyUI(type: string, data?: Record<string, unknown>): void {
  if (!type.startsWith('DEBUG_')) {
    trackIncoming('bg \u2192 sp', type, data);
  }
  _notifyUI(type, data);
}

// --- Subscribe to followed users for push notifications ---

async function subscribeToFollows(): Promise<void> {
  try {
    const follows = await listFollows();
    if (follows.length === 0) return;

    // Compute forest targets for all followed users
    const targets = follows.map((f) => computeTarget(hexToBytes(f.address)));
    await sendToOffscreen({
      type: 'P2P_SUBSCRIBE',
      data: { targets },
    });
    console.log(`[background] Subscribed to ${targets.length} followed user(s) for push updates`);
  } catch (err) {
    console.warn('[background] Failed to subscribe to follows:', err);
  }
}

async function subscribeToUser(address: string): Promise<void> {
  try {
    const target = computeTarget(hexToBytes(address));
    await sendToOffscreen({
      type: 'P2P_SUBSCRIBE',
      data: { targets: [target] },
    });
    console.log(`[background] Subscribed to user ${address.slice(0, 16)}... for push updates`);
  } catch (err) {
    console.warn('[background] Failed to subscribe to user:', err);
  }
}

// --- Immediate P2P publish ---

const publishTimers = new Map<string, ReturnType<typeof setTimeout>>();
const PUBLISH_DEBOUNCE_MS = 3_000; // 3s debounce for content mutations

/**
 * Ensure the offscreen P2P engine is connected to the relay.
 * Called before publish operations to avoid silent failures.
 */
async function ensureP2PConnected(): Promise<boolean> {
  try {
    const ping = await sendToOffscreen({ type: 'P2P_PING' });
    if (ping?.connected) return true;
  } catch {
    // Not connected, try to connect
  }
  try {
    const result = await sendToOffscreen({ type: 'P2P_CONNECT', data: {} });
    return result?.ok ?? false;
  } catch (err) {
    console.warn('[background] Failed to establish P2P connection:', err);
    return false;
  }
}

/**
 * Immediately publish a tree + forest to DHT via offscreen.
 * No queue, no alarm, no 2-minute delay.
 * Auto-connects to relay if not already connected.
 */
async function publishNow(treeId: string): Promise<void> {
  const identityData = serializeIdentity();
  if (!identityData) return;

  try {
    // Ensure we're connected before publishing
    const connected = await ensureP2PConnected();
    if (!connected) {
      console.warn(`[background] Cannot publish ${treeId}: relay not available`);
      return;
    }

    console.log(`[background] Publishing tree ${treeId} NOW`);
    const treeResult = await sendToOffscreen({
      type: 'P2P_PUBLISH_TREE',
      data: { treeId, identity: identityData },
    });
    if (!treeResult?.ok) {
      console.error(`[background] Tree publish failed:`, treeResult?.error);
      return;
    }
    console.log(`[background] Tree ${treeId} published: infoHash=${treeResult.infoHash} seq=${treeResult.seq}`);

    // Store infohash in TreeMeta so forest includes it for followers
    const store = getStore();
    const tree = await store.trees.get(treeId);
    if (tree) {
      tree.meta.infohash = treeResult.infoHash;
      await store.trees.update(tree);
      // Re-sync forest with updated infohash before publishing it
      const { syncForests } = await import('../lib/services/tree-service');
      await syncForests();
    }

    const forestResult = await sendToOffscreen({
      type: 'P2P_PUBLISH_FOREST',
      data: { identity: identityData },
    });
    if (!forestResult?.ok) {
      console.error(`[background] Forest publish failed:`, forestResult?.error);
    } else {
      console.log(`[background] Forest published: infoHash=${forestResult.infoHash} seq=${forestResult.seq}`);
    }
  } catch (err) {
    console.error(`[background] Publish failed for ${treeId}:`, err);
  }
}

/**
 * Publish a tree if it's public. For content mutations, debounces 3s
 * so rapid edits don't spam torrents.
 */
function publishIfPublic(treeId: string, immediate = false): void {
  getStore().trees.get(treeId).then((tree) => {
    if (!tree || tree.meta.visibility !== 'public') return;

    if (immediate) {
      const existing = publishTimers.get(treeId);
      if (existing) {
        clearTimeout(existing);
        publishTimers.delete(treeId);
      }
      publishNow(treeId).catch((err) => {
        console.error(`[background] Immediate publish failed for ${treeId}:`, err);
      });
    } else {
      const existing = publishTimers.get(treeId);
      if (existing) clearTimeout(existing);
      publishTimers.set(treeId, setTimeout(() => {
        publishTimers.delete(treeId);
        publishNow(treeId).catch((err) => {
          console.error(`[background] Debounced publish failed for ${treeId}:`, err);
        });
      }, PUBLISH_DEBOUNCE_MS));
    }
  }).catch((err) => {
    console.error(`[background] publishIfPublic check failed for ${treeId}:`, err);
  });
}

// --- Message handling ---

async function handleMessage(
  message: Message,
): Promise<MessageResponse<MessageType>> {
  const { type, data } = message;

  // Track incoming messages for debug panel
  trackIncoming('sp \u2192 bg', type, data);

  // Handle debug messages before identity check (debug should always work)
  if (type === 'DEBUG_GET_LOGS') {
    const bgLogs = getAndDrainLogs();
    const bgMessages = getAndDrainMessages();
    // Collect from offscreen too
    let osLogs: DebugCollectResponse = { logs: [], messages: [] };
    try {
      const result = await _sendToOffscreen({ type: 'DEBUG_COLLECT_OFFSCREEN_LOGS', data: {} });
      if (result?.ok) {
        osLogs = { logs: result.logs ?? [], messages: result.messages ?? [] };
      }
    } catch {
      // Offscreen may not be running — that's fine
    }
    return {
      ok: true,
      data: {
        logs: [...bgLogs, ...osLogs.logs],
        messages: [...bgMessages, ...osLogs.messages],
      },
    } as any;
  }

  if (type === 'DEBUG_CLEAR_LOGS') {
    clearLogs();
    clearMessages();
    try {
      await _sendToOffscreen({ type: 'DEBUG_CLEAR_LOGS', data: {} });
    } catch {
      // Offscreen may not be running
    }
    return { ok: true } as any;
  }

  if (type === 'DEBUG_COLLECT_OFFSCREEN_LOGS') {
    // This message is for offscreen, not for us — skip
    return { ok: true } as any;
  }

  // Auto-re-unlock identity if service worker was restarted
  if (!isUnlocked()) {
    const { tryAutoUnlock } = await import('../lib/services/identity-service');
    await tryAutoUnlock();
  }

  try {
    switch (type) {
      // --- Tree operations ---
      case 'TREE_LIST': {
        const result = await listTrees();
        return { ok: true, data: result };
      }
      case 'TREE_GET': {
        const d = data as Message<'TREE_GET'>['data'];
        const result = await getTree(d.treeId);
        return { ok: true, data: result };
      }
      case 'TREE_CREATE': {
        const d = data as Message<'TREE_CREATE'>['data'];
        const result = await createTree(d.name, d.icon, d.visibility);
        notifyUI('TREE_CHANGED', { treeId: result.id });
        if (d.visibility === 'public') {
          publishIfPublic(result.id, true);
        }
        return { ok: true, data: result };
      }
      case 'TREE_RENAME': {
        const d = data as Message<'TREE_RENAME'>['data'];
        await renameTree(d.treeId, d.name);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        publishIfPublic(d.treeId);
        return { ok: true };
      }
      case 'TREE_DELETE': {
        const d = data as Message<'TREE_DELETE'>['data'];
        await deleteTree(d.treeId);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        // Stop seeding the deleted tree (fire-and-forget)
        sendToOffscreen({ type: 'P2P_STOP_SEEDING', data: { treeId: d.treeId } }).catch(() => {});
        // Republish forest so deleted tree is removed from DHT
        const identityData = serializeIdentity();
        if (identityData) {
          sendToOffscreen({ type: 'P2P_PUBLISH_FOREST', data: { identity: identityData } }).catch(() => {});
        }
        return { ok: true };
      }

      // --- Node operations ---
      case 'NODE_GET': {
        const d = data as Message<'NODE_GET'>['data'];
        const result = await getNode(d.treeId, d.nodeId);
        return { ok: true, data: result };
      }
      case 'NODES_BY_TREE': {
        const d = data as Message<'NODES_BY_TREE'>['data'];
        const result = await getNodesByTree(d.treeId);
        return { ok: true, data: result };
      }
      case 'NODE_CREATE_BRANCH': {
        const d = data as Message<'NODE_CREATE_BRANCH'>['data'];
        const result = await createBranch(d.treeId, d.parentId, d.title);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        publishIfPublic(d.treeId);
        return { ok: true, data: result };
      }
      case 'NODE_CREATE_SNIP': {
        const d = data as Message<'NODE_CREATE_SNIP'>['data'];
        const result = await createSnip(
          d.treeId,
          d.parentId,
          d.title,
          d.snipData,
          d.note,
        );
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        publishIfPublic(d.treeId);
        return { ok: true, data: result };
      }
      case 'NODE_RENAME': {
        const d = data as Message<'NODE_RENAME'>['data'];
        await renameNode(d.treeId, d.nodeId, d.title);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        publishIfPublic(d.treeId);
        return { ok: true };
      }
      case 'NODE_DELETE': {
        const d = data as Message<'NODE_DELETE'>['data'];
        await deleteNode(d.treeId, d.nodeId);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        publishIfPublic(d.treeId);
        return { ok: true };
      }
      case 'NODE_MOVE': {
        const d = data as Message<'NODE_MOVE'>['data'];
        await moveNode(d.treeId, d.nodeId, d.newParentId, d.index);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        publishIfPublic(d.treeId);
        return { ok: true };
      }
      case 'NODE_UPDATE_NOTE': {
        const d = data as Message<'NODE_UPDATE_NOTE'>['data'];
        await updateNodeNote(d.treeId, d.nodeId, d.note);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        publishIfPublic(d.treeId);
        return { ok: true };
      }

      // --- Identity ---
      case 'IDENTITY_STATUS': {
        const setUp = await isSetUp();
        const unlocked = isUnlocked();
        let address: string | undefined;
        if (unlocked) {
          const identity = getCurrentIdentity();
          address = bytesToHex(identity.signingPublicKey);
        }
        return { ok: true, data: { isSetUp: setUp, isUnlocked: unlocked, address } };
      }
      case 'IDENTITY_SETUP': {
        const d = data as Message<'IDENTITY_SETUP'>['data'];
        const result = await setup(d.passphrase);
        return { ok: true, data: result };
      }
      case 'IDENTITY_UNLOCK': {
        const d = data as Message<'IDENTITY_UNLOCK'>['data'];
        const success = await unlock(d.passphrase);
        return { ok: true, data: { success } };
      }

      // --- CrossLinks ---
      case 'CROSSLINK_CREATE': {
        const d = data as Message<'CROSSLINK_CREATE'>['data'];
        const result = await createCrossLink(
          d.fromTreeId,
          d.fromNodeId,
          d.toTreeId,
          d.toNodeId,
          d.label,
          d.textRange,
        );
        return { ok: true, data: result };
      }
      case 'CROSSLINK_DELETE': {
        const d = data as Message<'CROSSLINK_DELETE'>['data'];
        await deleteCrossLink(d.treeId, d.linkId);
        return { ok: true };
      }
      case 'CROSSLINKS_FOR_NODE': {
        const d = data as Message<'CROSSLINKS_FOR_NODE'>['data'];
        const result = await getCrossLinksForNode(d.treeId, d.nodeId);
        return { ok: true, data: result };
      }

      // --- Save Snip ---
      case 'SAVE_SNIP': {
        const d = data as Message<'SAVE_SNIP'>['data'];
        const result = await saveSnip(
          d.treeId,
          d.parentId,
          d.title,
          d.snipData,
          d.note,
          d.searchText,
          d.linkToTreeId,
          d.linkToNodeId,
        );
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        publishIfPublic(d.treeId);
        return { ok: true, data: result };
      }

      // --- Search ---
      case 'SEARCH': {
        const d = data as Message<'SEARCH'>['data'];
        const store = getStore();
        const result = await store.search.search(d.query, d.limit);
        return { ok: true, data: result };
      }

      // --- Blobs ---
      case 'BLOB_GET': {
        const d = data as Message<'BLOB_GET'>['data'];
        const store = getStore();
        const blob = await store.blobs.get(d.hash);
        if (!blob) return { ok: true, data: null };
        let binary = '';
        const bytes = blob.data;
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        const base64 = btoa(binary);
        return { ok: true, data: { base64, mimeType: blob.mimeType } };
      }

      // --- Tree visibility (Phase 2) ---
      case 'TREE_SET_VISIBILITY': {
        const d = data as Message<'TREE_SET_VISIBILITY'>['data'];
        await setTreeVisibility(d.treeId, d.visibility);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        if (d.visibility === 'public') {
          publishIfPublic(d.treeId, true);
        }
        return { ok: true };
      }

      // --- P2P messages: proxy to offscreen ---
      case 'P2P_CONNECT': {
        const d = data as Message<'P2P_CONNECT'>['data'];
        const result = await sendToOffscreen({ type: 'P2P_CONNECT', data: d });
        if (!result) return { ok: false, error: 'No response from offscreen' };
        // After connecting, subscribe to follows and publish existing public trees
        if (result.ok) {
          subscribeToFollows();
          reseedPublicTrees().catch((err) => {
            console.warn('[background] Failed to publish trees after connect:', err);
          });
        }
        return { ok: result.ok, error: result.error };
      }
      case 'P2P_PUBLISH_TREE': {
        const d = data as Message<'P2P_PUBLISH_TREE'>['data'];
        const identityData = serializeIdentity();
        if (!identityData) return { ok: false, error: 'Identity not unlocked' };
        const result = await sendToOffscreen({
          type: 'P2P_PUBLISH_TREE',
          data: { treeId: d.treeId, identity: identityData },
        });
        return { ok: result.ok, data: result.ok ? { infoHash: result.infoHash, seq: result.seq } : undefined, error: result.error };
      }
      case 'P2P_PUBLISH_FOREST': {
        const identityData = serializeIdentity();
        if (!identityData) return { ok: false, error: 'Identity not unlocked' };
        const result = await sendToOffscreen({
          type: 'P2P_PUBLISH_FOREST',
          data: { identity: identityData },
        });
        return { ok: result.ok, data: result.ok ? { infoHash: result.infoHash, seq: result.seq } : undefined, error: result.error };
      }
      case 'P2P_RESOLVE_TREE': {
        const d = data as Message<'P2P_RESOLVE_TREE'>['data'];
        const result = await sendToOffscreen({
          type: 'P2P_RESOLVE_TREE',
          data: { ownerAddress: d.ownerAddress, treeId: d.treeId, infoHash: d.infoHash },
        });
        return { ok: result.ok, data: result.data, error: result.error };
      }
      case 'P2P_RESOLVE_FOREST': {
        const d = data as Message<'P2P_RESOLVE_FOREST'>['data'];
        const result = await sendToOffscreen({
          type: 'P2P_RESOLVE_FOREST',
          data: { ownerAddress: d.ownerAddress },
        });
        return { ok: result.ok, data: result.data, error: result.error };
      }
      case 'P2P_REPUBLISH_ALL': {
        const identityData = serializeIdentity();
        if (!identityData) return { ok: true }; // Silently skip
        await sendToOffscreen({
          type: 'P2P_REPUBLISH_ALL',
          data: { identity: identityData },
        });
        return { ok: true };
      }
      case 'P2P_SEED_STATUS': {
        try {
          const result = await sendToOffscreen({ type: 'P2P_SEED_STATUS' });
          if (!result) return { ok: true, data: { connected: false, seeds: [] } };
          return { ok: true, data: { connected: result.connected ?? false, seeds: result.seeds ?? [] } };
        } catch {
          return { ok: true, data: { connected: false, seeds: [] } };
        }
      }
      case 'P2P_STOP_SEEDING': {
        const d = data as Message<'P2P_STOP_SEEDING'>['data'];
        await sendToOffscreen({ type: 'P2P_STOP_SEEDING', data: { treeId: d.treeId } });
        return { ok: true };
      }
      case 'P2P_PUBLISH_NOW': {
        const d = data as Message<'P2P_PUBLISH_NOW'>['data'];
        const identityData = serializeIdentity();
        if (!identityData) return { ok: false, error: 'Identity not unlocked' };
        const connected = await ensureP2PConnected();
        if (!connected) return { ok: false, error: 'Cannot connect to relay' };
        const result = await sendToOffscreen({
          type: 'P2P_PUBLISH_TREE',
          data: { treeId: d.treeId, identity: identityData },
        });
        if (!result?.ok) return { ok: false, error: result?.error || 'Publish failed' };
        // Store infohash in TreeMeta for forest
        const store = getStore();
        const publishedTree = await store.trees.get(d.treeId);
        if (publishedTree) {
          publishedTree.meta.infohash = result.infoHash;
          await store.trees.update(publishedTree);
          const { syncForests } = await import('../lib/services/tree-service');
          await syncForests();
        }
        // Publish forest with updated infohash
        await sendToOffscreen({
          type: 'P2P_PUBLISH_FOREST',
          data: { identity: identityData },
        }).catch((err) => console.error('[background] Forest publish failed:', err));
        return { ok: true, data: { infoHash: result.infoHash, seq: result.seq } };
      }

      // --- Follow operations (Phase 2) ---
      case 'FOLLOW_ADD': {
        const d = data as Message<'FOLLOW_ADD'>['data'];
        const result = await addFollow(d.address, d.displayName);
        notifyUI('FOLLOW_CHANGED');
        // Subscribe to this user's forest target for push updates
        subscribeToUser(d.address);
        // Trigger immediate content check (don't await — let UI respond fast)
        checkFollowUpdates(sendToOffscreen)
          .then(() => notifyUI('FOLLOW_CHANGED'))
          .catch((err) => console.warn('[background] Initial follow check failed:', err));
        return { ok: true, data: result };
      }
      case 'FOLLOW_REMOVE': {
        const d = data as Message<'FOLLOW_REMOVE'>['data'];
        await removeFollow(d.address);
        // Stop re-seeding this user's torrents
        sendToOffscreen({ type: 'P2P_STOP_SEEDING_OWNER', data: { ownerAddress: d.address } }).catch(() => {});
        notifyUI('FOLLOW_CHANGED');
        return { ok: true };
      }
      case 'FOLLOW_LIST': {
        const result = await listFollows();
        return { ok: true, data: result };
      }
      case 'FOLLOW_CHECK_UPDATES': {
        await checkFollowUpdates(sendToOffscreen);
        return { ok: true };
      }

      // --- Cached trees (Phase 2) ---
      case 'CACHED_TREE_GET': {
        const d = data as Message<'CACHED_TREE_GET'>['data'];
        const store = getStore();
        const result = await store.cache.get(d.ownerAddress, d.treeId);
        if (result) {
          await store.cache.touch(d.ownerAddress, d.treeId);
        }
        return { ok: true, data: result };
      }
      case 'CACHED_TREES_LIST': {
        const d = data as Message<'CACHED_TREES_LIST'>['data'];
        const store = getStore();
        const result = await store.cache.listByOwner(d.ownerAddress);
        return { ok: true, data: result };
      }

      // --- Push update from relay (followed user published new content) ---
      case 'P2P_UPDATE_RECEIVED': {
        console.log('[background] Push update received — triggering immediate follow check');
        checkFollowUpdates(sendToOffscreen)
          .then(() => notifyUI('FOLLOW_CHANGED'))
          .catch((err) => console.warn('[background] Push-triggered follow check failed:', err));
        return { ok: true };
      }

      // --- Notifications ---
      case 'TREE_CHANGED':
      case 'CAPTURE_READY': {
        return { ok: true };
      }

      default:
        return { ok: false, error: `Unknown message type: ${type}` };
    }
  } catch (e: unknown) {
    const errMsg = e instanceof Error ? e.message : String(e);
    console.error(`[background] Error handling ${type}:`, errMsg);
    return { ok: false, error: errMsg };
  }
}

// --- P2P keepalive (alarm-based, survives service worker death) ---

async function reseedPublicTrees(): Promise<void> {
  try {
    const identityData = serializeIdentity();
    if (!identityData) return;

    // Connect to relay first
    await sendToOffscreen({ type: 'P2P_CONNECT', data: {} });

    // Re-publish all public trees from scratch (active torrents are lost on restart)
    const store = getStore();
    const allTrees = await store.trees.list();
    const publicTrees = allTrees.filter((t) => t.visibility === 'public');

    if (publicTrees.length === 0) {
      console.log('[background] No public trees to re-seed');
      return;
    }

    console.log(`[background] Re-seeding ${publicTrees.length} public tree(s)...`);
    for (const tree of publicTrees) {
      try {
        const result = await sendToOffscreen({
          type: 'P2P_PUBLISH_TREE',
          data: { treeId: tree.id, identity: identityData },
        });
        if (result?.ok) {
          // Update infohash in TreeMeta
          const fullTree = await store.trees.get(tree.id);
          if (fullTree) {
            fullTree.meta.infohash = result.infoHash;
            await store.trees.update(fullTree);
          }
          console.log(`[background] Re-seeded tree ${tree.id}: infoHash=${result.infoHash}`);
        }
      } catch (err) {
        console.warn(`[background] Failed to re-seed tree ${tree.id}:`, err);
      }
    }

    // Re-sync and publish forest with updated infohashes
    const { syncForests } = await import('../lib/services/tree-service');
    await syncForests();
    await sendToOffscreen({
      type: 'P2P_PUBLISH_FOREST',
      data: { identity: identityData },
    });

    // Re-subscribe to follows for push notifications
    await subscribeToFollows();

    console.log('[background] Re-seeded all public trees after offscreen restart');
  } catch (err) {
    console.warn('[background] Failed to re-seed after restart:', err);
  }
}

/**
 * Unified keepalive — runs every 1 minute via chrome.alarms (survives
 * service worker death, unlike setInterval which dies with it).
 *
 * Every tick:
 *   1. Ensure offscreen exists and P2P is connected (reconnect if not)
 *   2. Check follow updates (replaces separate check-follows alarm)
 *
 * This is the ONLY thing keeping the P2P system alive. Chrome kills the
 * service worker after ~30s of inactivity. Alarms are the only API that
 * survives and wakes it back up. 1 minute is the minimum alarm interval.
 */
async function keepalive(): Promise<void> {
  // Skip if identity not unlocked — nothing to keep alive
  if (!isUnlocked()) return;

  try {
    const result = await sendToOffscreen({ type: 'P2P_PING' });
    if (!result?.ok) {
      console.warn('[background] Keepalive: offscreen ping failed, recreating...');
      await ensureOffscreen();
      await reseedPublicTrees();
    } else if (!result.connected) {
      console.warn('[background] Keepalive: P2P disconnected, reconnecting...');
      await reseedPublicTrees();
    }
  } catch {
    // Offscreen is dead — recreate and reconnect
    try {
      console.warn('[background] Keepalive: offscreen dead, recreating...');
      await ensureOffscreen();
      await reseedPublicTrees();
    } catch (err) {
      console.error('[background] Keepalive: failed to recover:', err);
    }
  }

  // Check follow updates (was a separate 2-min alarm, now part of keepalive)
  try {
    await checkFollowUpdates(sendToOffscreen);
    notifyUI('FOLLOW_CHANGED');
  } catch (err) {
    console.warn('[background] Keepalive: follow check failed:', err);
  }
}

export default defineBackground(() => {
  // 1. Register context menus and alarms on install
  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({
      id: 'snip-selection',
      title: 'Snip selection',
      contexts: ['selection'],
    });
    browser.contextMenus.create({
      id: 'snip-image',
      title: 'Snip image',
      contexts: ['image'],
    });
    browser.contextMenus.create({
      id: 'snip-page',
      title: 'Snip this page',
      contexts: ['page'],
    });

    // Keepalive: 1 minute (minimum allowed). Ensures offscreen + P2P
    // stay connected, checks follows. Replaces dead setInterval heartbeat.
    chrome.alarms.create('keepalive', { periodInMinutes: 1 });
    chrome.alarms.create('dht-republish', { periodInMinutes: 30 });
    chrome.alarms.create('cache-cleanup', { periodInMinutes: 360 }); // 6 hours

    console.log('[background] Alarms registered');
  });

  // 2. Handle alarms
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    try {
      switch (alarm.name) {
        case 'keepalive':
          await keepalive();
          break;

        case 'dht-republish': {
          // Full reseed — not just republishAll, because active torrents
          // may have been lost if the offscreen was killed and recreated.
          await reseedPublicTrees();
          break;
        }

        case 'cache-cleanup': {
          const store = getStore();
          const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
          const evicted = await store.cache.evict(sevenDaysAgo);
          if (evicted > 0) {
            console.log(`[background] Evicted ${evicted} stale cached trees`);
          }
          break;
        }
      }
    } catch (err) {
      console.error(`[background] Alarm ${alarm.name} failed:`, err);
    }
  });

  // Helper: retry sending CAPTURE_READY until side panel listener is ready
  async function sendCaptureReady(captureData: any): Promise<void> {
    for (let i = 0; i < 5; i++) {
      try {
        await browser.runtime.sendMessage({
          type: 'CAPTURE_READY',
          data: captureData,
        });
        return;
      } catch {
        if (i < 4) await new Promise((r) => setTimeout(r, 200));
      }
    }
    console.warn('[background] CAPTURE_READY: side panel never ready after retries');
  }

  // 3. Handle context menu clicks
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab?.id) return;

    let message: Message;
    switch (info.menuItemId) {
      case 'snip-selection':
        message = { type: 'CAPTURE_SELECTION', data: {} };
        break;
      case 'snip-image':
        message = {
          type: 'CAPTURE_IMAGE',
          data: { src: info.srcUrl ?? '', alt: '' },
        };
        break;
      case 'snip-page':
        message = { type: 'CAPTURE_PAGE', data: {} };
        break;
      default:
        return;
    }

    (async () => {
      const captureData = await captureContent(
        tab.id!,
        message as Message<'CAPTURE_SELECTION' | 'CAPTURE_IMAGE' | 'CAPTURE_PAGE'>,
      );
      if (!captureData) return;

      try {
        await browser.sidePanel.open({ tabId: tab.id! });
      } catch {
        // Side panel may already be open or API unavailable
      }

      sendCaptureReady(captureData);
    })().catch((e) => {
      console.error('[background] Capture failed:', e);
    });
  });

  // 4. Handle messages from sidepanel / popup / content scripts
  browser.runtime.onMessage.addListener(
    (message: Message, _sender, sendResponse) => {
      handleMessage(message).then(sendResponse);
      return true;
    },
  );

  // 5. Keyboard shortcut
  browser.commands?.onCommand?.addListener(async (_command) => {
    try {
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (!tab?.id) return;

      const message: Message<'CAPTURE_PAGE'> = {
        type: 'CAPTURE_PAGE',
        data: {},
      };
      const captureData = await captureContent(tab.id, message);
      if (!captureData) return;

      try {
        await browser.sidePanel.open({ tabId: tab.id });
      } catch {
        // Side panel may already be open
      }

      sendCaptureReady(captureData);
    } catch (e) {
      console.error('[background] Keyboard capture failed:', e);
    }
  });

  // 6. Keepalive is alarm-based (registered in onInstalled), no setInterval needed.
  // The 'keepalive' alarm fires every 1 minute and handles everything:
  // offscreen health, P2P connectivity, follow updates.
});

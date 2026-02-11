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
  processPublishQueue,
} from '../lib/services/publish-service';
import {
  addFollow,
  removeFollow,
  listFollows,
  checkFollowUpdates,
} from '../lib/services/follow-service';
import { getStore } from '../lib/storage';
import { defineBackground } from 'wxt/utils/define-background';
import type { Message, MessageResponse, MessageType } from '../lib/messages';
import { bytesToHex } from '@kt/core';

// --- Offscreen document management ---

let creatingOffscreen = false;
const OFFSCREEN_MAX_RETRIES = 3;
const OFFSCREEN_RETRY_DELAY = 2_000;

async function ensureOffscreen(): Promise<void> {
  // @ts-expect-error — chrome.offscreen types may not be complete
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
        // @ts-expect-error — chrome.offscreen types may not be complete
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

async function sendToOffscreen(msg: { type: string; data?: any }): Promise<any> {
  await ensureOffscreen();
  return chrome.runtime.sendMessage({ ...msg, _target: 'offscreen' });
}

function serializeIdentity(): { signingPublicKey: string; signingSecretKey: string } | null {
  if (!isUnlocked()) return null;
  const identity = getCurrentIdentity();
  return {
    signingPublicKey: bytesToHex(identity.signingPublicKey),
    signingSecretKey: bytesToHex(identity.signingSecretKey),
  };
}

// --- Broadcast notifications to UI components ---

function notifyUI(type: string, data?: Record<string, unknown>): void {
  browser.runtime.sendMessage({ type, data }).catch(() => {});
}

// --- Message handling ---

async function handleMessage(
  message: Message,
): Promise<MessageResponse<MessageType>> {
  const { type, data } = message;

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
        return { ok: true, data: result };
      }
      case 'TREE_RENAME': {
        const d = data as Message<'TREE_RENAME'>['data'];
        await renameTree(d.treeId, d.name);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        return { ok: true };
      }
      case 'TREE_DELETE': {
        const d = data as Message<'TREE_DELETE'>['data'];
        await deleteTree(d.treeId);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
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
        return { ok: true, data: result };
      }
      case 'NODE_RENAME': {
        const d = data as Message<'NODE_RENAME'>['data'];
        await renameNode(d.treeId, d.nodeId, d.title);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        return { ok: true };
      }
      case 'NODE_DELETE': {
        const d = data as Message<'NODE_DELETE'>['data'];
        await deleteNode(d.treeId, d.nodeId);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        return { ok: true };
      }
      case 'NODE_MOVE': {
        const d = data as Message<'NODE_MOVE'>['data'];
        await moveNode(d.treeId, d.nodeId, d.newParentId, d.index);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
        return { ok: true };
      }
      case 'NODE_UPDATE_NOTE': {
        const d = data as Message<'NODE_UPDATE_NOTE'>['data'];
        await updateNodeNote(d.treeId, d.nodeId, d.note);
        notifyUI('TREE_CHANGED', { treeId: d.treeId });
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
        return { ok: true };
      }

      // --- P2P messages: proxy to offscreen ---
      case 'P2P_CONNECT': {
        const d = data as Message<'P2P_CONNECT'>['data'];
        const result = await sendToOffscreen({ type: 'P2P_CONNECT', data: d });
        if (!result) return { ok: false, error: 'No response from offscreen' };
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
          data: { ownerAddress: d.ownerAddress, treeId: d.treeId },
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
        const result = await sendToOffscreen({ type: 'P2P_SEED_STATUS' });
        return { ok: true, data: { connected: result.connected, seeds: result.seeds } };
      }
      case 'P2P_STOP_SEEDING': {
        const d = data as Message<'P2P_STOP_SEEDING'>['data'];
        await sendToOffscreen({ type: 'P2P_STOP_SEEDING', data: { treeId: d.treeId } });
        return { ok: true };
      }

      // --- Follow operations (Phase 2) ---
      case 'FOLLOW_ADD': {
        const d = data as Message<'FOLLOW_ADD'>['data'];
        const result = await addFollow(d.address, d.displayName);
        notifyUI('FOLLOW_CHANGED');
        // Trigger immediate content check in the background (don't await — let UI respond fast)
        checkFollowUpdates(sendToOffscreen)
          .then(() => notifyUI('FOLLOW_CHANGED'))
          .catch((err) => console.warn('[background] Initial follow check failed:', err));
        return { ok: true, data: result };
      }
      case 'FOLLOW_REMOVE': {
        const d = data as Message<'FOLLOW_REMOVE'>['data'];
        await removeFollow(d.address);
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

// --- Offscreen heartbeat + auto-recovery ---

let heartbeatInterval: ReturnType<typeof setInterval> | null = null;

async function reseedPublicTrees(): Promise<void> {
  try {
    const identityData = serializeIdentity();
    if (!identityData) return;

    // Connect to relay first
    await sendToOffscreen({ type: 'P2P_CONNECT', data: {} });

    // Re-seed all public trees via republish
    await sendToOffscreen({
      type: 'P2P_REPUBLISH_ALL',
      data: { identity: identityData },
    });

    console.log('[background] Re-seeded public trees after offscreen restart');
  } catch (err) {
    console.warn('[background] Failed to re-seed after restart:', err);
  }
}

function startHeartbeat(): void {
  if (heartbeatInterval) return;
  heartbeatInterval = setInterval(async () => {
    try {
      const result = await sendToOffscreen({ type: 'P2P_PING' });
      if (!result.ok) {
        console.warn('[background] Offscreen ping failed, recreating...');
        await ensureOffscreen();
        await reseedPublicTrees();
      }
    } catch {
      // Offscreen may have been killed — try to recreate
      try {
        await ensureOffscreen();
        await reseedPublicTrees();
      } catch {
        // Will retry on next heartbeat
      }
    }
  }, 30_000);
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

    // Register Phase 2 alarms
    chrome.alarms.create('publish-queue', { periodInMinutes: 1 });
    chrome.alarms.create('check-follows', { periodInMinutes: 15 });
    chrome.alarms.create('dht-republish', { periodInMinutes: 30 });
    chrome.alarms.create('cache-cleanup', { periodInMinutes: 360 }); // 6 hours

    console.log('[background] Alarms registered');
  });

  // 2. Handle alarms
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    try {
      switch (alarm.name) {
        case 'publish-queue':
          await processPublishQueue();
          break;

        case 'check-follows':
          await checkFollowUpdates(sendToOffscreen);
          break;

        case 'dht-republish': {
          const identityData = serializeIdentity();
          if (identityData) {
            await sendToOffscreen({
              type: 'P2P_REPUBLISH_ALL',
              data: { identity: identityData },
            });
          }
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

      setTimeout(() => {
        browser.runtime
          .sendMessage({
            type: 'CAPTURE_READY',
            data: captureData,
          })
          .catch(() => {});
      }, 300);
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

      setTimeout(() => {
        browser.runtime
          .sendMessage({
            type: 'CAPTURE_READY',
            data: captureData,
          })
          .catch(() => {});
      }, 300);
    } catch (e) {
      console.error('[background] Keyboard capture failed:', e);
    }
  });

  // 6. Start heartbeat for offscreen document
  startHeartbeat();
});

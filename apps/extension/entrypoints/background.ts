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
} from '../lib/services/tree-service';
import { captureContent, saveSnip } from '../lib/services/capture-service';
import {
  isSetUp,
  isUnlocked,
  setup,
  unlock,
} from '../lib/services/identity-service';
import {
  createCrossLink,
  deleteCrossLink,
  getCrossLinksForNode,
} from '../lib/services/crosslink-service';
import { getStore } from '../lib/storage';
import { defineBackground } from 'wxt/utils/define-background';
import type { Message, MessageResponse, MessageType } from '../lib/messages';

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
        return { ok: true, data: result };
      }
      case 'TREE_RENAME': {
        const d = data as Message<'TREE_RENAME'>['data'];
        await renameTree(d.treeId, d.name);
        return { ok: true };
      }
      case 'TREE_DELETE': {
        const d = data as Message<'TREE_DELETE'>['data'];
        await deleteTree(d.treeId);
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
        return { ok: true, data: result };
      }
      case 'NODE_RENAME': {
        const d = data as Message<'NODE_RENAME'>['data'];
        await renameNode(d.treeId, d.nodeId, d.title);
        return { ok: true };
      }
      case 'NODE_DELETE': {
        const d = data as Message<'NODE_DELETE'>['data'];
        await deleteNode(d.treeId, d.nodeId);
        return { ok: true };
      }
      case 'NODE_MOVE': {
        const d = data as Message<'NODE_MOVE'>['data'];
        await moveNode(d.treeId, d.nodeId, d.newParentId, d.index);
        return { ok: true };
      }
      case 'NODE_UPDATE_NOTE': {
        const d = data as Message<'NODE_UPDATE_NOTE'>['data'];
        await updateNodeNote(d.treeId, d.nodeId, d.note);
        return { ok: true };
      }

      // --- Identity ---
      case 'IDENTITY_STATUS': {
        const setUp = await isSetUp();
        return { ok: true, data: { isSetUp: setUp, isUnlocked: isUnlocked() } };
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

      // --- Save Snip (from SaveSnipDialog) ---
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
        // Convert Uint8Array to base64 for JSON message passing
        let binary = '';
        const bytes = blob.data;
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        const base64 = btoa(binary);
        return { ok: true, data: { base64, mimeType: blob.mimeType } };
      }

      // --- Notifications (no-op in background, handled by side panel) ---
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

export default defineBackground(() => {
  // 1. Register context menus on install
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
  });

  // 2. Handle context menu clicks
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

      // Open side panel first, then send capture data
      try {
        await browser.sidePanel.open({ tabId: tab.id! });
      } catch {
        // Side panel may already be open or API unavailable
      }

      // Small delay to let side panel initialize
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

  // 3. Handle messages from sidepanel / popup / content scripts
  browser.runtime.onMessage.addListener(
    (message: Message, _sender, sendResponse) => {
      handleMessage(message).then(sendResponse);
      return true; // keep the message channel open for async response
    },
  );

  // 4. Keyboard shortcut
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
});

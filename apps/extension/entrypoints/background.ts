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

      // --- Search ---
      case 'SEARCH': {
        const d = data as Message<'SEARCH'>['data'];
        const store = getStore();
        const result = await store.search.search(d.query, d.limit);
        return { ok: true, data: result };
      }

      // --- Capture (stubs for now) ---
      case 'CAPTURE_SELECTION':
      case 'CAPTURE_IMAGE':
      case 'CAPTURE_PAGE':
      case 'GET_CONTEXT': {
        return { ok: true, data: null };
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
  browser.contextMenus.onClicked.addListener((_info, _tab) => {
    // Full capture flow is wired up with the save dialog in a future step.
    // For now context menu clicks are registered but not yet connected.
  });

  // 3. Handle messages from sidepanel / popup / content scripts
  browser.runtime.onMessage.addListener(
    (message: Message, _sender, sendResponse) => {
      handleMessage(message).then(sendResponse);
      return true; // keep the message channel open for async response
    },
  );

  // 4. Keyboard shortcut
  browser.commands?.onCommand?.addListener((_command) => {
    // Will trigger capture on active tab once content scripts are wired.
  });
});

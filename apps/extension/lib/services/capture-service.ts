import type { TreeId, NodeId, SnipData, SnipFile } from '@kt/core';
import type { CaptureResult } from '../capture/types';
import type { Message, MessageType, CaptureReadyData } from '../messages';
import { getStore } from '../storage';
import { createSnip } from './tree-service';
import { createCrossLink } from './crosslink-service';
import { listTrees, getTree, createTree } from './tree-service';

// --- Inbox cache (with in-flight guard) ---

let inboxPromise: Promise<{ treeId: TreeId; rootNodeId: NodeId }> | null = null;

export async function getOrCreateInbox(): Promise<{
  treeId: TreeId;
  rootNodeId: NodeId;
}> {
  if (inboxPromise) return inboxPromise;

  inboxPromise = (async () => {
    const trees = await listTrees();
    const existing = trees.find((t) => t.name === 'Inbox');

    if (existing) {
      const tree = await getTree(existing.id);
      if (tree) {
        return { treeId: tree.id, rootNodeId: tree.rootNodeId };
      }
    }

    const tree = await createTree('Inbox', '\u{1F4E5}', 'private');
    return { treeId: tree.id, rootNodeId: tree.rootNodeId };
  })();

  try {
    return await inboxPromise;
  } catch (e) {
    // Reset so next call retries
    inboxPromise = null;
    throw e;
  }
}

// --- Convert capture result to SnipData ---

export async function captureResultToSnipData(
  result: CaptureResult,
): Promise<SnipData> {
  const store = getStore();
  const files: SnipFile[] = [];
  const encoder = new TextEncoder();

  // Store primary content as blob
  const contentBytes = encoder.encode(result.content);
  const contentHash = await store.blobs.put(contentBytes, 'text/html');
  files.push({
    path: 'content.html',
    filename: 'content.html',
    mimeType: 'text/html',
    size: contentBytes.byteLength,
    sha256: contentHash,
    role: 'primary',
  });

  // Store clean text for search indexing
  if (result.cleanText) {
    const cleanBytes = encoder.encode(result.cleanText);
    const cleanHash = await store.blobs.put(cleanBytes, 'text/plain');
    files.push({
      path: 'clean.txt',
      filename: 'clean.txt',
      mimeType: 'text/plain',
      size: cleanBytes.byteLength,
      sha256: cleanHash,
      role: 'clean-text',
    });
  }

  // For image captures, store image URL as a reference
  if (result.imageUrl) {
    const urlBytes = encoder.encode(result.imageUrl);
    const urlHash = await store.blobs.put(urlBytes, 'text/uri-list');
    files.push({
      path: 'image-url.txt',
      filename: 'image-url.txt',
      mimeType: 'text/uri-list',
      size: urlBytes.byteLength,
      sha256: urlHash,
      role: 'media',
    });
  }

  return {
    source: result.source,
    contentType: result.contentType,
    files,
    anchor: result.anchor,
  };
}

// --- Capture content without saving (returns data for SaveSnipDialog) ---

export async function captureContent(
  tabId: number,
  message: Message<'CAPTURE_SELECTION' | 'CAPTURE_IMAGE' | 'CAPTURE_PAGE'>,
): Promise<CaptureReadyData | null> {
  let result: CaptureResult | null;
  try {
    result = await browser.tabs.sendMessage(tabId, message);
  } catch (e) {
    console.error('[capture] Failed to reach content script:', e);
    return null;
  }

  if (!result) return null;

  try {
    const snipData = await captureResultToSnipData(result);
    return { captureResult: result, snipData };
  } catch (e) {
    console.error('[capture] Failed to convert capture result:', e);
    return null;
  }
}

// --- Save snip with optional crosslink ---

export async function saveSnip(
  treeId: TreeId,
  parentId: NodeId,
  title: string,
  snipData: SnipData,
  note?: string,
  searchText?: string,
  linkToTreeId?: TreeId,
  linkToNodeId?: NodeId,
) {
  const node = await createSnip(treeId, parentId, title, snipData, note, searchText);

  // Create crosslink if linking to an existing snip
  if (linkToTreeId && linkToNodeId) {
    try {
      await createCrossLink(treeId, node.id, linkToTreeId, linkToNodeId);
    } catch (e) {
      console.error('[capture] Failed to create crosslink:', e);
    }
  }

  return node;
}

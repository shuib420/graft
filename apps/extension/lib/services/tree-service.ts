// Tree/Node CRUD service layer
// Business logic between UI/messaging and raw storage.

import type {
  Address,
  Forest,
  Tree,
  TreeId,
  TreeMeta,
  TreeVisibility,
  Node,
  NodeId,
  SnipData,
} from '@kt/core';
import { generateTreeId, generateNodeId, bytesToHex, deriveForestKey } from '@kt/core';
import { getStore } from '../storage';
import { markTreeDirty } from './publish-service';
import { isUnlocked, getCurrentIdentity } from './identity-service';

// ─── Tree Operations ─────────────────────────────────────────────

export async function createTree(
  name: string,
  icon?: string,
  visibility?: TreeVisibility,
): Promise<Tree> {
  const store = getStore();
  const treeId = generateTreeId();
  const rootNodeId = generateNodeId();
  const now = Date.now();

  const rootNode: Node = {
    id: rootNodeId,
    type: 'branch',
    title: name,
    parentId: null,
    children: [],
    created: now,
    updated: now,
  };

  const meta: TreeMeta = {
    id: treeId,
    name,
    icon,
    visibility: visibility ?? 'private',
    created: now,
    updated: now,
    nodeCount: 1,
    snipCount: 0,
    totalSize: 0,
  };

  const tree: Tree = {
    version: 1,
    id: treeId,
    meta,
    rootNodeId,
    nodes: {},
    crossLinks: [],
  };

  await store.trees.create(tree);
  await store.nodes.create(treeId, rootNode);
  await store.search.index(treeId, rootNode);
  await syncForests();

  return tree;
}

export async function renameTree(treeId: TreeId, name: string): Promise<void> {
  const store = getStore();
  const tree = await store.trees.get(treeId);
  if (!tree) {
    throw new Error(`Tree ${treeId} not found`);
  }

  tree.meta.name = name;
  tree.meta.updated = Date.now();
  await store.trees.update(tree);
  await syncForests();
  await markTreeDirty(treeId);
}

export async function deleteTree(treeId: TreeId): Promise<void> {
  const store = getStore();
  await store.trees.delete(treeId);
  await syncForests();
}

export async function listTrees(): Promise<TreeMeta[]> {
  const store = getStore();
  return store.trees.list();
}

export async function getTree(treeId: TreeId): Promise<Tree | null> {
  const store = getStore();
  return store.trees.get(treeId);
}

// ─── Node Operations ─────────────────────────────────────────────

export async function createBranch(
  treeId: TreeId,
  parentId: NodeId,
  title: string,
): Promise<Node> {
  const store = getStore();
  const nodeId = generateNodeId();
  const now = Date.now();

  const node: Node = {
    id: nodeId,
    type: 'branch',
    title,
    parentId,
    children: [],
    created: now,
    updated: now,
  };

  // Atomic: create node + update parent children in one transaction
  if (store.nodes.createWithParentUpdate) {
    await store.nodes.createWithParentUpdate(treeId, node, parentId);
  } else {
    await store.nodes.create(treeId, node);
    const parent = await store.nodes.get(treeId, parentId);
    if (!parent) throw new Error(`Parent node ${parentId} not found in tree ${treeId}`);
    parent.children.push(nodeId);
    parent.updated = now;
    await store.nodes.update(treeId, parent);
  }

  const tree = await store.trees.get(treeId);
  if (!tree) {
    throw new Error(`Tree ${treeId} not found`);
  }
  tree.meta.nodeCount += 1;
  tree.meta.updated = now;
  await store.trees.update(tree);

  await store.search.index(treeId, node);
  await markTreeDirty(treeId);

  return node;
}

export async function createSnip(
  treeId: TreeId,
  parentId: NodeId,
  title: string,
  snipData: SnipData,
  note?: string,
  searchText?: string,
): Promise<Node> {
  const store = getStore();
  const nodeId = generateNodeId();
  const now = Date.now();

  const node: Node = {
    id: nodeId,
    type: 'snip',
    title,
    parentId,
    children: [],
    created: now,
    updated: now,
    snip: snipData,
    note,
  };

  // Atomic: create node + update parent children in one transaction
  if (store.nodes.createWithParentUpdate) {
    await store.nodes.createWithParentUpdate(treeId, node, parentId);
  } else {
    await store.nodes.create(treeId, node);
    const parent = await store.nodes.get(treeId, parentId);
    if (!parent) throw new Error(`Parent node ${parentId} not found in tree ${treeId}`);
    parent.children.push(nodeId);
    parent.updated = now;
    await store.nodes.update(treeId, parent);
  }

  const tree = await store.trees.get(treeId);
  if (!tree) {
    throw new Error(`Tree ${treeId} not found`);
  }
  tree.meta.nodeCount += 1;
  tree.meta.snipCount += 1;
  tree.meta.updated = now;
  await store.trees.update(tree);

  // Index for search with combined content body, note, and page title
  const indexText = [searchText, note, snipData.source.pageTitle].filter(Boolean).join(' ');
  await store.search.index(treeId, node, indexText);
  await markTreeDirty(treeId);

  return node;
}

export async function renameNode(
  treeId: TreeId,
  nodeId: NodeId,
  title: string,
): Promise<void> {
  const store = getStore();
  const node = await store.nodes.get(treeId, nodeId);
  if (!node) {
    throw new Error(`Node ${nodeId} not found in tree ${treeId}`);
  }

  node.title = title;
  node.updated = Date.now();
  await store.nodes.update(treeId, node);
  await store.search.index(treeId, node);
  await markTreeDirty(treeId);
}

export async function updateNodeNote(
  treeId: TreeId,
  nodeId: NodeId,
  note: string,
): Promise<void> {
  const store = getStore();
  const node = await store.nodes.get(treeId, nodeId);
  if (!node) {
    throw new Error(`Node ${nodeId} not found in tree ${treeId}`);
  }

  node.note = note;
  node.updated = Date.now();
  await store.nodes.update(treeId, node);
  await store.search.index(treeId, node, note);
  await markTreeDirty(treeId);
}

export async function deleteNode(
  treeId: TreeId,
  nodeId: NodeId,
): Promise<void> {
  const store = getStore();
  const node = await store.nodes.get(treeId, nodeId);
  if (!node) {
    throw new Error(`Node ${nodeId} not found in tree ${treeId}`);
  }
  if (node.parentId === null) {
    throw new Error('Cannot delete root node');
  }

  // Collect all descendant IDs recursively (depth-first)
  const allNodes: Node[] = [node];
  async function collectDescendants(current: Node): Promise<void> {
    for (const childId of current.children) {
      const child = await store.nodes.get(treeId, childId);
      if (child) {
        allNodes.push(child);
        await collectDescendants(child);
      }
    }
  }
  await collectDescendants(node);

  // Delete each node from storage and search index
  for (const n of allNodes) {
    await store.nodes.delete(treeId, n.id);
    await store.search.remove(treeId, n.id);
  }

  // Remove from parent's children array
  const parent = await store.nodes.get(treeId, node.parentId);
  if (parent) {
    parent.children = parent.children.filter((id) => id !== nodeId);
    parent.updated = Date.now();
    await store.nodes.update(treeId, parent);
  }

  // Count deleted branches vs snips
  let deletedSnips = 0;
  for (const n of allNodes) {
    if (n.type === 'snip') {
      deletedSnips += 1;
    }
  }
  const totalDeleted = allNodes.length;

  // Update tree meta
  const tree = await store.trees.get(treeId);
  if (tree) {
    tree.meta.nodeCount -= totalDeleted;
    tree.meta.snipCount -= deletedSnips;
    tree.meta.updated = Date.now();
    await store.trees.update(tree);
  }
  await markTreeDirty(treeId);
}

export async function moveNode(
  treeId: TreeId,
  nodeId: NodeId,
  newParentId: NodeId,
  index: number,
): Promise<void> {
  if (nodeId === newParentId) {
    throw new Error('Cannot move a node into itself');
  }

  // Circular move check: walk from newParentId up to root
  const store = getStore();
  let current = await store.nodes.get(treeId, newParentId);
  while (current && current.parentId !== null) {
    if (current.parentId === nodeId) {
      throw new Error('Cannot move a node into its own descendant');
    }
    current = await store.nodes.get(treeId, current.parentId);
  }

  await store.nodes.move(treeId, nodeId, newParentId, index);

  const tree = await store.trees.get(treeId);
  if (tree) {
    tree.meta.updated = Date.now();
    await store.trees.update(tree);
  }
  await markTreeDirty(treeId);
}

export async function getNode(
  treeId: TreeId,
  nodeId: NodeId,
): Promise<Node | null> {
  const store = getStore();
  return store.nodes.get(treeId, nodeId);
}

export async function getNodesByTree(treeId: TreeId): Promise<Node[]> {
  const store = getStore();
  return store.nodes.getByTree(treeId);
}

// ─── Tree Visibility ─────────────────────────────────────────────

export async function setTreeVisibility(
  treeId: TreeId,
  visibility: TreeVisibility,
): Promise<void> {
  const store = getStore();
  const tree = await store.trees.get(treeId);
  if (!tree) {
    throw new Error(`Tree ${treeId} not found`);
  }

  const wasPublic = tree.meta.visibility === 'public';
  tree.meta.visibility = visibility;
  tree.meta.updated = Date.now();
  await store.trees.update(tree);
  await syncForests();

  if (visibility !== 'public' && wasPublic) {
    // Was public, now private → stop seeding
    try {
      await chrome.runtime.sendMessage({
        type: 'P2P_STOP_SEEDING',
        data: { treeId },
      });
    } catch {
      // Offscreen may not be running
    }
  }
}

// ─── Forest Management ───────────────────────────────────────────

export async function getOrCreateForest(
  ownerAddress: Address,
): Promise<Forest> {
  const store = getStore();
  let forest = await store.forest.getPublic();

  if (!forest) {
    forest = {
      version: 1,
      owner: ownerAddress,
      created: Date.now(),
      updated: Date.now(),
      trees: [],
    };
  }

  // Only include public trees in the public forest
  const treeMetas = await store.trees.list();
  forest.trees = treeMetas.filter((t) => t.visibility === 'public');
  forest.updated = Date.now();

  await store.forest.savePublic(forest);
  return forest;
}

/**
 * Sync both public and private forests from the current tree list.
 * Public forest: only public trees, stored as plaintext.
 * Private forest: non-public trees, encrypted with NaCl secretbox.
 */
export async function syncForests(): Promise<void> {
  const store = getStore();
  if (!isUnlocked()) return;

  const identity = getCurrentIdentity();
  const owner = bytesToHex(identity.signingPublicKey);
  const now = Date.now();
  const treeMetas = await store.trees.list();

  // --- Public forest: only public trees ---
  let publicForest = await store.forest.getPublic();
  if (!publicForest) {
    publicForest = {
      version: 1,
      owner,
      created: now,
      updated: now,
      trees: [],
    };
  }
  publicForest.trees = treeMetas.filter((t) => t.visibility === 'public');
  publicForest.updated = now;
  await store.forest.savePublic(publicForest);

  // --- Private forest: non-public trees, encrypted ---
  const forestKey = deriveForestKey(identity.signingSecretKey);
  let privateForest = await store.forest.getPrivate(forestKey);
  if (!privateForest) {
    privateForest = {
      version: 1,
      owner,
      created: now,
      updated: now,
      trees: [],
    };
  }
  privateForest.trees = treeMetas.filter((t) => t.visibility !== 'public');
  privateForest.updated = now;
  await store.forest.savePrivate(privateForest, forestKey);
}

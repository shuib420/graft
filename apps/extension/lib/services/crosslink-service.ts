import type {
  TreeId,
  NodeId,
  CrossLink,
  NodeRef,
  Address,
  TextRange,
} from '@kt/core';
import {
  generateLinkId,
  sign,
  canonicalize,
  encode,
  bytesToHex,
} from '@kt/core';
import { getCurrentIdentity, getCurrentAddress } from './identity-service';
import { getStore } from '../storage';

export async function createCrossLink(
  fromTreeId: TreeId,
  fromNodeId: NodeId,
  toTreeId: TreeId,
  toNodeId: NodeId,
  label?: string,
  textRange?: TextRange,
): Promise<CrossLink> {
  const identity = getCurrentIdentity();
  const address: Address = getCurrentAddress();
  const store = getStore();

  const fromTree = await store.trees.get(fromTreeId);
  if (!fromTree) throw new Error(`Tree ${fromTreeId} not found`);

  const from: NodeRef = { owner: address, tree: fromTreeId, node: fromNodeId };
  const to: NodeRef = { owner: address, tree: toTreeId, node: toNodeId };

  const now = Date.now();
  const id = generateLinkId();

  // Build canonical payload and sign
  const payload: Record<string, unknown> = {
    id,
    from,
    to,
    createdBy: address,
    created: now,
    bidirectional: true,
  };
  if (label) payload.label = label;
  if (textRange) payload.textRange = textRange;

  const canonical = canonicalize(payload);
  const sig = sign(encode(canonical), identity.signingSecretKey);

  const link: CrossLink = {
    id,
    from,
    to,
    createdBy: address,
    created: now,
    label,
    textRange,
    bidirectional: true,
    signature: bytesToHex(sig),
  };

  fromTree.crossLinks.push(link);
  fromTree.meta.updated = now;
  await store.trees.update(fromTree);

  // If cross-tree, also store on the target tree
  if (toTreeId !== fromTreeId) {
    const toTree = await store.trees.get(toTreeId);
    if (toTree) {
      toTree.crossLinks.push(link);
      toTree.meta.updated = now;
      await store.trees.update(toTree);
    }
  }

  return link;
}

export async function deleteCrossLink(
  treeId: TreeId,
  linkId: string,
): Promise<void> {
  const store = getStore();
  const tree = await store.trees.get(treeId);
  if (!tree) throw new Error(`Tree ${treeId} not found`);

  const link = tree.crossLinks.find((l) => l.id === linkId);
  if (!link) return;

  // Remove from this tree
  tree.crossLinks = tree.crossLinks.filter((l) => l.id !== linkId);
  tree.meta.updated = Date.now();
  await store.trees.update(tree);

  // If cross-tree, also remove from the other tree
  const otherTreeId =
    link.from.tree === treeId ? link.to.tree : link.from.tree;
  if (otherTreeId !== treeId) {
    const otherTree = await store.trees.get(otherTreeId);
    if (otherTree) {
      otherTree.crossLinks = otherTree.crossLinks.filter(
        (l) => l.id !== linkId,
      );
      otherTree.meta.updated = Date.now();
      await store.trees.update(otherTree);
    }
  }
}

export interface CrossLinkWithDirection extends CrossLink {
  direction: 'outgoing' | 'incoming';
  linkedTreeId: TreeId;
  linkedNodeId: NodeId;
}

export async function getCrossLinksForNode(
  treeId: TreeId,
  nodeId: NodeId,
): Promise<CrossLinkWithDirection[]> {
  const store = getStore();
  const results: CrossLinkWithDirection[] = [];
  const seen = new Set<string>();

  // Scan all trees for links involving this node
  const treeMetas = await store.trees.list();
  for (const meta of treeMetas) {
    const tree = await store.trees.get(meta.id);
    if (!tree) continue;

    for (const link of tree.crossLinks) {
      if (seen.has(link.id)) continue;

      const isFrom =
        link.from.tree === treeId && link.from.node === nodeId;
      const isTo = link.to.tree === treeId && link.to.node === nodeId;

      if (isFrom) {
        seen.add(link.id);
        results.push({
          ...link,
          direction: 'outgoing',
          linkedTreeId: link.to.tree,
          linkedNodeId: link.to.node,
        });
      } else if (isTo) {
        seen.add(link.id);
        results.push({
          ...link,
          direction: 'incoming',
          linkedTreeId: link.from.tree,
          linkedNodeId: link.from.node,
        });
      }
    }
  }

  return results;
}

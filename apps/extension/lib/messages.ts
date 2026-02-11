import type {
  Tree,
  TreeMeta,
  TreeId,
  NodeId,
  Node,
  TreeVisibility,
  SnipData,
  SearchResult,
  CrossLink,
  TextRange,
  Address,
  Follow,
  CachedTree,
} from '@kt/core';
import type { CaptureResult, CaptureContext } from '../lib/capture/types';

export interface CaptureReadyData {
  captureResult: CaptureResult;
  snipData: SnipData;
}

// --- Shared types for P2P ---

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

// --- Message Types ---

export type MessageType =
  // Tree ops
  | 'TREE_LIST'
  | 'TREE_GET'
  | 'TREE_CREATE'
  | 'TREE_RENAME'
  | 'TREE_DELETE'
  // Node ops
  | 'NODE_GET'
  | 'NODES_BY_TREE'
  | 'NODE_CREATE_BRANCH'
  | 'NODE_CREATE_SNIP'
  | 'NODE_RENAME'
  | 'NODE_DELETE'
  | 'NODE_MOVE'
  | 'NODE_UPDATE_NOTE'
  // Capture
  | 'CAPTURE_SELECTION'
  | 'CAPTURE_IMAGE'
  | 'CAPTURE_PAGE'
  | 'CAPTURE_READY'
  | 'SAVE_SNIP'
  | 'GET_CONTEXT'
  // Search
  | 'SEARCH'
  // Blobs
  | 'BLOB_GET'
  // Identity
  | 'IDENTITY_STATUS'
  | 'IDENTITY_SETUP'
  | 'IDENTITY_UNLOCK'
  // CrossLinks
  | 'CROSSLINK_CREATE'
  | 'CROSSLINK_DELETE'
  | 'CROSSLINKS_FOR_NODE'
  // Notifications
  | 'TREE_CHANGED'
  | 'SHOW_TOAST'
  // Phase 2: P2P
  | 'P2P_CONNECT'
  | 'P2P_PUBLISH_TREE'
  | 'P2P_PUBLISH_FOREST'
  | 'P2P_RESOLVE_TREE'
  | 'P2P_RESOLVE_FOREST'
  | 'P2P_REPUBLISH_ALL'
  | 'P2P_SEED_STATUS'
  | 'P2P_STOP_SEEDING'
  | 'P2P_PUBLISH_NOW'
  // Phase 2: Follows
  | 'FOLLOW_ADD'
  | 'FOLLOW_REMOVE'
  | 'FOLLOW_LIST'
  | 'FOLLOW_CHECK_UPDATES'
  // Phase 2: Tree visibility
  | 'TREE_SET_VISIBILITY'
  // Phase 2: Cached trees
  | 'CACHED_TREE_GET'
  | 'CACHED_TREES_LIST'
  // Phase 2: Push notifications
  | 'P2P_UPDATE_RECEIVED'
  | 'FOLLOW_CHANGED'
  // Debug
  | 'DEBUG_GET_LOGS'
  | 'DEBUG_COLLECT_OFFSCREEN_LOGS'
  | 'DEBUG_CLEAR_LOGS';

// --- Request/Response Map ---

export interface MessageMap {
  TREE_LIST: { req: Record<string, never>; res: TreeMeta[] };
  TREE_GET: { req: { treeId: TreeId }; res: Tree | null };
  TREE_CREATE: {
    req: { name: string; icon?: string; visibility?: TreeVisibility };
    res: Tree;
  };
  TREE_RENAME: { req: { treeId: TreeId; name: string }; res: void };
  TREE_DELETE: { req: { treeId: TreeId }; res: void };
  NODE_GET: { req: { treeId: TreeId; nodeId: NodeId }; res: Node | null };
  NODES_BY_TREE: { req: { treeId: TreeId }; res: Node[] };
  NODE_CREATE_BRANCH: {
    req: { treeId: TreeId; parentId: NodeId; title: string };
    res: Node;
  };
  NODE_CREATE_SNIP: {
    req: {
      treeId: TreeId;
      parentId: NodeId;
      title: string;
      snipData: SnipData;
      note?: string;
    };
    res: Node;
  };
  NODE_RENAME: {
    req: { treeId: TreeId; nodeId: NodeId; title: string };
    res: void;
  };
  NODE_DELETE: { req: { treeId: TreeId; nodeId: NodeId }; res: void };
  NODE_MOVE: {
    req: {
      treeId: TreeId;
      nodeId: NodeId;
      newParentId: NodeId;
      index: number;
    };
    res: void;
  };
  NODE_UPDATE_NOTE: {
    req: { treeId: TreeId; nodeId: NodeId; note: string };
    res: void;
  };
  IDENTITY_STATUS: {
    req: Record<string, never>;
    res: { isSetUp: boolean; isUnlocked: boolean; address?: string };
  };
  IDENTITY_SETUP: {
    req: { passphrase: string };
    res: { mnemonic: string; address: string };
  };
  IDENTITY_UNLOCK: {
    req: { passphrase: string };
    res: { success: boolean };
  };
  CROSSLINK_CREATE: {
    req: {
      fromTreeId: TreeId;
      fromNodeId: NodeId;
      toTreeId: TreeId;
      toNodeId: NodeId;
      label?: string;
      textRange?: TextRange;
    };
    res: CrossLink;
  };
  CROSSLINK_DELETE: { req: { treeId: TreeId; linkId: string }; res: void };
  CROSSLINKS_FOR_NODE: {
    req: { treeId: TreeId; nodeId: NodeId };
    res: Array<
      CrossLink & {
        direction: 'outgoing' | 'incoming';
        linkedTreeId: TreeId;
        linkedNodeId: NodeId;
      }
    >;
  };
  SEARCH: { req: { query: string; limit?: number }; res: SearchResult[] };
  BLOB_GET: {
    req: { hash: string };
    res: { base64: string; mimeType: string } | null;
  };
  CAPTURE_SELECTION: { req: Record<string, never>; res: CaptureResult | null };
  CAPTURE_IMAGE: { req: { src: string; alt?: string }; res: CaptureResult };
  CAPTURE_PAGE: { req: Record<string, never>; res: CaptureResult };
  CAPTURE_READY: { req: CaptureReadyData; res: void };
  SAVE_SNIP: {
    req: {
      treeId: TreeId;
      parentId: NodeId;
      title: string;
      snipData: SnipData;
      note?: string;
      searchText?: string;
      linkToTreeId?: TreeId;
      linkToNodeId?: NodeId;
    };
    res: Node;
  };
  GET_CONTEXT: { req: Record<string, never>; res: CaptureContext };
  TREE_CHANGED: { req: { treeId: TreeId }; res: void };
  SHOW_TOAST: { req: { title: string; error?: boolean }; res: void };

  // Phase 2: P2P
  P2P_CONNECT: { req: { relays?: string[] }; res: void };
  P2P_PUBLISH_TREE: { req: { treeId: TreeId }; res: { infoHash: string; seq: number } };
  P2P_PUBLISH_FOREST: { req: Record<string, never>; res: { infoHash: string; seq: number } };
  P2P_RESOLVE_TREE: {
    req: { ownerAddress: Address; treeId: TreeId; infoHash?: string };
    res: ResolveResult | null;
  };
  P2P_RESOLVE_FOREST: {
    req: { ownerAddress: Address };
    res: { forest: import('@kt/core').Forest; seq: number } | null;
  };
  P2P_REPUBLISH_ALL: { req: Record<string, never>; res: void };
  P2P_SEED_STATUS: {
    req: Record<string, never>;
    res: { connected: boolean; seeds: SeedingInfo[] };
  };
  P2P_STOP_SEEDING: { req: { treeId: TreeId }; res: void };
  P2P_PUBLISH_NOW: { req: { treeId: TreeId }; res: { infoHash: string; seq: number } };

  // Phase 2: Follows
  FOLLOW_ADD: { req: { address: Address; displayName?: string }; res: Follow };
  FOLLOW_REMOVE: { req: { address: Address }; res: void };
  FOLLOW_LIST: { req: Record<string, never>; res: Follow[] };
  FOLLOW_CHECK_UPDATES: { req: Record<string, never>; res: void };

  // Phase 2: Tree visibility
  TREE_SET_VISIBILITY: {
    req: { treeId: TreeId; visibility: TreeVisibility };
    res: void;
  };

  // Phase 2: Cached trees
  CACHED_TREE_GET: {
    req: { ownerAddress: Address; treeId: TreeId };
    res: { meta: CachedTree; tree: Tree } | null;
  };
  CACHED_TREES_LIST: {
    req: { ownerAddress?: Address };
    res: CachedTree[];
  };

  // Push notifications (fire-and-forget, no response expected)
  P2P_UPDATE_RECEIVED: { req: { address: Address; treeId: TreeId }; res: void };
  FOLLOW_CHANGED: { req: Record<string, never>; res: void };

  // Debug
  DEBUG_GET_LOGS: {
    req: Record<string, never>;
    res: import('./debug/types').DebugCollectResponse;
  };
  DEBUG_COLLECT_OFFSCREEN_LOGS: {
    req: Record<string, never>;
    res: import('./debug/types').DebugCollectResponse;
  };
  DEBUG_CLEAR_LOGS: { req: Record<string, never>; res: void };
}

// --- Wire format ---

export interface Message<T extends MessageType = MessageType> {
  type: T;
  data: MessageMap[T]['req'];
}

export interface MessageResponse<T extends MessageType = MessageType> {
  ok: boolean;
  data?: MessageMap[T]['res'];
  error?: string;
}

// --- Helper for sidepanel to send typed messages ---

export async function sendMessage<T extends MessageType>(
  type: T,
  data: MessageMap[T]['req'],
): Promise<MessageMap[T]['res']> {
  const response = (await browser.runtime.sendMessage({
    type,
    data,
  })) as MessageResponse<T> | undefined;
  if (!response) {
    throw new Error(`No response from background for ${type} — service worker may have crashed`);
  }
  if (!response.ok) {
    throw new Error(response.error || 'Unknown error');
  }
  return response.data!;
}

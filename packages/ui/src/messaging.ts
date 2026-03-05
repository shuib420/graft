// Abstract messaging layer for @kt/ui components.
// Platform implementations (extension, Tauri) provide a concrete sendMessage
// function via Preact context. Components call useSendMessage() to access it.

import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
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
  Forest,
} from '@kt/core';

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

// --- Capture types (subset needed by UI) ---

export interface CaptureContext {
  url: string;
  title: string;
  domain: string;
  selection?: {
    text: string;
    html: string;
  };
  targetElement?: {
    tagName: string;
    src?: string;
    alt?: string;
    naturalWidth?: number;
    naturalHeight?: number;
  };
}

export interface CaptureResult {
  contentType: string;
  title: string;
  source: {
    url: string;
    domain: string;
    capturedAt: number;
    pageTitle: string;
    author?: string;
    publishedAt?: number;
  };
  content: string;
  cleanText: string;
  anchor?: {
    selector: string;
    textBefore: string;
    textAfter: string;
    scrollY?: number;
  };
  imageUrl?: string;
}

export interface CaptureReadyData {
  captureResult: CaptureResult;
  snipData: SnipData;
}

// --- Debug types ---

export interface DebugLogEntry {
  id: number;
  ts: number;
  source: 'background' | 'offscreen' | 'sidepanel';
  level: 'log' | 'warn' | 'error';
  tag: string;
  message: string;
}

export interface DebugMessageEntry {
  id: number;
  ts: number;
  direction: string;
  messageType: string;
  dataSummary: string;
  durationMs: number | null;
  success: boolean | null;
  error?: string;
  responseSummary?: string;
}

export interface DebugCollectResponse {
  logs: DebugLogEntry[];
  messages: DebugMessageEntry[];
}

export const POLL_INTERVAL_MS = 1000;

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
  | 'BLOB_PUT'
  // Files
  | 'FILE_STORE'
  | 'FILE_READ'
  | 'FILE_IMPORT'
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
  // Push notifications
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
  BLOB_PUT: {
    req: { base64: string; mimeType: string };
    res: { sha256: string };
  };
  FILE_STORE: {
    req: { base64: string; mimeType: string; extension?: string };
    res: { path: string; sha256: string; size: number };
  };
  FILE_READ: {
    req: { path: string };
    res: { base64: string; mimeType: string };
  };
  FILE_IMPORT: {
    req: { sourcePath: string; mimeType: string };
    res: { sha256: string; size: number };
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
    res: { forest: Forest; seq: number } | null;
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

  // Push notifications
  P2P_UPDATE_RECEIVED: { req: { address: Address; treeId: TreeId }; res: void };
  FOLLOW_CHANGED: { req: Record<string, never>; res: void };

  // Debug
  DEBUG_GET_LOGS: {
    req: Record<string, never>;
    res: DebugCollectResponse;
  };
  DEBUG_COLLECT_OFFSCREEN_LOGS: {
    req: Record<string, never>;
    res: DebugCollectResponse;
  };
  DEBUG_CLEAR_LOGS: { req: Record<string, never>; res: void };
}

// --- SendMessage function type ---

export type SendMessageFn = <T extends MessageType>(
  type: T,
  data: MessageMap[T]['req'],
) => Promise<MessageMap[T]['res']>;

// --- Event listener types ---

export type MessageListener = (message: { type: string; data?: unknown }) => void;

export interface PlatformEvents {
  addMessageListener(listener: MessageListener): void;
  removeMessageListener(listener: MessageListener): void;
  /** Fire-and-forget message (e.g. TREE_CHANGED notification) */
  fireMessage?(message: { type: string; data?: unknown }): void;
}

// --- Context ---

export interface MessagingContext {
  sendMessage: SendMessageFn;
  events: PlatformEvents;
}

export const MessagingCtx = createContext<MessagingContext | null>(null);

export function useSendMessage(): SendMessageFn {
  const ctx = useContext(MessagingCtx);
  if (!ctx) throw new Error('MessagingCtx not provided — wrap your app in <MessagingCtx.Provider>');
  return ctx.sendMessage;
}

export function usePlatformEvents(): PlatformEvents {
  const ctx = useContext(MessagingCtx);
  if (!ctx) throw new Error('MessagingCtx not provided — wrap your app in <MessagingCtx.Provider>');
  return ctx.events;
}

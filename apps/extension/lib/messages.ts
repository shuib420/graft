import type {
  Tree,
  TreeMeta,
  TreeId,
  NodeId,
  Node,
  TreeVisibility,
  SnipData,
  SearchResult,
} from '@kt/core';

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
  | 'GET_CONTEXT'
  // Search
  | 'SEARCH';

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
  SEARCH: { req: { query: string; limit?: number }; res: SearchResult[] };
  CAPTURE_SELECTION: { req: Record<string, never>; res: unknown };
  CAPTURE_IMAGE: { req: { src: string; alt?: string }; res: unknown };
  CAPTURE_PAGE: { req: Record<string, never>; res: unknown };
  GET_CONTEXT: { req: Record<string, never>; res: unknown };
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
  })) as MessageResponse<T>;
  if (!response.ok) {
    throw new Error(response.error || 'Unknown error');
  }
  return response.data!;
}

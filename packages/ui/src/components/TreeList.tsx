import { useState, useEffect, useRef, useCallback } from 'preact/hooks';
import type { TreeId, TreeMeta, NodeId, Node, SearchResult } from '@kt/core';
import { useSendMessage, usePlatformEvents } from '../messaging';
import type { SeedingInfo } from '../messaging';
import { CreateTreeDialog } from './CreateTreeDialog';

const TRACKERS = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.webtorrent.dev',
];

function buildMagnetURI(infoHash: string): string {
  const params = [`xt=urn:btih:${infoHash}`];
  for (const tr of TRACKERS) {
    params.push(`tr=${encodeURIComponent(tr)}`);
  }
  return `magnet:?${params.join('&')}`;
}

// --- Helpers ---

function timeAgo(timestamp: number): string {
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

const contentTypeIcons: Record<string, string> = {
  text: '\u{1F4C4}',
  image: '\u{1F5BC}\uFE0F',
  video: '\u{1F3A5}',
  audio: '\u{1F3B5}',
  pdf: '\u{1F4C4}',
  code: '\u{1F4BB}',
  social: '\u{1F4AC}',
  region: '\u{1F4F7}',
  file: '\u{1F4C1}',
  note: '\u{1F4DD}',
};

function getSnipIcon(node: Node): string {
  if (node.type === 'branch') return '\u{1F4C1}';
  return contentTypeIcons[node.snip?.contentType ?? 'text'] ?? '\u{1F4C4}';
}

// --- Types ---

interface TreeListProps {
  onSelectNode: (treeId: TreeId, nodeId: NodeId) => void;
  onAddContent?: () => void;
}

/** Tracks which trees/branches are expanded, and caches loaded nodes per tree */
interface TreeNodesCache {
  nodes: Node[];
  nodeMap: Map<NodeId, Node>;
}

// --- Component ---

export function TreeList({ onSelectNode, onAddContent }: TreeListProps) {
  const sendMessage = useSendMessage();
  const events = usePlatformEvents();
  const [trees, setTrees] = useState<TreeMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [seedingMap, setSeedingMap] = useState<Map<string, SeedingInfo>>(new Map());
  const [copiedMagnet, setCopiedMagnet] = useState<string | null>(null);
  const [publishing, setPublishing] = useState<string | null>(null);

  // Expanded state: set of "treeId" for expanded trees, "treeId:nodeId" for expanded branches
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // Cache of loaded nodes per tree
  const [nodesCache, setNodesCache] = useState<Map<TreeId, TreeNodesCache>>(new Map());

  // Loading state per tree (while fetching nodes)
  const [loadingTrees, setLoadingTrees] = useState<Set<TreeId>>(new Set());

  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keyboard navigation
  const treeViewRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    loadTrees();
    pollSeeding();
    const interval = setInterval(pollSeeding, 10_000);
    return () => clearInterval(interval);
  }, []);

  async function pollSeeding() {
    try {
      const result = await sendMessage('P2P_SEED_STATUS', {});
      const map = new Map<string, SeedingInfo>();
      for (const s of result.seeds) {
        map.set(s.treeId, s);
      }
      setSeedingMap(map);
    } catch {
      // Offscreen may not be ready yet
    }
  }

  async function copyMagnet(treeId: TreeId) {
    const seed = seedingMap.get(treeId);
    if (!seed) return;
    const magnet = buildMagnetURI(seed.infoHash);
    try {
      await navigator.clipboard.writeText(magnet);
      setCopiedMagnet(treeId);
      setTimeout(() => setCopiedMagnet(null), 2000);
    } catch {
      // Fallback: show in console
      console.log('[TreeList] Magnet URI:', magnet);
    }
  }

  async function publishTreeNow(treeId: TreeId) {
    setPublishing(treeId);
    try {
      const result = await sendMessage('P2P_PUBLISH_NOW', { treeId });
      console.log(`[TreeList] Published: infoHash=${result.infoHash} seq=${result.seq}`);
      await pollSeeding();
    } catch (err) {
      console.error('[TreeList] Publish failed:', err);
    } finally {
      setPublishing(null);
    }
  }

  // Listen for TREE_CHANGED notifications from background (after captures)
  useEffect(() => {
    function onMessage(message: { type: string; data?: unknown }) {
      const data = message.data as { treeId?: TreeId } | undefined;
      if (message.type === 'TREE_CHANGED' && data?.treeId) {
        const changedTreeId = data.treeId;
        // Invalidate cached nodes for this tree
        setNodesCache((prev) => {
          const next = new Map(prev);
          next.delete(changedTreeId);
          return next;
        });
        loadTrees();
        // If this tree is currently expanded, reload its nodes
        if (expanded.has(changedTreeId)) {
          sendMessage('NODES_BY_TREE', { treeId: changedTreeId })
            .then((nodes) => {
              const nodeMap = new Map<NodeId, Node>();
              for (const node of nodes) {
                nodeMap.set(node.id, node);
              }
              setNodesCache((prev) => {
                const next = new Map(prev);
                next.set(changedTreeId, { nodes, nodeMap });
                return next;
              });
            })
            .catch((err) => console.error('Failed to reload tree nodes:', err));
        }
      }
    }

    events.addMessageListener(onMessage);
    return () => {
      events.removeMessageListener(onMessage);
    };
  }, [expanded, events, sendMessage]);

  async function loadTrees() {
    try {
      const result = await sendMessage('TREE_LIST', {});
      setTrees(result);
    } catch (err) {
      console.error('Failed to load trees:', err);
    } finally {
      setLoading(false);
    }
  }

  const loadTreeNodes = useCallback(async (treeId: TreeId) => {
    if (nodesCache.has(treeId)) return;

    setLoadingTrees((prev) => new Set(prev).add(treeId));
    try {
      const nodes = await sendMessage('NODES_BY_TREE', { treeId });
      const nodeMap = new Map<NodeId, Node>();
      for (const node of nodes) {
        nodeMap.set(node.id, node);
      }
      setNodesCache((prev) => {
        const next = new Map(prev);
        next.set(treeId, { nodes, nodeMap });
        return next;
      });
    } catch (err) {
      console.error('Failed to load tree nodes:', err);
    } finally {
      setLoadingTrees((prev) => {
        const next = new Set(prev);
        next.delete(treeId);
        return next;
      });
    }
  }, [nodesCache, sendMessage]);

  function toggleExpanded(key: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  async function handleTreeToggle(treeId: TreeId) {
    const key = treeId;
    if (!expanded.has(key)) {
      // Expanding: load nodes if not cached
      await loadTreeNodes(treeId);
    }
    toggleExpanded(key);
  }

  function handleBranchToggle(treeId: TreeId, nodeId: NodeId) {
    toggleExpanded(`${treeId}:${nodeId}`);
  }

  function handleSearchInput(value: string) {
    setSearchQuery(value);
    if (searchTimeout.current) {
      clearTimeout(searchTimeout.current);
    }
    if (!value.trim()) {
      setSearchResults(null);
      return;
    }
    searchTimeout.current = setTimeout(async () => {
      try {
        const results = await sendMessage('SEARCH', {
          query: value,
          limit: 20,
        });
        setSearchResults(results);
      } catch (err) {
        console.error('Search failed:', err);
        setSearchResults([]);
      }
    }, 200);
  }

  function handleTreeViewKeyDown(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    if (!target.classList.contains('tree-item')) return;

    const items = treeViewRef.current?.querySelectorAll('.tree-item');
    if (!items) return;

    const itemsArray = Array.from(items) as HTMLElement[];
    const currentIndex = itemsArray.indexOf(target);

    switch (e.key) {
      case 'ArrowDown': {
        e.preventDefault();
        const next = itemsArray[currentIndex + 1];
        if (next) next.focus();
        break;
      }
      case 'ArrowUp': {
        e.preventDefault();
        const prev = itemsArray[currentIndex - 1];
        if (prev) prev.focus();
        break;
      }
      case 'Enter':
      case ' ': {
        e.preventDefault();
        target.click();
        break;
      }
    }
  }

  // --- Render helpers ---

  function renderNodeChildren(
    treeId: TreeId,
    parentNode: Node,
    cache: TreeNodesCache,
  ) {
    const isExpanded = expanded.has(`${treeId}:${parentNode.id}`);
    if (!isExpanded) return null;

    const childNodes = parentNode.children
      .map((id) => cache.nodeMap.get(id))
      .filter((n): n is Node => n !== undefined);

    if (childNodes.length === 0) return null;

    return (
      <ul class="tree-group" role="group">
        {childNodes.map((child) => renderNode(treeId, child, cache))}
      </ul>
    );
  }

  function renderNode(treeId: TreeId, node: Node, cache: TreeNodesCache) {
    const isBranch = node.type === 'branch';
    const hasChildren = isBranch && node.children.length > 0;
    const branchKey = `${treeId}:${node.id}`;
    const isExpanded = expanded.has(branchKey);

    return (
      <li key={node.id} role="treeitem" aria-expanded={isBranch ? isExpanded : undefined}>
        <div
          class="tree-item"
          tabIndex={0}
          onClick={() => {
            if (isBranch) {
              handleBranchToggle(treeId, node.id);
            } else {
              onSelectNode(treeId, node.id);
            }
          }}
        >
          <span
            class={`tree-item-toggle${isExpanded ? ' expanded' : ''}${!hasChildren ? ' hidden' : ''}`}
            onClick={(e: Event) => {
              if (hasChildren) {
                e.stopPropagation();
                handleBranchToggle(treeId, node.id);
              }
            }}
            aria-hidden="true"
          >
            {'\u25B6'}
          </span>
          <span class="tree-item-icon">
            {getSnipIcon(node)}
          </span>
          <span class={`tree-item-label${isBranch ? ' branch' : ''}`}>
            {node.title}
          </span>
          {isBranch ? (
            <span class="tree-item-badge">
              {node.children.length}
            </span>
          ) : (
            <span class="tree-item-meta">
              {node.snip?.source.domain
                ? `${node.snip.source.domain} \u00B7 `
                : ''}
              {timeAgo(node.updated)}
            </span>
          )}
        </div>
        {isBranch && renderNodeChildren(treeId, node, cache)}
      </li>
    );
  }

  function renderTreeItem(tree: TreeMeta) {
    const treeKey = tree.id;
    const isExpanded = expanded.has(treeKey);
    const isLoading = loadingTrees.has(tree.id);
    const cache = nodesCache.get(tree.id);

    // Find root node children when expanded
    let rootChildren: Node[] = [];
    let rootNodeId: NodeId | null = null;
    if (isExpanded && cache) {
      // Find the root node (parentId === null)
      for (const node of cache.nodes) {
        if (node.parentId === null) {
          rootNodeId = node.id;
          break;
        }
      }
      if (rootNodeId) {
        const rootNode = cache.nodeMap.get(rootNodeId);
        if (rootNode) {
          rootChildren = rootNode.children
            .map((id) => cache.nodeMap.get(id))
            .filter((n): n is Node => n !== undefined);
        }
      }
    }

    return (
      <li key={tree.id} role="treeitem" aria-expanded={isExpanded}>
        <div
          class="tree-item"
          tabIndex={0}
          onClick={() => handleTreeToggle(tree.id)}
        >
          <span
            class={`tree-item-toggle${isExpanded ? ' expanded' : ''}`}
            onClick={(e: Event) => {
              e.stopPropagation();
              handleTreeToggle(tree.id);
            }}
            aria-hidden="true"
          >
            {'\u25B6'}
          </span>
          <span class="tree-item-icon">
            {tree.icon || '\u{1F4C1}'}
          </span>
          <span class="tree-item-label branch">
            {tree.name}
          </span>
          <button
            class="btn btn-icon visibility-toggle"
            title={tree.visibility === 'public' ? 'Public (click to make private)' : 'Private (click to make public)'}
            onClick={(e: Event) => {
              e.stopPropagation();
              const newVis = tree.visibility === 'public' ? 'private' : 'public';
              sendMessage('TREE_SET_VISIBILITY', { treeId: tree.id, visibility: newVis })
                .then(() => {
                  loadTrees();
                  pollSeeding();
                })
                .catch((err) => console.error('Failed to set visibility:', err));
            }}
          >
            {tree.visibility === 'public' ? '\u{1F310}' : '\u{1F512}'}
          </button>
          {tree.visibility === 'public' && (
            seedingMap.has(tree.id) ? (
              <button
                class="btn btn-icon magnet-copy"
                title={copiedMagnet === tree.id
                  ? 'Copied!'
                  : `Copy magnet URI (${seedingMap.get(tree.id)!.numPeers} peers)`}
                onClick={(e: Event) => {
                  e.stopPropagation();
                  copyMagnet(tree.id);
                }}
              >
                {copiedMagnet === tree.id ? '\u2713' : '\u{1F9F2}'}
              </button>
            ) : (
              <button
                class="btn btn-icon magnet-copy"
                title="Publish now"
                disabled={publishing === tree.id}
                onClick={(e: Event) => {
                  e.stopPropagation();
                  publishTreeNow(tree.id);
                }}
              >
                {publishing === tree.id ? '\u23F3' : '\u{1F4E4}'}
              </button>
            )
          )}
          <span class="tree-item-badge">
            {tree.snipCount}
          </span>
        </div>
        {isExpanded && (
          <ul class="tree-group" role="group">
            {isLoading ? (
              <li>
                <div class="tree-item">
                  <span class="tree-item-toggle hidden">{'\u25B6'}</span>
                  <span class="tree-item-label">Loading...</span>
                </div>
              </li>
            ) : rootChildren.length === 0 ? (
              <li>
                <div class="tree-item">
                  <span class="tree-item-toggle hidden">{'\u25B6'}</span>
                  <span class="tree-item-meta">Empty tree</span>
                </div>
              </li>
            ) : (
              rootChildren.map((node) => renderNode(tree.id, node, cache!))
            )}
          </ul>
        )}
      </li>
    );
  }

  function renderSearchResults() {
    if (!searchResults) return null;

    if (searchResults.length === 0) {
      return (
        <div class="empty-state">
          <div class="empty-state-title">No results for "{searchQuery}"</div>
          <div class="empty-state-text">Try different keywords</div>
        </div>
      );
    }

    return (
      <div class="panel-content">
        <div class="tree-section">Results</div>
        <ul class="tree-view" role="list">
          {searchResults.map((result) => (
            <li key={`${result.treeId}-${result.nodeId}`}>
              <div
                class="tree-item"
                tabIndex={0}
                onClick={() => onSelectNode(result.treeId, result.nodeId)}
              >
                <span class="tree-item-toggle hidden">{'\u25B6'}</span>
                <span class="tree-item-icon">{contentTypeIcons[result.contentType ?? 'text'] ?? '\u{1F4C4}'}</span>
                <span class="tree-item-label">{result.title}</span>
              </div>
              {result.snippet && (
                <div class="tree-item-meta" role="note">
                  {result.snippet}
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  // --- Main render ---

  return (
    <div class="panel">
      {/* Create tree modal overlay */}
      {showCreate && (
        <CreateTreeDialog
          onCreated={() => {
            setShowCreate(false);
            loadTrees();
          }}
          onCancel={() => setShowCreate(false)}
        />
      )}
      {/* Header */}
      <div class="panel-header">
        <div class="header-row">
          <h1 class="header-title">Knowledge Tree</h1>
          {onAddContent && (
            <button
              class="btn btn-primary btn-sm"
              onClick={onAddContent}
              title="Add content"
            >
              + Add
            </button>
          )}
          <button
            class="btn btn-ghost btn-sm"
            onClick={() => setShowCreate(true)}
            title="Create new tree"
          >
            + New Tree
          </button>
        </div>

        {/* Search bar */}
        <div class="search-box">
          <span class="search-icon">{'\u{1F50D}'}</span>
          <input
            type="text"
            class="search-input"
            placeholder="Search trees and snips..."
            value={searchQuery}
            onInput={(e) =>
              handleSearchInput((e.target as HTMLInputElement).value)
            }
          />
        </div>
      </div>

      {/* Content area */}
      {searchResults !== null ? (
        renderSearchResults()
      ) : loading ? (
        <div class="empty-state">
          <div class="empty-state-text">Loading...</div>
        </div>
      ) : trees.length === 0 ? (
        <div class="panel-content">
          <div class="empty-state">
            <div class="empty-state-icon">{'\u{1F333}'}</div>
            <div class="empty-state-title">No trees yet</div>
            <div class="empty-state-text">
              Create your first tree to start organizing your knowledge.
            </div>
            <button
              class="btn btn-primary"
              onClick={() => setShowCreate(true)}
            >
              + Create Tree
            </button>
          </div>
        </div>
      ) : (
        <div class="panel-content">
          {(() => {
            const publicTrees = trees.filter((t) => t.visibility === 'public');
            const privateTrees = trees.filter((t) => t.visibility !== 'public');
            return (
              <>
                {publicTrees.length > 0 && (
                  <>
                    <div class="tree-section flex-row" style="justify-content: space-between;">
                      <span>{'\u{1F310}'} PUBLIC TREES</span>
                      <span class="tree-section-hint">shared via DHT</span>
                    </div>
                    <ul
                      class="tree-view"
                      role="tree"
                      ref={treeViewRef}
                      onKeyDown={handleTreeViewKeyDown}
                    >
                      {publicTrees.map((tree) => renderTreeItem(tree))}
                    </ul>
                  </>
                )}
                {privateTrees.length > 0 && (
                  <>
                    <div class="tree-section flex-row" style="justify-content: space-between;">
                      <span>{'\u{1F512}'} PRIVATE TREES</span>
                      <span class="tree-section-hint">encrypted locally</span>
                    </div>
                    <ul
                      class="tree-view"
                      role="tree"
                      {...(publicTrees.length === 0 ? { ref: treeViewRef } : {})}
                      onKeyDown={handleTreeViewKeyDown}
                    >
                      {privateTrees.map((tree) => renderTreeItem(tree))}
                    </ul>
                  </>
                )}
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
}

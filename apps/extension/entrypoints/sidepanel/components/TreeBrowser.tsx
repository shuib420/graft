import { h } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import type { TreeId, NodeId, Node, Tree } from '@kt/core';
import { sendMessage } from '../../../lib/messages';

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
  text: '\uD83D\uDCC4',
  image: '\uD83D\uDDBC\uFE0F',
  video: '\uD83C\uDFA5',
  audio: '\uD83C\uDFB5',
  pdf: '\uD83D\uDCC4',
  code: '\uD83D\uDCBB',
  social: '\uD83D\uDCAC',
  region: '\uD83D\uDCF7',
  file: '\uD83D\uDCC1',
  note: '\uD83D\uDCDD',
};

interface TreeBrowserProps {
  treeId: TreeId;
  onBack: () => void;
  onSelectNode: (nodeId: NodeId) => void;
}

export function TreeBrowser({ treeId, onBack, onSelectNode }: TreeBrowserProps) {
  const [tree, setTree] = useState<Tree | null>(null);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [currentParentId, setCurrentParentId] = useState<NodeId | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');

  // Build a lookup map from node id to node
  const nodeMap = new Map<NodeId, Node>();
  for (const node of nodes) {
    nodeMap.set(node.id, node);
  }

  useEffect(() => {
    loadData();
  }, [treeId]);

  async function loadData() {
    setLoading(true);
    try {
      const [treeResult, nodesResult] = await Promise.all([
        sendMessage('TREE_GET', { treeId }),
        sendMessage('NODES_BY_TREE', { treeId }),
      ]);
      setTree(treeResult);
      setNodes(nodesResult);
      if (treeResult) {
        setCurrentParentId(treeResult.rootNodeId);
      }
    } catch (err) {
      console.error('Failed to load tree:', err);
    } finally {
      setLoading(false);
    }
  }

  // Get children of current parent
  const currentNode = currentParentId ? nodeMap.get(currentParentId) : null;
  const children: Node[] = currentNode
    ? currentNode.children
        .map((id) => nodeMap.get(id))
        .filter((n): n is Node => n !== undefined)
    : [];

  // Build breadcrumb path from root to current node
  function getBreadcrumbs(): Node[] {
    const crumbs: Node[] = [];
    let nodeId = currentParentId;
    while (nodeId) {
      const node = nodeMap.get(nodeId);
      if (!node) break;
      crumbs.unshift(node);
      nodeId = node.parentId;
    }
    return crumbs;
  }

  const breadcrumbs = getBreadcrumbs();
  const isAtRoot = currentParentId === tree?.rootNodeId;

  function handleBack() {
    if (isAtRoot) {
      onBack();
    } else if (currentNode?.parentId) {
      setCurrentParentId(currentNode.parentId);
    }
  }

  function handleNodeClick(node: Node) {
    if (node.type === 'branch') {
      setCurrentParentId(node.id);
    } else {
      onSelectNode(node.id);
    }
  }

  async function handleCreateBranch() {
    const trimmed = newBranchName.trim();
    if (!trimmed || !currentParentId) return;

    setCreating(true);
    try {
      await sendMessage('NODE_CREATE_BRANCH', {
        treeId,
        parentId: currentParentId,
        title: trimmed,
      });
      setNewBranchName('');
      await loadData();
    } catch (err) {
      console.error('Failed to create branch:', err);
    } finally {
      setCreating(false);
    }
  }

  if (loading) {
    return (
      <div
        style={{
          padding: '16px',
          textAlign: 'center',
          color: '#9ca3af',
          fontSize: '13px',
        }}
      >
        Loading...
      </div>
    );
  }

  if (!tree) {
    return (
      <div style={{ padding: '16px' }}>
        <button
          onClick={onBack}
          style={{
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            fontSize: '13px',
            color: '#6b7280',
            padding: '4px 0',
          }}
        >
          &larr; Back
        </button>
        <p style={{ color: '#ef4444', fontSize: '13px', marginTop: '12px' }}>
          Tree not found
        </p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Header */}
      <div
        style={{
          padding: '12px 16px',
          borderBottom: '1px solid #e5e7eb',
          flexShrink: 0,
        }}
      >
        <div
          style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
        >
          <button
            onClick={handleBack}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              fontSize: '14px',
              color: '#6b7280',
              padding: '4px',
              lineHeight: 1,
            }}
            title={isAtRoot ? 'Back to trees' : 'Go up'}
          >
            &larr;
          </button>
          <span
            style={{
              fontSize: '15px',
              fontWeight: 600,
              color: '#111827',
              flex: 1,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {tree.meta.icon ? `${tree.meta.icon} ` : ''}
            {tree.meta.name}
          </span>
        </div>

        {/* Breadcrumbs */}
        {breadcrumbs.length > 1 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              marginTop: '6px',
              fontSize: '12px',
              color: '#9ca3af',
              overflow: 'hidden',
            }}
          >
            {breadcrumbs.map((crumb, i) => (
              <span key={crumb.id} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                {i > 0 && <span>&rsaquo;</span>}
                <span
                  onClick={() => setCurrentParentId(crumb.id)}
                  style={{
                    cursor: 'pointer',
                    color: i === breadcrumbs.length - 1 ? '#374151' : '#9ca3af',
                    fontWeight: i === breadcrumbs.length - 1 ? 500 : 400,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {crumb.title}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Action buttons */}
      <div
        style={{
          padding: '8px 16px',
          display: 'flex',
          gap: '8px',
          borderBottom: '1px solid #f3f4f6',
          flexShrink: 0,
        }}
      >
        <div style={{ flex: 1, display: 'flex', gap: '6px' }}>
          <input
            type="text"
            placeholder="New branch name..."
            value={newBranchName}
            onInput={(e) =>
              setNewBranchName((e.target as HTMLInputElement).value)
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleCreateBranch();
              }
            }}
            disabled={creating}
            style={{
              flex: 1,
              padding: '6px 10px',
              border: '1px solid #d1d5db',
              borderRadius: '4px',
              fontSize: '12px',
              outline: 'none',
              minWidth: 0,
            }}
          />
          <button
            onClick={handleCreateBranch}
            disabled={creating || !newBranchName.trim()}
            style={{
              padding: '6px 10px',
              background:
                creating || !newBranchName.trim() ? '#e5e7eb' : '#111827',
              color:
                creating || !newBranchName.trim() ? '#9ca3af' : '#fff',
              border: 'none',
              borderRadius: '4px',
              cursor:
                creating || !newBranchName.trim() ? 'default' : 'pointer',
              fontSize: '12px',
              fontWeight: 500,
              whiteSpace: 'nowrap',
            }}
          >
            + Branch
          </button>
        </div>
      </div>

      {/* Node list */}
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {children.length === 0 ? (
          <div
            style={{
              textAlign: 'center',
              padding: '32px 16px',
              color: '#6b7280',
            }}
          >
            <p style={{ margin: '0 0 8px', fontSize: '14px', fontWeight: 500 }}>
              This branch is empty
            </p>
            <p style={{ margin: 0, fontSize: '13px' }}>
              Add a branch above, or capture content from any web page.
            </p>
          </div>
        ) : (
          children.map((node) => (
            <div
              key={node.id}
              onClick={() => handleNodeClick(node)}
              style={{
                padding: '10px 16px',
                cursor: 'pointer',
                borderBottom: '1px solid #f3f4f6',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLElement).style.background = '#f9fafb';
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLElement).style.background =
                  'transparent';
              }}
            >
              <span style={{ fontSize: '14px', flexShrink: 0 }}>
                {node.type === 'branch'
                  ? '\uD83D\uDCC1'
                  : contentTypeIcons[node.snip?.contentType ?? 'text'] ??
                    '\uD83D\uDCC4'}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: '13px',
                    fontWeight: 500,
                    color: '#111827',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {node.title}
                </div>
                <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '1px' }}>
                  {node.type === 'branch'
                    ? `${node.children.length} items`
                    : node.snip?.source.domain ?? ''}
                  {' \u00B7 '}
                  {timeAgo(node.updated)}
                </div>
              </div>
              {node.type === 'branch' && (
                <span
                  style={{ fontSize: '12px', color: '#d1d5db', flexShrink: 0 }}
                >
                  &rsaquo;
                </span>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

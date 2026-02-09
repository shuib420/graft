import { h } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import type { TreeId, NodeId, Node } from '@kt/core';
import { sendMessage } from '../../../lib/messages';

function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

interface BreadcrumbEntry {
  id: NodeId;
  title: string;
}

function buildBreadcrumbs(
  nodeId: NodeId,
  nodesMap: Map<NodeId, Node>,
): BreadcrumbEntry[] {
  const crumbs: BreadcrumbEntry[] = [];
  let currentId: NodeId | null = nodeId;

  while (currentId) {
    const node = nodesMap.get(currentId);
    if (!node) break;
    crumbs.unshift({ id: node.id, title: node.title });
    currentId = node.parentId;
  }

  return crumbs;
}

const contentTypeLabels: Record<string, string> = {
  text: 'Text',
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  pdf: 'PDF',
  code: 'Code',
  social: 'Social',
  region: 'Region',
  file: 'File',
  note: 'Note',
};

interface NodeDetailProps {
  treeId: TreeId;
  nodeId: NodeId;
  onBack: () => void;
}

export function NodeDetail({ treeId, nodeId, onBack }: NodeDetailProps) {
  const [node, setNode] = useState<Node | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState('');
  const [noteValue, setNoteValue] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbEntry[]>([]);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadNode();
  }, [treeId, nodeId]);

  async function loadNode() {
    setLoading(true);
    setShowDeleteConfirm(false);
    try {
      const [result, allNodes] = await Promise.all([
        sendMessage('NODE_GET', { treeId, nodeId }),
        sendMessage('NODES_BY_TREE', { treeId }),
      ]);

      setNode(result);
      if (result) {
        setTitleValue(result.title);
        setNoteValue(result.note ?? '');

        const nodesMap = new Map<NodeId, Node>();
        for (const n of allNodes) {
          nodesMap.set(n.id, n);
        }
        setBreadcrumbs(buildBreadcrumbs(result.id, nodesMap));
      }
    } catch (err) {
      console.error('Failed to load node:', err);
    } finally {
      setLoading(false);
    }
  }

  async function handleTitleBlur() {
    setEditingTitle(false);
    const trimmed = titleValue.trim();
    if (!trimmed || !node || trimmed === node.title) {
      if (node) setTitleValue(node.title);
      return;
    }

    try {
      await sendMessage('NODE_RENAME', {
        treeId,
        nodeId,
        title: trimmed,
      });
      setNode({ ...node, title: trimmed });
    } catch (err) {
      console.error('Failed to rename node:', err);
      setTitleValue(node.title);
    }
  }

  async function handleNoteBlur() {
    if (!node || noteValue === (node.note ?? '')) return;

    try {
      await sendMessage('NODE_UPDATE_NOTE', {
        treeId,
        nodeId,
        note: noteValue,
      });
      setNode({ ...node, note: noteValue });
    } catch (err) {
      console.error('Failed to update note:', err);
      setNoteValue(node.note ?? '');
    }
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      await sendMessage('NODE_DELETE', { treeId, nodeId });
      onBack();
    } catch (err) {
      console.error('Failed to delete node:', err);
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <div class="panel">
        <div class="empty-state">
          <span class="empty-state-text">Loading...</span>
        </div>
      </div>
    );
  }

  if (!node) {
    return (
      <div class="panel">
        <div class="panel-header">
          <button class="btn btn-ghost btn-sm" onClick={onBack}>
            &larr; Back
          </button>
        </div>
        <div class="empty-state">
          <span class="empty-state-title">Node not found</span>
          <span class="empty-state-text">
            This node may have been deleted.
          </span>
        </div>
      </div>
    );
  }

  const sourceUrl = node.snip?.source.url;
  const sourceDomain = node.snip?.source.domain;
  const capturedAt = node.snip?.source.capturedAt ?? node.created;
  const contentType = node.snip?.contentType;
  const pageTitle = node.snip?.source.pageTitle;

  return (
    <div class="panel">
      {/* Header with back button and breadcrumbs */}
      <div class="panel-header">
        <div class="flex-row gap-2">
          <button class="btn btn-ghost btn-sm flex-shrink-0" onClick={onBack}>
            &larr;
          </button>
          {breadcrumbs.length > 0 && (
            <nav class="breadcrumbs flex-1">
              {breadcrumbs.map((crumb, i) => {
                const isLast = i === breadcrumbs.length - 1;
                return (
                  <span key={crumb.id}>
                    {i > 0 && <span class="breadcrumb-sep">/</span>}
                    <span
                      class={`breadcrumb-item${isLast ? ' current' : ''}`}
                    >
                      {crumb.title}
                    </span>
                  </span>
                );
              })}
            </nav>
          )}
        </div>
      </div>

      {/* Scrollable content */}
      <div class="panel-content">
        <div class="flex-col gap-3" style="padding: var(--space-4);">
          {/* Editable title */}
          {editingTitle ? (
            <input
              ref={titleInputRef}
              type="text"
              class="input"
              value={titleValue}
              onInput={(e) =>
                setTitleValue((e.target as HTMLInputElement).value)
              }
              onBlur={handleTitleBlur}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  (e.target as HTMLInputElement).blur();
                }
                if (e.key === 'Escape') {
                  setTitleValue(node.title);
                  setEditingTitle(false);
                }
              }}
            />
          ) : (
            <h2
              class="header-title"
              onClick={() => {
                setEditingTitle(true);
                setTimeout(() => titleInputRef.current?.focus(), 0);
              }}
              title="Click to edit title"
            >
              {node.title}
            </h2>
          )}

          {/* Metadata bar */}
          <div class="flex-col gap-1">
            {sourceUrl && (
              <div class="meta-row">
                <span class="meta-icon">{'\uD83D\uDD17'}</span>
                <a
                  class="meta-link truncate"
                  href={sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {sourceDomain || sourceUrl}
                </a>
              </div>
            )}
            <div class="meta-row">
              <span class="meta-icon">{'\uD83D\uDCC5'}</span>
              <span>{formatDate(capturedAt)}</span>
              {contentType && (
                <span class="tag">
                  {contentTypeLabels[contentType] || contentType}
                </span>
              )}
            </div>
          </div>

          {/* Tags */}
          {node.tags && node.tags.length > 0 && (
            <div class="flex-row gap-1" style="flex-wrap: wrap;">
              {node.tags.map((tag) => (
                <span key={tag} class="tag">
                  #{tag}
                </span>
              ))}
            </div>
          )}

          <div class="divider" />

          {/* Content preview */}
          {node.snip && (
            <div class="card">
              <div class="card-content">
                {pageTitle && (
                  <p class="meta-row" style="margin-bottom: var(--space-2);">
                    From: {pageTitle}
                  </p>
                )}
                {contentType === 'image' ? (
                  <p class="meta-row">
                    [Image captured from {sourceDomain || 'page'}]
                  </p>
                ) : contentType === 'video' ? (
                  <p class="meta-row">
                    [Video from {sourceDomain || 'page'}]
                  </p>
                ) : contentType === 'audio' ? (
                  <p class="meta-row">
                    [Audio from {sourceDomain || 'page'}]
                  </p>
                ) : contentType === 'pdf' ? (
                  <p class="meta-row">
                    [PDF document from {sourceDomain || 'page'}]
                  </p>
                ) : contentType === 'code' ? (
                  <p class="meta-row">
                    [Code snippet from {sourceDomain || 'page'}]
                  </p>
                ) : contentType === 'text' || contentType === 'note' ? (
                  <p>
                    {node.snip.analysis?.summary ||
                      pageTitle ||
                      'Captured text content'}
                  </p>
                ) : (
                  <p>
                    {pageTitle || 'Captured content'}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Notes */}
          <div class="field-group">
            <label class="field-label">Notes</label>
            <textarea
              class="textarea"
              value={noteValue}
              onInput={(e) =>
                setNoteValue((e.target as HTMLTextAreaElement).value)
              }
              onBlur={handleNoteBlur}
              placeholder="Add a note..."
            />
          </div>

          <div class="divider" />

          {/* Delete section */}
          {showDeleteConfirm ? (
            <div class="inline-confirm">
              <span class="flex-1">
                Delete this snip? This can't be undone.
              </span>
              <button
                class="btn btn-ghost btn-sm"
                onClick={() => setShowDeleteConfirm(false)}
              >
                Cancel
              </button>
              <button
                class="btn btn-danger btn-sm"
                onClick={handleDelete}
                disabled={deleting}
              >
                {deleting ? 'Deleting...' : 'Yes, delete'}
              </button>
            </div>
          ) : (
            <button
              class="btn btn-danger"
              onClick={() => setShowDeleteConfirm(true)}
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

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
  const [deleting, setDeleting] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadNode();
  }, [treeId, nodeId]);

  async function loadNode() {
    setLoading(true);
    try {
      const result = await sendMessage('NODE_GET', { treeId, nodeId });
      setNode(result);
      if (result) {
        setTitleValue(result.title);
        setNoteValue(result.note ?? '');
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
    if (!window.confirm('Delete this snip? This cannot be undone.')) return;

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

  if (!node) {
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
          Node not found
        </p>
      </div>
    );
  }

  const sourceUrl = node.snip?.source.url;
  const sourceDomain = node.snip?.source.domain;
  const capturedAt = node.snip?.source.capturedAt ?? node.created;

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
      </div>

      {/* Content */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px' }}>
        {/* Title */}
        {editingTitle ? (
          <input
            ref={titleInputRef}
            type="text"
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
            style={{
              width: '100%',
              fontSize: '16px',
              fontWeight: 600,
              color: '#111827',
              border: '1px solid #3b82f6',
              borderRadius: '4px',
              padding: '4px 8px',
              outline: 'none',
              boxSizing: 'border-box',
              marginBottom: '8px',
            }}
          />
        ) : (
          <h2
            onClick={() => {
              setEditingTitle(true);
              setTimeout(() => titleInputRef.current?.focus(), 0);
            }}
            style={{
              margin: '0 0 8px',
              fontSize: '16px',
              fontWeight: 600,
              color: '#111827',
              cursor: 'pointer',
              padding: '4px 0',
            }}
            title="Click to edit title"
          >
            {node.title}
          </h2>
        )}

        {/* Metadata bar */}
        <div
          style={{
            borderBottom: '1px solid #f3f4f6',
            paddingBottom: '12px',
            marginBottom: '12px',
          }}
        >
          {sourceUrl && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                marginBottom: '4px',
              }}
            >
              <span style={{ fontSize: '12px', color: '#9ca3af' }}>
                {'\uD83D\uDD17'}
              </span>
              <a
                href={sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  fontSize: '13px',
                  color: '#3b82f6',
                  textDecoration: 'none',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {sourceDomain || sourceUrl}
              </a>
            </div>
          )}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <span style={{ fontSize: '12px', color: '#9ca3af' }}>
              {'\uD83D\uDCC5'}
            </span>
            <span style={{ fontSize: '13px', color: '#6b7280' }}>
              {formatDate(capturedAt)}
            </span>
            {node.snip?.contentType && (
              <span
                style={{
                  fontSize: '11px',
                  color: '#9ca3af',
                  background: '#f3f4f6',
                  padding: '2px 6px',
                  borderRadius: '4px',
                  marginLeft: '4px',
                }}
              >
                {node.snip.contentType}
              </span>
            )}
          </div>
        </div>

        {/* Tags */}
        {node.tags && node.tags.length > 0 && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '4px',
              marginBottom: '12px',
            }}
          >
            {node.tags.map((tag) => (
              <span
                key={tag}
                style={{
                  fontSize: '11px',
                  color: '#6b7280',
                  background: '#f3f4f6',
                  padding: '2px 8px',
                  borderRadius: '12px',
                }}
              >
                #{tag}
              </span>
            ))}
          </div>
        )}

        {/* Content preview */}
        {node.snip && (
          <div
            style={{
              background: '#f9fafb',
              border: '1px solid #e5e7eb',
              borderRadius: '6px',
              padding: '12px',
              marginBottom: '16px',
              fontSize: '13px',
              lineHeight: '1.6',
              color: '#374151',
              maxHeight: '300px',
              overflowY: 'auto',
              wordBreak: 'break-word',
            }}
          >
            {node.snip.source.pageTitle && (
              <p
                style={{
                  margin: '0 0 8px',
                  fontSize: '12px',
                  color: '#9ca3af',
                  fontStyle: 'italic',
                }}
              >
                From: {node.snip.source.pageTitle}
              </p>
            )}
            {node.snip.contentType === 'image' ? (
              <p style={{ margin: 0, color: '#6b7280' }}>
                [Image content]
              </p>
            ) : (
              <p style={{ margin: 0 }}>
                {node.snip.source.pageTitle || 'Captured content'}
              </p>
            )}
          </div>
        )}

        {/* Notes */}
        <div style={{ marginBottom: '16px' }}>
          <label
            style={{
              display: 'block',
              fontSize: '13px',
              fontWeight: 500,
              color: '#374151',
              marginBottom: '6px',
            }}
          >
            Notes
          </label>
          <textarea
            value={noteValue}
            onInput={(e) =>
              setNoteValue((e.target as HTMLTextAreaElement).value)
            }
            onBlur={handleNoteBlur}
            placeholder="Add a note..."
            style={{
              width: '100%',
              minHeight: '80px',
              padding: '8px 12px',
              border: '1px solid #d1d5db',
              borderRadius: '6px',
              fontSize: '13px',
              lineHeight: '1.5',
              outline: 'none',
              resize: 'vertical',
              boxSizing: 'border-box',
              fontFamily: 'inherit',
            }}
          />
        </div>

        {/* Delete button */}
        <div
          style={{
            borderTop: '1px solid #f3f4f6',
            paddingTop: '16px',
          }}
        >
          <button
            onClick={handleDelete}
            disabled={deleting}
            style={{
              padding: '8px 16px',
              background: deleting ? '#fca5a5' : '#fee2e2',
              color: deleting ? '#991b1b' : '#dc2626',
              border: 'none',
              borderRadius: '6px',
              cursor: deleting ? 'default' : 'pointer',
              fontSize: '13px',
              fontWeight: 500,
            }}
          >
            {deleting ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}

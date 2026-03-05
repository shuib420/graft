import { useState, useEffect, useRef } from 'preact/hooks';
import DOMPurify from 'dompurify';
import type { TreeId, NodeId, Node, SnipFile, CrossLink, TextRange } from '@kt/core';
import { useSendMessage } from '../messaging';
import { GraftDialog } from './GraftDialog';

function decodeBase64(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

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

interface LinkedSnip extends CrossLink {
  direction: 'outgoing' | 'incoming';
  linkedTreeId: TreeId;
  linkedNodeId: NodeId;
  linkedTitle?: string;
}

interface NodeDetailProps {
  treeId: TreeId;
  nodeId: NodeId;
  onBack: () => void;
  onNavigateToNode?: (treeId: TreeId, nodeId: NodeId) => void;
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Highlight text ranges from crosslinks in HTML content
function applyTextHighlights(html: string, links: LinkedSnip[]): string {
  const rangedLinks = links.filter((l) => l.textRange?.text);
  if (rangedLinks.length === 0) return html;

  let result = html;
  for (const link of rangedLinks) {
    const text = link.textRange!.text;
    // Escape regex special chars
    const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Only replace the first occurrence to avoid over-marking
    result = result.replace(
      new RegExp(`(?<!<[^>]*)${escaped}`, ''),
      `<mark data-crosslink-id="${link.id}" title="Linked to: ${escapeAttr(link.linkedTitle || 'another snip')}">${text}</mark>`,
    );
  }
  return result;
}

export function NodeDetail({ treeId, nodeId, onBack, onNavigateToNode }: NodeDetailProps) {
  const sendMessage = useSendMessage();
  const [node, setNode] = useState<Node | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState('');
  const [noteValue, setNoteValue] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbEntry[]>([]);
  const [contentHtml, setContentHtml] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [showGraftDialog, setShowGraftDialog] = useState(false);
  const [linkedSnips, setLinkedSnips] = useState<LinkedSnip[]>([]);
  const titleInputRef = useRef<HTMLInputElement>(null);

  // Text selection state
  const [selectionText, setSelectionText] = useState<string | null>(null);
  const [selectionRange, setSelectionRange] = useState<TextRange | null>(null);
  const [floatingToolbarPos, setFloatingToolbarPos] = useState<{ top: number; left: number } | null>(null);
  const snipContentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadNode();
  }, [treeId, nodeId]);

  // Text selection listener
  useEffect(() => {
    function handleMouseUp() {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !snipContentRef.current) {
        setSelectionText(null);
        setFloatingToolbarPos(null);
        return;
      }

      // Check if selection is within the snip content
      const range = selection.getRangeAt(0);
      if (!snipContentRef.current.contains(range.commonAncestorContainer)) {
        setSelectionText(null);
        setFloatingToolbarPos(null);
        return;
      }

      const text = selection.toString().trim();
      if (!text) {
        setSelectionText(null);
        setFloatingToolbarPos(null);
        return;
      }

      // Calculate offset within the snip content's text
      const fullText = snipContentRef.current.textContent || '';
      const startOffset = fullText.indexOf(text);
      const endOffset = startOffset + text.length;

      setSelectionText(text);
      setSelectionRange({
        text,
        startOffset: Math.max(0, startOffset),
        endOffset,
      });

      // Position the floating toolbar near the selection
      const rect = range.getBoundingClientRect();
      const containerRect = snipContentRef.current.getBoundingClientRect();
      setFloatingToolbarPos({
        top: rect.top - containerRect.top - 36,
        left: Math.max(0, rect.left - containerRect.left + rect.width / 2 - 40),
      });
    }

    document.addEventListener('mouseup', handleMouseUp);
    return () => document.removeEventListener('mouseup', handleMouseUp);
  }, []);

  // Click handler for mark elements (crosslink highlights)
  useEffect(() => {
    function handleClick(e: Event) {
      const target = e.target as HTMLElement;
      if (target.tagName === 'MARK' && target.dataset.crosslinkId) {
        const link = linkedSnips.find((l) => l.id === target.dataset.crosslinkId);
        if (link && onNavigateToNode) {
          onNavigateToNode(link.linkedTreeId, link.linkedNodeId);
        }
      }
    }

    const container = snipContentRef.current;
    if (container) {
      container.addEventListener('click', handleClick);
      return () => container.removeEventListener('click', handleClick);
    }
  }, [linkedSnips, onNavigateToNode]);

  async function loadNode() {
    setLoading(true);
    setShowDeleteConfirm(false);
    setContentHtml(null);
    setImageUrl(null);
    setLinkedSnips([]);
    setSelectionText(null);
    setFloatingToolbarPos(null);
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

        // Fetch blob content for snips
        if (result.snip?.files) {
          loadSnipContent(result.snip.files, result.snip.contentType);
        }

        // Fetch crosslinks
        loadCrossLinks();
      }
    } catch (err) {
      console.error('Failed to load node:', err);
    } finally {
      setLoading(false);
    }
  }

  async function loadCrossLinks() {
    try {
      const links = await sendMessage('CROSSLINKS_FOR_NODE', { treeId, nodeId });
      // Resolve titles for linked nodes
      const enriched: LinkedSnip[] = await Promise.all(
        links.map(async (link) => {
          let linkedTitle: string | undefined;
          try {
            const linkedNode = await sendMessage('NODE_GET', {
              treeId: link.linkedTreeId,
              nodeId: link.linkedNodeId,
            });
            linkedTitle = linkedNode?.title;
          } catch {
            // Node may have been deleted
          }
          return { ...link, linkedTitle };
        }),
      );
      setLinkedSnips(enriched);
    } catch (err) {
      console.error('Failed to load crosslinks:', err);
    }
  }

  async function loadFileContent(file: SnipFile): Promise<{ base64: string; mimeType: string } | null> {
    // Try contentUri first (original file on device), then storagePath, then blob
    if (file.contentUri) {
      try {
        return await sendMessage('FILE_READ', { path: file.contentUri });
      } catch {
        // Fall through
      }
    }
    if (file.storagePath) {
      try {
        return await sendMessage('FILE_READ', { path: file.storagePath });
      } catch {
        // Fall through to blob lookup
      }
    }
    return sendMessage('BLOB_GET', { hash: file.sha256 });
  }

  async function loadSnipContent(files: SnipFile[], contentType: string) {
    try {
      const primaryFile = files.find((f) => f.role === 'primary');
      if (primaryFile) {
        const blob = await loadFileContent(primaryFile);
        if (blob) {
          if (primaryFile.mimeType.startsWith('image/')) {
            setImageUrl(`data:${blob.mimeType};base64,${blob.base64}`);
          } else {
            const text = decodeBase64(blob.base64);
            setContentHtml(text);
          }
        }
      }

      if (contentType === 'image') {
        const mediaFile = files.find((f) => f.role === 'media');
        if (mediaFile) {
          const blob = await loadFileContent(mediaFile);
          if (blob) {
            setImageUrl(`data:${blob.mimeType};base64,${blob.base64}`);
          }
        }
      }

      if (contentType === 'video') {
        const mediaFile = files.find((f) => f.role === 'media');
        if (mediaFile) {
          const blob = await loadFileContent(mediaFile);
          if (blob) {
            setImageUrl(`data:${blob.mimeType};base64,${blob.base64}`);
          }
        }
      }
    } catch (err) {
      console.error('Failed to load snip content:', err);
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

  async function handleDeleteLink(linkTreeId: TreeId, linkId: string) {
    try {
      await sendMessage('CROSSLINK_DELETE', { treeId: linkTreeId, linkId });
      setLinkedSnips((prev) => prev.filter((l) => l.id !== linkId));
    } catch (err) {
      console.error('Failed to delete crosslink:', err);
    }
  }

  function handleFloatingGraft() {
    setShowGraftDialog(true);
    setFloatingToolbarPos(null);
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

  // Sanitize and apply crosslink text highlights to content HTML
  const displayHtml = contentHtml
    ? applyTextHighlights(
        DOMPurify.sanitize(contentHtml, {
          ALLOWED_TAGS: ['p', 'br', 'b', 'i', 'em', 'strong', 'a', 'ul', 'ol', 'li',
            'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'code', 'pre',
            'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img', 'span', 'div',
            'mark', 'sup', 'sub', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'hr'],
          ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'class', 'id', 'target',
            'rel', 'colspan', 'rowspan', 'width', 'height'],
          ALLOW_DATA_ATTR: false,
        }),
        linkedSnips,
      )
    : null;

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
              class="detail-title"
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
              <button
                class="btn btn-accent btn-sm"
                onClick={() => setShowGraftDialog(true)}
                style="margin-left: auto;"
              >
                Graft
              </button>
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

          {/* Content */}
          {node.snip && (
            (contentType === 'image' || contentType === 'video') && imageUrl ? (
              <div class="snip-image-wrap">
                {contentType === 'video' && imageUrl.startsWith('data:video/') ? (
                  <video
                    class="snip-image"
                    src={imageUrl}
                    controls
                    preload="metadata"
                    style="max-width: 100%;"
                  />
                ) : (
                  <img
                    class="snip-image"
                    src={imageUrl}
                    alt={node.title}
                    loading="lazy"
                  />
                )}
              </div>
            ) : contentType === 'pdf' && node.snip.files?.length ? (
              <div class="snip-content" style="text-align: center; padding: var(--space-4);">
                <div style="font-size: 48px; margin-bottom: var(--space-2);">{'\u{1F4C4}'}</div>
                <div>PDF Document</div>
                {sourceUrl && (
                  <a
                    class="btn btn-primary"
                    href={sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style="margin-top: var(--space-2); display: inline-block;"
                  >
                    Open PDF
                  </a>
                )}
              </div>
            ) : displayHtml ? (
              <div style="position: relative;">
                <div
                  ref={snipContentRef}
                  class="snip-content"
                  dangerouslySetInnerHTML={{ __html: displayHtml }}
                />
                {/* Floating Graft toolbar on text selection */}
                {floatingToolbarPos && selectionText && (
                  <div
                    class="graft-floating-toolbar"
                    style={`top: ${floatingToolbarPos.top}px; left: ${floatingToolbarPos.left}px;`}
                  >
                    <button
                      class="btn btn-accent btn-sm"
                      onClick={handleFloatingGraft}
                    >
                      Graft
                    </button>
                  </div>
                )}
              </div>
            ) : node.snip.files?.length ? (
              <div class="snip-loading">
                <span class="meta-row">Loading...</span>
              </div>
            ) : null
          )}

          {/* Linked snips (Grafts) */}
          {linkedSnips.length > 0 && (
            <div class="grafts-section">
              <div class="field-label">
                Grafts ({linkedSnips.length})
              </div>
              <div class="grafts-list">
                {linkedSnips.map((link) => (
                  <div key={link.id} class="graft-item">
                    <span class="graft-direction">
                      {link.direction === 'outgoing' ? '\u2192' : '\u2190'}
                    </span>
                    <button
                      class="graft-link"
                      onClick={() =>
                        onNavigateToNode?.(link.linkedTreeId, link.linkedNodeId)
                      }
                    >
                      {link.linkedTitle || 'Unknown node'}
                    </button>
                    {link.label && (
                      <span class="graft-label">{link.label}</span>
                    )}
                    {link.textRange && (
                      <span class="graft-label" title={link.textRange.text}>
                        "{link.textRange.text.length > 30 ? link.textRange.text.slice(0, 30) + '...' : link.textRange.text}"
                      </span>
                    )}
                    <button
                      class="btn btn-ghost btn-sm graft-remove"
                      onClick={() => handleDeleteLink(treeId, link.id)}
                      title="Remove link"
                    >
                      {'\u00D7'}
                    </button>
                  </div>
                ))}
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

      {/* Graft Dialog */}
      {showGraftDialog && (
        <GraftDialog
          fromTreeId={treeId}
          fromNodeId={nodeId}
          textRange={selectionRange ?? undefined}
          onCreated={() => {
            setShowGraftDialog(false);
            setSelectionText(null);
            setSelectionRange(null);
            loadCrossLinks();
          }}
          onCancel={() => {
            setShowGraftDialog(false);
            setSelectionText(null);
            setSelectionRange(null);
          }}
        />
      )}
    </div>
  );
}

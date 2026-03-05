import { useState, useEffect } from 'preact/hooks';
import type { Address, TreeId, NodeId, Node, Tree, CachedTree, SnipFile } from '@kt/core';
import { useSendMessage } from '../messaging';
import DOMPurify from 'dompurify';

interface CachedTreeViewProps {
  ownerAddress: Address;
  treeId: TreeId;
  onBack: () => void;
}

function truncateAddress(address: string): string {
  if (address.length <= 16) return address;
  return address.slice(0, 8) + '\u2026' + address.slice(-8);
}

function getNodeIcon(node: Node): string {
  if (node.type === 'branch') return '\u{1F4C1}';
  return '\u{1F4C4}';
}

function decodeBase64(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

const SANITIZE_CONFIG = {
  ALLOWED_TAGS: ['p', 'br', 'b', 'i', 'em', 'strong', 'a', 'ul', 'ol', 'li',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'code', 'pre',
    'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img', 'span', 'div',
    'mark', 'sup', 'sub', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'hr'],
  ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'class', 'id', 'target',
    'rel', 'colspan', 'rowspan', 'width', 'height'],
  ALLOW_DATA_ATTR: false,
};

function countSnips(nodes: Record<NodeId, Node>): number {
  let count = 0;
  for (const node of Object.values(nodes)) {
    if (node.type === 'snip') count++;
  }
  return count;
}

export function CachedTreeView({ ownerAddress, treeId, onBack }: CachedTreeViewProps) {
  const sendMessage = useSendMessage();
  const [tree, setTree] = useState<Tree | null>(null);
  const [_meta, setMeta] = useState<CachedTree | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<NodeId>>(new Set());
  const [selectedNode, setSelectedNode] = useState<NodeId | null>(null);
  const [contentHtml, setContentHtml] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    setTree(null);
    setMeta(null);
    setExpanded(new Set());
    setSelectedNode(null);

    sendMessage('CACHED_TREE_GET', { ownerAddress, treeId })
      .then((result) => {
        if (result) {
          setTree(result.tree);
          setMeta(result.meta);
        } else {
          setError('Tree not found in cache.');
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load tree.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [ownerAddress, treeId, sendMessage]);

  // Load blob content when a snip is selected
  useEffect(() => {
    setContentHtml(null);
    setImageUrl(null);
    if (!selectedNode || !tree) return;
    const node = tree.nodes[selectedNode];
    if (!node || node.type !== 'snip' || !node.snip?.files) return;
    loadSnipContent(node.snip.files, node.snip.contentType);
  }, [selectedNode, tree]);

  async function loadFileContent(file: SnipFile): Promise<{ base64: string; mimeType: string } | null> {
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
            setContentHtml(decodeBase64(blob.base64));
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
    } catch (err) {
      console.error('[CachedTreeView] Failed to load snip content:', err);
    }
  }

  function toggleExpanded(nodeId: NodeId) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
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

  if (error || !tree) {
    return (
      <div class="panel">
        <div class="panel-header">
          <div class="flex-row gap-2">
            <button class="btn btn-ghost btn-sm" onClick={onBack}>
              &larr; Back
            </button>
          </div>
        </div>
        <div class="empty-state">
          <span class="empty-state-title">Unavailable</span>
          <span class="empty-state-text">
            {error || 'This tree could not be loaded.'}
          </span>
        </div>
      </div>
    );
  }

  const snipCount = countSnips(tree.nodes);
  const selected = selectedNode ? tree.nodes[selectedNode] : null;

  function renderNode(nodeId: NodeId, depth: number) {
    const node = tree!.nodes[nodeId];
    if (!node) return null;

    const isBranch = node.type === 'branch';
    const hasChildren = isBranch && node.children.length > 0;
    const isExpanded = expanded.has(nodeId);
    const isSelected = selectedNode === nodeId;

    return (
      <li key={nodeId} role="treeitem" aria-expanded={isBranch ? isExpanded : undefined}>
        <div
          class={`tree-item${isSelected ? ' active' : ''}`}
          tabIndex={0}
          onClick={() => {
            if (isBranch) {
              toggleExpanded(nodeId);
            } else {
              setSelectedNode(isSelected ? null : nodeId);
            }
          }}
        >
          <span
            class={`tree-item-toggle${isExpanded ? ' expanded' : ''}${!hasChildren ? ' hidden' : ''}`}
            onClick={(e: Event) => {
              if (hasChildren) {
                e.stopPropagation();
                toggleExpanded(nodeId);
              }
            }}
            aria-hidden="true"
          >
            {'\u25B6'}
          </span>
          <span class="tree-item-icon">
            {getNodeIcon(node)}
          </span>
          <span class={`tree-item-label${isBranch ? ' branch' : ''}`}>
            {node.title}
          </span>
          {isBranch && node.children.length > 0 && (
            <span class="tree-item-badge">
              {node.children.length}
            </span>
          )}
          {!isBranch && node.snip?.source.domain && (
            <span class="tree-item-meta">
              {node.snip.source.domain}
            </span>
          )}
        </div>
        {isBranch && isExpanded && node.children.length > 0 && (
          <ul class="tree-group" role="group">
            {node.children.map((childId) => renderNode(childId, depth + 1))}
          </ul>
        )}
      </li>
    );
  }

  const rootNode = tree.nodes[tree.rootNodeId];
  const rootChildren = rootNode ? rootNode.children : [];

  return (
    <div class="panel">
      <div class="panel-header">
        <div class="flex-row gap-2">
          <button class="btn btn-ghost btn-sm flex-shrink-0" onClick={onBack}>
            &larr;
          </button>
          <span class="header-title flex-1">
            {tree.meta.name}
          </span>
        </div>
        <div class="meta-row">
          <span style="font-size: var(--text-xs); color: var(--color-text-tertiary);">
            by {truncateAddress(ownerAddress)}
          </span>
          <span class="tag">{snipCount} snips</span>
        </div>
      </div>

      <div class="panel-content">
        {rootChildren.length === 0 ? (
          <div class="empty-state">
            <span class="empty-state-title">Empty tree</span>
            <span class="empty-state-text">This tree has no content yet.</span>
          </div>
        ) : (
          <ul class="tree-view" role="tree">
            {rootChildren.map((childId) => renderNode(childId, 0))}
          </ul>
        )}

        {selected && selected.type === 'snip' && (
          <>
            <div class="divider" />
            <div class="flex-col gap-2" style="padding: var(--space-3) var(--space-4);">
              <h3 class="detail-title" style="cursor: default;">
                {selected.title}
              </h3>
              {selected.snip?.source.url && (
                <div class="meta-row">
                  <span>{'\uD83D\uDD17'}</span>
                  <a
                    class="meta-link truncate"
                    href={selected.snip.source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {selected.snip.source.domain || selected.snip.source.url}
                  </a>
                </div>
              )}
              {selected.note && (
                <div class="snip-content" style="margin-bottom: var(--space-2);">
                  <p>{selected.note}</p>
                </div>
              )}

              {/* Actual snip content from blob store */}
              {(selected.snip?.contentType === 'image' || selected.snip?.contentType === 'video') && imageUrl ? (
                <div class="snip-image-wrap">
                  {selected.snip.contentType === 'video' && imageUrl.startsWith('data:video/') ? (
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
                      alt={selected.title}
                      loading="lazy"
                    />
                  )}
                </div>
              ) : contentHtml ? (
                <div
                  class="snip-content"
                  dangerouslySetInnerHTML={{
                    __html: DOMPurify.sanitize(contentHtml, SANITIZE_CONFIG),
                  }}
                />
              ) : selected.snip?.files?.length ? (
                <div class="empty-state">
                  <span class="empty-state-text">Loading content...</span>
                </div>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

import { h } from 'preact';
import { useState, useEffect, useRef, useCallback } from 'preact/hooks';
import type { TreeId, NodeId, TreeMeta, Node, SearchResult } from '@kt/core';
import type { CaptureResult } from '../../../lib/capture/types';
import type { SnipData } from '@kt/core';
import { sendMessage } from '../../../lib/messages';

const contentTypeIcons: Record<string, string> = {
  text: '\u{1F4C4}',
  image: '\u{1F5BC}\uFE0F',
  video: '\u{1F3A5}',
  audio: '\u{1F3B5}',
  pdf: '\u{1F4C3}',
  code: '\u{1F4BB}',
  social: '\u{1F4AC}',
  region: '\u{1F4F7}',
  file: '\u{1F4C1}',
  note: '\u{1F4DD}',
};

interface SaveSnipDialogProps {
  captureResult: CaptureResult;
  snipData: SnipData;
  onSaved: () => void;
  onCancel: () => void;
}

interface TreeNodesCache {
  nodes: Node[];
  nodeMap: Map<NodeId, Node>;
}

export function SaveSnipDialog({
  captureResult,
  snipData,
  onSaved,
  onCancel,
}: SaveSnipDialogProps) {
  const [trees, setTrees] = useState<TreeMeta[]>([]);
  const [selectedTreeId, setSelectedTreeId] = useState<TreeId | null>(null);
  const [selectedParentId, setSelectedParentId] = useState<NodeId | null>(null);
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [expandedTrees, setExpandedTrees] = useState<Set<TreeId>>(new Set());
  const [nodesCache, setNodesCache] = useState<Map<TreeId, TreeNodesCache>>(new Map());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  // Crosslink search
  const [linkQuery, setLinkQuery] = useState('');
  const [linkResults, setLinkResults] = useState<SearchResult[]>([]);
  const [linkSearching, setLinkSearching] = useState(false);
  const [selectedLink, setSelectedLink] = useState<SearchResult | null>(null);
  const linkDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    loadTrees();
  }, []);

  async function loadTrees() {
    try {
      const result = await sendMessage('TREE_LIST', {});
      setTrees(result);
    } catch (err) {
      console.error('Failed to load trees:', err);
    }
  }

  async function loadTreeNodes(treeId: TreeId) {
    if (nodesCache.has(treeId)) return;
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
    }
  }

  function selectTree(tree: TreeMeta) {
    // Need to get rootNodeId from tree data
    (async () => {
      const fullTree = await sendMessage('TREE_GET', { treeId: tree.id });
      if (fullTree) {
        setSelectedTreeId(tree.id);
        setSelectedParentId(fullTree.rootNodeId);
        setSelectedPath(tree.icon ? `${tree.icon} ${tree.name}` : tree.name);
      }
    })();
  }

  function selectBranch(treeId: TreeId, node: Node, treeName: string) {
    setSelectedTreeId(treeId);
    setSelectedParentId(node.id);
    // Build path from root
    const cache = nodesCache.get(treeId);
    if (cache) {
      const parts: string[] = [];
      let current: Node | undefined = node;
      while (current) {
        parts.unshift(current.title);
        current = current.parentId ? cache.nodeMap.get(current.parentId) : undefined;
      }
      // Replace root title with tree name
      parts[0] = treeName;
      setSelectedPath(parts.join(' \u203A '));
    }
  }

  async function toggleTreeExpand(treeId: TreeId) {
    const next = new Set(expandedTrees);
    if (next.has(treeId)) {
      next.delete(treeId);
    } else {
      await loadTreeNodes(treeId);
      next.add(treeId);
    }
    setExpandedTrees(next);
  }

  function handleLinkSearch(value: string) {
    setLinkQuery(value);
    setSelectedLink(null);
    if (linkDebounce.current) clearTimeout(linkDebounce.current);
    if (!value.trim()) {
      setLinkResults([]);
      return;
    }
    linkDebounce.current = setTimeout(async () => {
      setLinkSearching(true);
      try {
        const results = await sendMessage('SEARCH', { query: value, limit: 10 });
        setLinkResults(results);
      } catch {
        setLinkResults([]);
      } finally {
        setLinkSearching(false);
      }
    }, 200);
  }

  async function handleSave() {
    if (!selectedTreeId || !selectedParentId) return;
    setSaving(true);

    try {
      await sendMessage('SAVE_SNIP', {
        treeId: selectedTreeId,
        parentId: selectedParentId,
        title: captureResult.title,
        snipData,
        note: note.trim() || undefined,
        searchText: captureResult.cleanText || undefined,
        linkToTreeId: selectedLink?.treeId,
        linkToNodeId: selectedLink?.nodeId,
      });

      // Notify tree list to refresh
      browser.runtime
        .sendMessage({ type: 'TREE_CHANGED', data: { treeId: selectedTreeId } })
        .catch(() => {});

      onSaved();
    } catch (err) {
      console.error('Failed to save snip:', err);
      setSaving(false);
    }
  }

  function handleBackdropClick(e: MouseEvent) {
    if (e.target === e.currentTarget) onCancel();
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && selectedTreeId) {
      e.preventDefault();
      handleSave();
    }
  }

  // Render branch children for tree picker
  function renderBranches(treeId: TreeId, parentNode: Node, cache: TreeNodesCache, treeName: string, depth = 0) {
    const branches = parentNode.children
      .map((id) => cache.nodeMap.get(id))
      .filter((n): n is Node => n !== undefined && n.type === 'branch');

    if (branches.length === 0) return null;

    return (
      <ul class="save-snip-branch-list" style={`padding-left: ${depth > 0 ? '16px' : '0'}`}>
        {branches.map((branch) => (
          <li key={branch.id}>
            <button
              class={`save-snip-tree-option${selectedParentId === branch.id ? ' selected' : ''}`}
              onClick={() => selectBranch(treeId, branch, treeName)}
            >
              <span class="tree-item-icon">{'\u{1F4C1}'}</span>
              <span class="tree-item-label">{branch.title}</span>
              {branch.children.length > 0 && (
                <span class="tree-item-badge">{branch.children.length}</span>
              )}
            </button>
            {renderBranches(treeId, branch, cache, treeName, depth + 1)}
          </li>
        ))}
      </ul>
    );
  }

  const previewText = captureResult.cleanText
    ? captureResult.cleanText.slice(0, 200) + (captureResult.cleanText.length > 200 ? '...' : '')
    : captureResult.title;

  return (
    <div class="dialog-backdrop" onClick={handleBackdropClick}>
      <div class="dialog save-snip-dialog" onKeyDown={handleKeyDown}>
        <h2 class="dialog-title">Save Snip</h2>

        {/* Preview */}
        <div class="save-snip-preview">
          <div class="save-snip-preview-icon">
            {contentTypeIcons[captureResult.contentType] ?? '\u{1F4C4}'}
          </div>
          <div class="save-snip-preview-content">
            <div class="save-snip-preview-title">{captureResult.title}</div>
            <div class="save-snip-preview-text">{previewText}</div>
            {captureResult.source.url && (
              <div class="save-snip-preview-source">{captureResult.source.domain}</div>
            )}
          </div>
        </div>

        {/* Tree picker */}
        <div class="field-group">
          <label class="field-label">Save to</label>
          {selectedPath && (
            <div class="save-snip-selected-path">{selectedPath}</div>
          )}
          <div class="save-snip-tree-picker">
            {trees.map((tree) => {
              const isExpanded = expandedTrees.has(tree.id);
              const cache = nodesCache.get(tree.id);

              // Find root node for rendering branches
              let rootNode: Node | undefined;
              if (isExpanded && cache) {
                rootNode = cache.nodes.find((n) => n.parentId === null);
              }

              return (
                <div key={tree.id}>
                  <div class="save-snip-tree-row">
                    <button
                      class={`save-snip-tree-option${selectedTreeId === tree.id && selectedParentId !== null && !cache?.nodeMap.get(selectedParentId!)?.parentId ? '' : ''}${selectedTreeId === tree.id ? ' selected' : ''}`}
                      onClick={() => selectTree(tree)}
                    >
                      <span class="tree-item-icon">{tree.icon || '\u{1F4C1}'}</span>
                      <span class="tree-item-label branch">{tree.name}</span>
                      <span class="tree-item-badge">{tree.snipCount}</span>
                    </button>
                    <button
                      class={`btn btn-ghost btn-sm save-snip-expand${isExpanded ? ' expanded' : ''}`}
                      onClick={() => toggleTreeExpand(tree.id)}
                      title="Show branches"
                    >
                      {'\u25B6'}
                    </button>
                  </div>
                  {isExpanded && rootNode && cache && renderBranches(tree.id, rootNode, cache, tree.name)}
                </div>
              );
            })}
          </div>
        </div>

        {/* Note */}
        <div class="field-group">
          <label class="field-label">Note (optional)</label>
          <input
            type="text"
            class="input input-sm"
            placeholder="Add a note..."
            value={note}
            onInput={(e) => setNote((e.target as HTMLInputElement).value)}
            disabled={saving}
          />
        </div>

        {/* Crosslink section */}
        <div class="field-group">
          <label class="field-label">Link to existing snip (optional)</label>
          <input
            type="text"
            class="input input-sm"
            placeholder="Search to link..."
            value={linkQuery}
            onInput={(e) => handleLinkSearch((e.target as HTMLInputElement).value)}
            disabled={saving}
          />
          {selectedLink && (
            <div class="save-snip-crosslink">
              <span class="save-snip-crosslink-icon">{'\u{1F517}'}</span>
              <span class="save-snip-crosslink-title">{selectedLink.title}</span>
              <button
                class="btn btn-ghost btn-sm"
                onClick={() => setSelectedLink(null)}
              >
                {'\u00D7'}
              </button>
            </div>
          )}
          {linkQuery.trim() && !selectedLink && (
            <div class="save-snip-link-results">
              {linkSearching && <div class="graft-result-item meta-row">Searching...</div>}
              {!linkSearching && linkResults.length === 0 && <div class="graft-result-item meta-row">No results</div>}
              {linkResults.map((r) => (
                <button
                  key={`${r.treeId}/${r.nodeId}`}
                  class="graft-result-item"
                  onClick={() => {
                    setSelectedLink(r);
                    setLinkQuery('');
                    setLinkResults([]);
                  }}
                >
                  <span class="graft-result-icon">
                    {contentTypeIcons[r.contentType ?? 'text'] ?? contentTypeIcons.text}
                  </span>
                  <span class="graft-result-info">
                    <span class="graft-result-title">{r.title}</span>
                    {r.snippet && <span class="graft-result-snippet">{r.snippet}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Actions */}
        <div class="dialog-actions">
          <button
            type="button"
            class="btn btn-secondary"
            onClick={onCancel}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            class="btn btn-primary"
            onClick={handleSave}
            disabled={saving || !selectedTreeId}
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

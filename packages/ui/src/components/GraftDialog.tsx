import { useState, useEffect, useRef, useCallback } from 'preact/hooks';
import type { TreeId, NodeId, SearchResult, TextRange } from '@kt/core';
import { useSendMessage } from '../messaging';

const contentTypeIcons: Record<string, string> = {
  text: '\uD83D\uDCC4',
  image: '\uD83D\uDDBC\uFE0F',
  video: '\uD83C\uDFA5',
  audio: '\uD83C\uDFB5',
  pdf: '\uD83D\uDCC3',
  code: '\uD83D\uDCBB',
  social: '\uD83D\uDCAC',
  region: '\uD83D\uDDFA\uFE0F',
  file: '\uD83D\uDCC1',
  note: '\uD83D\uDCDD',
};

interface GraftDialogProps {
  fromTreeId: TreeId;
  fromNodeId: NodeId;
  textRange?: TextRange;
  onCreated: () => void;
  onCancel: () => void;
}

export function GraftDialog({
  fromTreeId,
  fromNodeId,
  textRange,
  onCreated,
  onCancel,
}: GraftDialogProps) {
  const sendMessage = useSendMessage();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [selectedResult, setSelectedResult] = useState<SearchResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const doSearch = useCallback(
    async (q: string) => {
      if (!q.trim()) {
        setResults([]);
        return;
      }
      setSearching(true);
      try {
        const res = await sendMessage('SEARCH', { query: q.trim(), limit: 15 });
        // Filter out the source node
        setResults(
          res.filter(
            (r) => !(r.treeId === fromTreeId && r.nodeId === fromNodeId),
          ),
        );
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    },
    [fromTreeId, fromNodeId, sendMessage],
  );

  function handleInput(value: string) {
    setQuery(value);
    setSelectedResult(null);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => doSearch(value), 200);
  }

  async function handleCreate(result: SearchResult) {
    setCreating(true);
    try {
      await sendMessage('CROSSLINK_CREATE', {
        fromTreeId,
        fromNodeId,
        toTreeId: result.treeId,
        toNodeId: result.nodeId,
        label: label.trim() || undefined,
        textRange,
      });
      onCreated();
    } catch (err) {
      console.error('Failed to create crosslink:', err);
      setCreating(false);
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
  }

  return (
    <div class="dialog-backdrop" onClick={handleBackdropClick}>
      <div class="dialog graft-dialog" onKeyDown={handleKeyDown}>
        <h2 class="dialog-title">Graft — Link to another snip</h2>

        {/* Search */}
        <div class="field-group">
          <label class="field-label">Search snips</label>
          <input
            ref={inputRef}
            type="text"
            class="input"
            placeholder="Type to search..."
            value={query}
            onInput={(e) =>
              handleInput((e.target as HTMLInputElement).value)
            }
            disabled={creating}
          />
        </div>

        {/* Results */}
        <div class="graft-results">
          {searching && (
            <div class="graft-result-item meta-row">Searching...</div>
          )}
          {!searching && query.trim() && results.length === 0 && (
            <div class="graft-result-item meta-row">No results</div>
          )}
          {results.map((r) => (
            <button
              key={`${r.treeId}/${r.nodeId}`}
              class={`graft-result-item${
                selectedResult?.nodeId === r.nodeId ? ' selected' : ''
              }`}
              onClick={() => setSelectedResult(r)}
              onDblClick={() => handleCreate(r)}
              disabled={creating}
            >
              <span class="graft-result-icon">
                {contentTypeIcons[r.contentType ?? 'text'] ?? contentTypeIcons.text}
              </span>
              <span class="graft-result-info">
                <span class="graft-result-title">{r.title}</span>
                {r.snippet && (
                  <span class="graft-result-snippet">{r.snippet}</span>
                )}
              </span>
            </button>
          ))}
        </div>

        {/* Label */}
        {selectedResult && (
          <div class="field-group">
            <label class="field-label">Relationship label (optional)</label>
            <input
              type="text"
              class="input"
              placeholder='e.g. "related to", "supports", "contradicts"'
              value={label}
              onInput={(e) =>
                setLabel((e.target as HTMLInputElement).value)
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' && selectedResult) {
                  e.preventDefault();
                  handleCreate(selectedResult);
                }
              }}
              disabled={creating}
            />
          </div>
        )}

        {/* Actions */}
        <div class="dialog-actions">
          <button
            type="button"
            class="btn btn-secondary"
            onClick={onCancel}
            disabled={creating}
          >
            Cancel
          </button>
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => selectedResult && handleCreate(selectedResult)}
            disabled={creating || !selectedResult}
          >
            {creating ? 'Linking...' : 'Link'}
          </button>
        </div>
      </div>
    </div>
  );
}

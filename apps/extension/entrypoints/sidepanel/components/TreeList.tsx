import { h } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import type { TreeId, TreeMeta, SearchResult } from '@kt/core';
import { sendMessage } from '../../../lib/messages';
import { CreateTreeDialog } from './CreateTreeDialog';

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

interface TreeListProps {
  onSelectTree: (treeId: TreeId) => void;
}

export function TreeList({ onSelectTree }: TreeListProps) {
  const [trees, setTrees] = useState<TreeMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(
    null,
  );
  const [showCreate, setShowCreate] = useState(false);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    loadTrees();
  }, []);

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

  if (showCreate) {
    return (
      <CreateTreeDialog
        onCreated={() => {
          setShowCreate(false);
          loadTrees();
        }}
        onCancel={() => setShowCreate(false)}
      />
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
        <h1
          style={{
            margin: '0 0 12px',
            fontSize: '16px',
            fontWeight: 700,
            color: '#111827',
          }}
        >
          Knowledge Tree
        </h1>

        {/* Search bar */}
        <input
          type="text"
          placeholder="Search trees and snips..."
          value={searchQuery}
          onInput={(e) =>
            handleSearchInput((e.target as HTMLInputElement).value)
          }
          style={{
            width: '100%',
            padding: '8px 12px',
            border: '1px solid #d1d5db',
            borderRadius: '6px',
            fontSize: '13px',
            outline: 'none',
            boxSizing: 'border-box',
            background: '#f9fafb',
          }}
        />
      </div>

      {/* Content area */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '8px 0' }}>
        {/* Search results */}
        {searchResults !== null ? (
          <div style={{ padding: '0 16px' }}>
            {searchResults.length === 0 ? (
              <div
                style={{
                  textAlign: 'center',
                  padding: '24px 0',
                  color: '#6b7280',
                }}
              >
                <p style={{ margin: '0 0 4px', fontSize: '14px' }}>
                  No results for "{searchQuery}"
                </p>
                <p style={{ margin: 0, fontSize: '12px' }}>
                  Try different keywords
                </p>
              </div>
            ) : (
              <div>
                <p
                  style={{
                    margin: '0 0 8px',
                    fontSize: '11px',
                    color: '#9ca3af',
                    textTransform: 'uppercase',
                    fontWeight: 600,
                    letterSpacing: '0.05em',
                  }}
                >
                  Results
                </p>
                {searchResults.map((result) => (
                  <div
                    key={`${result.treeId}-${result.nodeId}`}
                    onClick={() => onSelectTree(result.treeId)}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      marginBottom: '2px',
                    }}
                    onMouseEnter={(e) => {
                      (e.currentTarget as HTMLElement).style.background =
                        '#f3f4f6';
                    }}
                    onMouseLeave={(e) => {
                      (e.currentTarget as HTMLElement).style.background =
                        'transparent';
                    }}
                  >
                    <p
                      style={{
                        margin: 0,
                        fontSize: '13px',
                        fontWeight: 500,
                        color: '#111827',
                      }}
                    >
                      {result.title}
                    </p>
                    {result.snippet && (
                      <p
                        style={{
                          margin: '2px 0 0',
                          fontSize: '12px',
                          color: '#6b7280',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {result.snippet}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : loading ? (
          <div
            style={{
              textAlign: 'center',
              padding: '24px 0',
              color: '#9ca3af',
              fontSize: '13px',
            }}
          >
            Loading...
          </div>
        ) : trees.length === 0 ? (
          /* Empty state */
          <div
            style={{
              textAlign: 'center',
              padding: '32px 16px',
              color: '#6b7280',
            }}
          >
            <p style={{ margin: '0 0 8px', fontSize: '14px', fontWeight: 500 }}>
              No trees yet
            </p>
            <p style={{ margin: '0 0 16px', fontSize: '13px' }}>
              Create your first tree to start organizing your knowledge.
            </p>
            <button
              onClick={() => setShowCreate(true)}
              style={{
                padding: '8px 16px',
                background: '#111827',
                color: '#fff',
                border: 'none',
                borderRadius: '6px',
                cursor: 'pointer',
                fontSize: '13px',
                fontWeight: 500,
              }}
            >
              + Create Tree
            </button>
          </div>
        ) : (
          /* Tree list */
          <div>
            {/* New tree button */}
            <div style={{ padding: '0 16px', marginBottom: '8px' }}>
              <button
                onClick={() => setShowCreate(true)}
                style={{
                  width: '100%',
                  padding: '8px 12px',
                  background: '#f9fafb',
                  color: '#374151',
                  border: '1px dashed #d1d5db',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontSize: '13px',
                  fontWeight: 500,
                  textAlign: 'left',
                }}
                onMouseEnter={(e) => {
                  (e.currentTarget as HTMLElement).style.background = '#f3f4f6';
                }}
                onMouseLeave={(e) => {
                  (e.currentTarget as HTMLElement).style.background = '#f9fafb';
                }}
              >
                + New Tree
              </button>
            </div>

            {trees.map((tree) => (
              <div
                key={tree.id}
                onClick={() => onSelectTree(tree.id)}
                style={{
                  padding: '10px 16px',
                  cursor: 'pointer',
                  borderBottom: '1px solid #f3f4f6',
                }}
                onMouseEnter={(e) => {
                  (e.currentTarget as HTMLElement).style.background = '#f9fafb';
                }}
                onMouseLeave={(e) => {
                  (e.currentTarget as HTMLElement).style.background =
                    'transparent';
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <span style={{ fontSize: '16px' }}>
                    {tree.icon || '\uD83D\uDCC1'}
                  </span>
                  <span
                    style={{
                      fontSize: '14px',
                      fontWeight: 500,
                      color: '#111827',
                      flex: 1,
                    }}
                  >
                    {tree.name}
                  </span>
                  {tree.visibility === 'private' && (
                    <span
                      style={{ fontSize: '12px', color: '#9ca3af' }}
                      title="Private"
                    >
                      {'\uD83D\uDD12'}
                    </span>
                  )}
                </div>
                <div
                  style={{
                    fontSize: '12px',
                    color: '#9ca3af',
                    marginTop: '2px',
                    marginLeft: '28px',
                  }}
                >
                  {tree.snipCount} snips &middot; {timeAgo(tree.updated)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

import { h } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import type { Tree } from '@kt/core';
import { sendMessage } from '../../../lib/messages';

interface CreateTreeDialogProps {
  onCreated: (tree: Tree) => void;
  onCancel: () => void;
}

export function CreateTreeDialog({
  onCreated,
  onCancel,
}: CreateTreeDialogProps) {
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  async function handleCreate() {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Name is required');
      return;
    }

    setCreating(true);
    setError('');

    try {
      const tree = await sendMessage('TREE_CREATE', { name: trimmed });
      onCreated(tree);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create tree');
      setCreating(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleCreate();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
  }

  return (
    <div style={{ padding: '16px' }}>
      <h2
        style={{
          margin: '0 0 16px',
          fontSize: '16px',
          fontWeight: 600,
          color: '#111827',
        }}
      >
        Create New Tree
      </h2>

      <label
        style={{
          display: 'block',
          fontSize: '13px',
          fontWeight: 500,
          color: '#374151',
          marginBottom: '6px',
        }}
      >
        Name
      </label>
      <input
        ref={inputRef}
        type="text"
        placeholder="e.g. Research, Bookmarks, Work Notes"
        value={name}
        onInput={(e) => setName((e.target as HTMLInputElement).value)}
        onKeyDown={handleKeyDown}
        disabled={creating}
        style={{
          width: '100%',
          padding: '8px 12px',
          border: `1px solid ${error ? '#ef4444' : '#d1d5db'}`,
          borderRadius: '6px',
          fontSize: '14px',
          outline: 'none',
          boxSizing: 'border-box',
        }}
      />

      {error && (
        <p
          style={{
            margin: '6px 0 0',
            fontSize: '12px',
            color: '#ef4444',
          }}
        >
          {error}
        </p>
      )}

      <div
        style={{
          display: 'flex',
          gap: '8px',
          marginTop: '16px',
          justifyContent: 'flex-end',
        }}
      >
        <button
          onClick={onCancel}
          disabled={creating}
          style={{
            padding: '8px 16px',
            background: 'transparent',
            color: '#6b7280',
            border: '1px solid #d1d5db',
            borderRadius: '6px',
            cursor: 'pointer',
            fontSize: '13px',
          }}
        >
          Cancel
        </button>
        <button
          onClick={handleCreate}
          disabled={creating || !name.trim()}
          style={{
            padding: '8px 16px',
            background: creating || !name.trim() ? '#9ca3af' : '#111827',
            color: '#fff',
            border: 'none',
            borderRadius: '6px',
            cursor: creating || !name.trim() ? 'default' : 'pointer',
            fontSize: '13px',
            fontWeight: 500,
          }}
        >
          {creating ? 'Creating...' : 'Create'}
        </button>
      </div>
    </div>
  );
}

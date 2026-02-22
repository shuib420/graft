import { useState, useEffect, useRef } from 'preact/hooks';
import type { TreeVisibility } from '@kt/core';
import { useSendMessage } from '../messaging';

const ICONS = ['\u{1F4DA}', '\u{1F3AC}', '\u{1F527}', '\u{1F9E0}', '\u{1F3AE}', '\u{1F3B5}', '\u{1F4BC}', '\u{1F30D}', '\u{1F52C}', '\u{1F4DD}'];

interface CreateTreeDialogProps {
  onCreated: () => void;
  onCancel: () => void;
}

export function CreateTreeDialog({
  onCreated,
  onCancel,
}: CreateTreeDialogProps) {
  const sendMessage = useSendMessage();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState(ICONS[0]);
  const [visibility, setVisibility] = useState<TreeVisibility>('private');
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
      await sendMessage('TREE_CREATE', { name: trimmed, icon, visibility });
      onCreated();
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

  function handleBackdropClick(e: MouseEvent) {
    if (e.target === e.currentTarget) {
      onCancel();
    }
  }

  return (
    <div class="dialog-backdrop" onClick={handleBackdropClick}>
      <div class="dialog" onKeyDown={handleKeyDown}>
        <h2 class="dialog-title">Create New Tree</h2>

        {/* Name field */}
        <div class="field-group">
          <label class="field-label">Name</label>
          <input
            ref={inputRef}
            type="text"
            class={`input${error ? ' input-error' : ''}`}
            placeholder="e.g. Research, Bookmarks, Work Notes"
            value={name}
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
            disabled={creating}
          />
          {error && <div class="input-error-text">{error}</div>}
        </div>

        {/* Icon picker */}
        <div class="field-group">
          <label class="field-label">Icon</label>
          <div class="icon-grid">
            {ICONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                class={`icon-option${emoji === icon ? ' selected' : ''}`}
                onClick={() => setIcon(emoji)}
                disabled={creating}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>

        {/* Visibility selector */}
        <div class="field-group">
          <label class="field-label">Visibility</label>
          <div class="radio-group">
            <div
              class={`radio-option${visibility === 'private' ? ' selected' : ''}`}
              onClick={() => !creating && setVisibility('private')}
            >
              <span class="radio-dot" />
              <span class="radio-label">Private</span>
              <span class="radio-desc">(only you)</span>
            </div>
            <div
              class={`radio-option${visibility === 'public' ? ' selected' : ''}`}
              onClick={() => !creating && setVisibility('public')}
            >
              <span class="radio-dot" />
              <span class="radio-label">Public</span>
              <span class="radio-desc">(anyone can browse)</span>
            </div>
          </div>
        </div>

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
            onClick={handleCreate}
            disabled={creating || !name.trim()}
          >
            {creating ? 'Creating...' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  );
}

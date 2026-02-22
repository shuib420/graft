import { useState } from 'preact/hooks';
import { useSendMessage } from '../messaging';

interface FollowDialogProps {
  onFollowed: () => void;
  onCancel: () => void;
}

export function FollowDialog({ onFollowed, onCancel }: FollowDialogProps) {
  const sendMessage = useSendMessage();
  const [address, setAddress] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  function validateAddress(addr: string): boolean {
    // Accept hex pubkey (64 chars) or graft:// URI
    const cleaned = addr.startsWith('graft://')
      ? addr.replace('graft://', '')
      : addr;
    return /^[0-9a-fA-F]{64}$/.test(cleaned);
  }

  function getCleanAddress(addr: string): string {
    return addr.startsWith('graft://')
      ? addr.replace('graft://', '')
      : addr;
  }

  async function handleSubmit() {
    setError('');
    const cleanAddr = getCleanAddress(address.trim());

    if (!validateAddress(address.trim())) {
      setError('Invalid address. Enter a 64-character hex public key or graft:// URI.');
      return;
    }

    setLoading(true);
    try {
      await sendMessage('FOLLOW_ADD', {
        address: cleanAddr,
        displayName: displayName.trim() || undefined,
      });
      onFollowed();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to follow');
    } finally {
      setLoading(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') handleSubmit();
    if (e.key === 'Escape') onCancel();
  }

  return (
    <div class="dialog-backdrop" onClick={onCancel}>
      <div
        class="dialog"
        onClick={(e: Event) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <h2 class="dialog-title">Follow a user</h2>

        <div class="field-group">
          <label class="field-label">Public key or graft:// URI</label>
          <input
            type="text"
            class="input input-sm"
            value={address}
            onInput={(e) => setAddress((e.target as HTMLInputElement).value)}
            placeholder="64-char hex pubkey or graft://..."
            autoFocus
          />
        </div>

        <div class="field-group">
          <label class="field-label">Display name (optional)</label>
          <input
            type="text"
            class="input input-sm"
            value={displayName}
            onInput={(e) => setDisplayName((e.target as HTMLInputElement).value)}
            placeholder="e.g. Alice"
          />
        </div>

        {error && <div class="error-text">{error}</div>}

        <div class="dialog-actions">
          <button class="btn btn-secondary btn-sm" onClick={onCancel}>
            Cancel
          </button>
          <button
            class="btn btn-primary btn-sm"
            onClick={handleSubmit}
            disabled={loading || !address.trim()}
          >
            {loading ? 'Following...' : 'Follow'}
          </button>
        </div>
      </div>
    </div>
  );
}

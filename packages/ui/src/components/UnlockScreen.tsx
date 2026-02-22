import { useState } from 'preact/hooks';
import { useSendMessage } from '../messaging';

interface UnlockScreenProps {
  onUnlocked: () => void;
}

export function UnlockScreen({ onUnlocked }: UnlockScreenProps) {
  const sendMessage = useSendMessage();
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleUnlock() {
    setError('');
    if (!passphrase) return;

    setLoading(true);
    try {
      const result = await sendMessage('IDENTITY_UNLOCK', { passphrase });
      if (result.success) {
        onUnlocked();
      } else {
        setError('Wrong passphrase.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unlock failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div class="panel">
      <div class="panel-content">
        <div class="flex-col gap-3" style="padding: var(--space-4);">
          <h2 class="detail-title">Unlock</h2>
          <p class="meta-row">
            Enter your passphrase to unlock your identity.
          </p>
          <div class="field-group">
            <label class="field-label">Passphrase</label>
            <input
              type="password"
              class="input"
              value={passphrase}
              onInput={(e) => setPassphrase((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleUnlock();
              }}
              placeholder="Enter passphrase"
              autoFocus
            />
          </div>
          {error && <div class="error-text">{error}</div>}
          <button
            class="btn btn-primary"
            onClick={handleUnlock}
            disabled={loading || !passphrase}
          >
            {loading ? 'Unlocking...' : 'Unlock'}
          </button>
        </div>
      </div>
    </div>
  );
}

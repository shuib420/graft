import { useState } from 'preact/hooks';
import { useSendMessage } from '../messaging';

interface SetupScreenProps {
  onComplete: () => void;
}

export function SetupScreen({ onComplete }: SetupScreenProps) {
  const sendMessage = useSendMessage();
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mnemonic, setMnemonic] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);

  async function handleCreate() {
    setError('');
    if (passphrase.length < 6) {
      setError('Passphrase must be at least 6 characters.');
      return;
    }
    if (passphrase !== confirm) {
      setError('Passphrases do not match.');
      return;
    }

    setLoading(true);
    try {
      const result = await sendMessage('IDENTITY_SETUP', { passphrase });
      setMnemonic(result.mnemonic);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed');
    } finally {
      setLoading(false);
    }
  }

  // Step 2: show mnemonic for backup
  if (mnemonic) {
    return (
      <div class="panel">
        <div class="panel-content">
          <div class="flex-col gap-3" style="padding: var(--space-4);">
            <h2 class="detail-title">Save your recovery phrase</h2>
            <p class="meta-row">
              Write these 12 words down and keep them safe. They are the only
              way to recover your identity.
            </p>
            <div class="mnemonic-grid">
              {mnemonic.split(' ').map((word, i) => (
                <span key={i} class="mnemonic-word">
                  <span class="mnemonic-index">{i + 1}</span>
                  {word}
                </span>
              ))}
            </div>
            <label class="flex-row gap-2" style="align-items: center; cursor: pointer;">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={() => setAcknowledged(!acknowledged)}
              />
              <span>I've saved my recovery phrase</span>
            </label>
            <button
              class="btn btn-primary"
              disabled={!acknowledged}
              onClick={onComplete}
            >
              Continue
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Step 1: set passphrase
  return (
    <div class="panel">
      <div class="panel-content">
        <div class="flex-col gap-3" style="padding: var(--space-4);">
          <h2 class="detail-title">Create your identity</h2>
          <p class="meta-row">
            Set a passphrase to encrypt your identity on this device.
          </p>
          <div class="field-group">
            <label class="field-label">Passphrase</label>
            <input
              type="password"
              class="input"
              value={passphrase}
              onInput={(e) => setPassphrase((e.target as HTMLInputElement).value)}
              placeholder="At least 6 characters"
            />
          </div>
          <div class="field-group">
            <label class="field-label">Confirm passphrase</label>
            <input
              type="password"
              class="input"
              value={confirm}
              onInput={(e) => setConfirm((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreate();
              }}
              placeholder="Repeat passphrase"
            />
          </div>
          {error && <div class="error-text">{error}</div>}
          <button
            class="btn btn-primary"
            onClick={handleCreate}
            disabled={loading}
          >
            {loading ? 'Creating...' : 'Create identity'}
          </button>
        </div>
      </div>
    </div>
  );
}

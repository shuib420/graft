import { useState, useRef } from 'preact/hooks';

interface AddContentSheetProps {
  onProcessing: (processing: boolean) => void;
  onResult: (data: { text?: string; base64?: string; mimeType?: string; fileName?: string }) => void;
  onCancel: () => void;
}

export function AddContentSheet({ onProcessing, onResult, onCancel }: AddContentSheetProps) {
  const [mode, setMode] = useState<'text' | 'file'>('text');
  const [textValue, setTextValue] = useState('');
  const [processing, setProcessing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function handleTextSubmit() {
    const trimmed = textValue.trim();
    if (!trimmed) return;
    setProcessing(true);
    onProcessing(true);
    onResult({ text: trimmed });
  }

  function handleFileChange(e: Event) {
    const target = e.target as HTMLInputElement;
    const file = target.files?.[0];
    if (!file) return;

    setProcessing(true);
    onProcessing(true);

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(',')[1] || '';
      onResult({
        base64,
        mimeType: file.type || 'application/octet-stream',
        fileName: file.name,
      });
    };
    reader.onerror = () => {
      setProcessing(false);
      onProcessing(false);
    };
    reader.readAsDataURL(file);
  }

  function handleBackdropClick(e: MouseEvent) {
    if (e.target === e.currentTarget) onCancel();
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && mode === 'text') {
      e.preventDefault();
      handleTextSubmit();
    }
  }

  return (
    <div class="dialog-backdrop" onClick={handleBackdropClick}>
      <div class="dialog" onKeyDown={handleKeyDown} style="max-width: 480px;">
        <h2 class="dialog-title">Add Content</h2>

        {/* Mode tabs */}
        <div class="flex-row gap-2" style="margin-bottom: var(--space-3);">
          <button
            class={`btn btn-sm ${mode === 'text' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setMode('text')}
            disabled={processing}
          >
            URL / Text
          </button>
          <button
            class={`btn btn-sm ${mode === 'file' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setMode('file')}
            disabled={processing}
          >
            Pick File
          </button>
        </div>

        {mode === 'text' ? (
          <div class="field-group">
            <label class="field-label">Paste a URL or type a note</label>
            <textarea
              class="textarea"
              rows={4}
              placeholder="https://... or any text"
              value={textValue}
              onInput={(e) => setTextValue((e.target as HTMLTextAreaElement).value)}
              disabled={processing}
              autoFocus
            />
            <div class="meta-row" style="margin-top: var(--space-1);">
              <span style="font-size: var(--text-xs); color: var(--color-text-tertiary);">
                URLs are automatically detected and fetched
              </span>
            </div>
          </div>
        ) : (
          <div class="field-group">
            <label class="field-label">Choose a file</label>
            <input
              ref={fileInputRef}
              type="file"
              accept="*/*"
              onChange={handleFileChange}
              disabled={processing}
              style="display: block; width: 100%; padding: var(--space-2); border: 1px dashed var(--color-border); border-radius: var(--radius-md); cursor: pointer;"
            />
            <div class="meta-row" style="margin-top: var(--space-1);">
              <span style="font-size: var(--text-xs); color: var(--color-text-tertiary);">
                Images, videos, PDFs, or any file
              </span>
            </div>
          </div>
        )}

        {processing && (
          <div class="meta-row" style="justify-content: center; padding: var(--space-3);">
            <span>Processing...</span>
          </div>
        )}

        {/* Actions */}
        <div class="dialog-actions">
          <button
            type="button"
            class="btn btn-secondary"
            onClick={onCancel}
            disabled={processing}
          >
            Cancel
          </button>
          {mode === 'text' && (
            <button
              type="button"
              class="btn btn-primary"
              onClick={handleTextSubmit}
              disabled={processing || !textValue.trim()}
            >
              {processing ? 'Processing...' : 'Add'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

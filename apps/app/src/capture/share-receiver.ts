// Share intent receiver: bridges Android share intents to the content processor.
// MainActivity.kt calls window.__GRAFT_SHARE_RECEIVED__(json) when a share
// intent is received. This module registers that global and routes the data
// through the ContentProcessor pipeline.

import type { SendMessageFn, CaptureReadyData } from '@kt/ui';
import { detectInput, processContent } from './content-processor';

interface SharePayload {
  text?: string;
  filePath?: string;
  mimeType?: string;
  fileName?: string;
  size?: number;
}

type CaptureCallback = (data: CaptureReadyData) => void;

let _sendMessage: SendMessageFn | null = null;
let _onCapture: CaptureCallback | null = null;

/** Process a share payload from native side. */
async function handleSharePayload(payload: SharePayload) {
  if (!_sendMessage || !_onCapture) {
    console.warn('[share-receiver] Not initialized, dropping share payload');
    return;
  }

  try {
    const input = detectInput({
      text: payload.text,
      filePath: payload.filePath,
      mimeType: payload.mimeType,
      fileName: payload.fileName,
    });

    const result = await processContent(input, _sendMessage);
    _onCapture(result);
  } catch (err) {
    console.error('[share-receiver] Failed to process shared content:', err);
  }
}

/**
 * Initialize the share receiver.
 * Registers the global __GRAFT_SHARE_RECEIVED__ function that Kotlin calls.
 */
export function initShareReceiver(
  sendMessage: SendMessageFn,
  onCapture: CaptureCallback,
) {
  _sendMessage = sendMessage;
  _onCapture = onCapture;

  // Register the global callback that Kotlin's evaluateJavascript() calls
  (window as any).__GRAFT_SHARE_RECEIVED__ = (jsonString: string) => {
    try {
      const payload: SharePayload = JSON.parse(jsonString);
      handleSharePayload(payload);
    } catch (err) {
      console.error('[share-receiver] Failed to parse share payload:', err);
    }
  };

  // Check if there's a queued share intent that arrived before initialization
  if ((window as any).__GRAFT_PENDING_SHARE__) {
    const pending = (window as any).__GRAFT_PENDING_SHARE__;
    delete (window as any).__GRAFT_PENDING_SHARE__;
    handleSharePayload(pending);
  }
}

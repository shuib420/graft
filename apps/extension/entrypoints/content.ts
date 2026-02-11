import { defineContentScript } from 'wxt/utils/define-content-script';
import { capture } from '../lib/capture';
import type { CaptureContext, CaptureResult } from '../lib/capture';

export default defineContentScript({
  matches: ['<all_urls>'],

  main() {
    // Listen for messages from background/sidepanel
    browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      // Handle async responses
      handleMessage(message).then(sendResponse);
      return true; // keep channel open for async response
    });
  },
});

async function handleMessage(message: { type: string; data?: any }): Promise<any> {
  switch (message.type) {
    case 'GET_CONTEXT':
      return getPageContext();

    case 'CAPTURE_SELECTION':
      return captureCurrentSelection();

    case 'CAPTURE_IMAGE':
      return captureTargetImage(message.data);

    case 'CAPTURE_PAGE':
      return captureFullPage();

    case 'SHOW_TOAST':
      showToast(message.data.title, message.data.error);
      return;

    default:
      return null;
  }
}

/** Return current page URL, title, domain, and selection state. */
function getPageContext(): CaptureContext {
  const ctx: CaptureContext = {
    url: window.location.href,
    title: document.title,
    domain: window.location.hostname,
  };

  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) {
    ctx.selection = {
      text: selection.toString(),
      html: getSelectionHtml(selection),
    };
  }

  return ctx;
}

/** Capture the current text selection. Returns null if nothing is selected. */
function captureCurrentSelection(): CaptureResult | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return null;

  const ctx: CaptureContext = {
    url: window.location.href,
    title: document.title,
    domain: window.location.hostname,
    selection: {
      text: selection.toString(),
      html: getSelectionHtml(selection),
    },
  };

  return capture(ctx);
}

/** Capture a target image element by its source URL. */
function captureTargetImage(data: { src: string; alt?: string }): CaptureResult {
  const ctx: CaptureContext = {
    url: window.location.href,
    title: document.title,
    domain: window.location.hostname,
    targetElement: {
      tagName: 'IMG',
      src: data.src,
      alt: data.alt,
    },
  };

  return capture(ctx);
}

/** Capture the full page article via Readability. */
function captureFullPage(): CaptureResult {
  const ctx: CaptureContext = {
    url: window.location.href,
    title: document.title,
    domain: window.location.hostname,
  };

  return capture(ctx, document);
}

/** Extract the HTML content of a selection by cloning ranges into a temporary container. */
function getSelectionHtml(selection: Selection): string {
  const container = document.createElement('div');
  for (let i = 0; i < selection.rangeCount; i++) {
    container.appendChild(selection.getRangeAt(i).cloneContents());
  }
  return container.innerHTML;
}

// --- Toast notification ---

const TOAST_CSS = `
  :host {
    all: initial;
    position: fixed;
    bottom: 24px;
    right: 24px;
    z-index: 2147483647;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 16px;
    max-width: 360px;
    background: rgba(24, 24, 27, 0.92);
    color: #f4f4f5;
    font-size: 13px;
    line-height: 1.4;
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
    animation: slideIn 200ms ease-out;
  }
  .toast.error {
    background: rgba(127, 29, 29, 0.92);
  }
  .toast.out {
    animation: slideOut 150ms ease-in forwards;
  }
  .toast-icon {
    flex-shrink: 0;
    font-size: 15px;
  }
  .toast-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  @keyframes slideIn {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @keyframes slideOut {
    from { opacity: 1; transform: translateY(0); }
    to { opacity: 0; transform: translateY(8px); }
  }
  @media (prefers-reduced-motion: reduce) {
    .toast, .toast.out { animation: none; }
  }
`;

let currentToastHost: HTMLElement | null = null;

function showToast(title: string, error?: boolean): void {
  // Remove existing toast immediately
  if (currentToastHost) {
    currentToastHost.remove();
    currentToastHost = null;
  }

  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = TOAST_CSS;

  const toast = document.createElement('div');
  toast.className = error ? 'toast error' : 'toast';

  const icon = document.createElement('span');
  icon.className = 'toast-icon';
  icon.textContent = error ? '\u2718' : '\u2714';

  const text = document.createElement('span');
  text.className = 'toast-text';
  text.textContent = error ? title : `Saved: ${title}`;

  toast.appendChild(icon);
  toast.appendChild(text);
  shadow.appendChild(style);
  shadow.appendChild(toast);
  document.body.appendChild(host);
  currentToastHost = host;

  // Auto-dismiss
  setTimeout(() => {
    toast.classList.add('out');
    toast.addEventListener('animationend', () => {
      host.remove();
      if (currentToastHost === host) currentToastHost = null;
    });
    // Fallback removal if animationend doesn't fire (reduced motion)
    setTimeout(() => {
      host.remove();
      if (currentToastHost === host) currentToastHost = null;
    }, 200);
  }, 3000);
}

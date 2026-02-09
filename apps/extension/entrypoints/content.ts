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

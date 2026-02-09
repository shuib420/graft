import type { SnipAnchor } from '@kt/core';
import type { CaptureContext, CaptureResult } from './types';

/**
 * Derive a short title from selected text.
 * Takes the first ~80 characters, trims to the last word boundary,
 * and appends "..." if the text was truncated.
 */
function deriveTitle(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, ' ');
  if (trimmed.length <= 80) return trimmed;

  const cut = trimmed.slice(0, 80);
  const lastSpace = cut.lastIndexOf(' ');
  const title = lastSpace > 0 ? cut.slice(0, lastSpace) : cut;
  return title + '...';
}

/**
 * Build a SnipAnchor from the selection context.
 * textBefore, textAfter, and selector are placeholders for now --
 * a future version will extract surrounding DOM context for "view in context".
 */
function buildAnchor(_selection: { text: string; html: string }): SnipAnchor {
  return {
    selector: '',
    textBefore: '',
    textAfter: '',
  };
}

/** Capture selected text from the page. */
export function captureSelection(ctx: CaptureContext): CaptureResult {
  if (!ctx.selection?.text) throw new Error('No text selected');

  const source = {
    url: ctx.url,
    domain: ctx.domain,
    capturedAt: Date.now(),
    pageTitle: ctx.title,
  };

  const anchor = buildAnchor(ctx.selection);

  return {
    contentType: 'text',
    title: deriveTitle(ctx.selection.text),
    source,
    content: ctx.selection.html,
    cleanText: ctx.selection.text,
    anchor,
  };
}

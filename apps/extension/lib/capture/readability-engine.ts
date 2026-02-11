import { Readability } from '@mozilla/readability';
import type { CaptureContext, CaptureResult } from './types';

/** Extract a full article from the page using Mozilla Readability. */
export function capturePage(ctx: CaptureContext, doc: Document): CaptureResult {
  // Clone the document so Readability doesn't modify the live page
  const clone = doc.cloneNode(true) as Document;
  const reader = new Readability(clone);
  const article = reader.parse();

  const source = {
    url: ctx.url,
    domain: ctx.domain,
    capturedAt: Date.now(),
    pageTitle: ctx.title,
  };

  if (article) {
    return {
      contentType: 'text',
      title: article.title || ctx.title,
      source,
      content: article.content ?? '', // cleaned article HTML
      cleanText: article.textContent ?? '', // plain text
    };
  }

  // Fallback: use page title and basic body text
  return {
    contentType: 'text',
    title: ctx.title,
    source,
    content: doc.body?.innerHTML || '',
    cleanText: doc.body?.textContent?.trim() || '',
  };
}

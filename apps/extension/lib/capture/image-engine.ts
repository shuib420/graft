import type { CaptureContext, CaptureResult } from './types';

/**
 * Extract a human-readable filename from a URL path.
 * Returns null for data: URLs, blob: URLs, or when no filename can be determined.
 */
function filenameFromUrl(url: string): string | null {
  if (url.startsWith('data:') || url.startsWith('blob:')) return null;

  try {
    const pathname = new URL(url).pathname;
    const lastSegment = pathname.split('/').pop();
    if (!lastSegment) return null;

    // Strip the file extension
    const dotIndex = lastSegment.lastIndexOf('.');
    const name = dotIndex > 0 ? lastSegment.slice(0, dotIndex) : lastSegment;

    // Decode URI components and return, but only if there's something meaningful
    const decoded = decodeURIComponent(name).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

/** Capture an image element. */
export function captureImage(ctx: CaptureContext): CaptureResult {
  const el = ctx.targetElement;
  if (!el?.src) throw new Error('No image source');

  const title = el.alt || filenameFromUrl(el.src) || 'Image';

  const source = {
    url: ctx.url,
    domain: ctx.domain,
    capturedAt: Date.now(),
    pageTitle: ctx.title,
  };

  return {
    contentType: 'image',
    title,
    source,
    content: '', // no HTML content for images
    cleanText: el.alt || '',
    imageUrl: el.src,
  };
}

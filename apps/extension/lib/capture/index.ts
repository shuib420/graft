import type { ContentType } from '@kt/core';
import type { CaptureContext, CaptureResult } from './types';
import { captureSelection } from './selection-engine';
import { captureImage } from './image-engine';
import { capturePage } from './readability-engine';

export type { CaptureContext, CaptureResult } from './types';

/** Detect what type of capture to perform based on context. */
export function detectCaptureType(ctx: CaptureContext): ContentType {
  if (ctx.selection?.text) return 'text';
  if (ctx.targetElement?.tagName === 'IMG' && ctx.targetElement.src) return 'image';
  return 'text'; // fallback to full page
}

/** Run the appropriate capture engine based on context. */
export function capture(ctx: CaptureContext, doc?: Document): CaptureResult {
  if (ctx.selection?.text) {
    return captureSelection(ctx);
  }

  if (ctx.targetElement?.tagName === 'IMG' && ctx.targetElement.src) {
    return captureImage(ctx);
  }

  if (doc) {
    return capturePage(ctx, doc);
  }

  throw new Error(
    'Cannot determine capture type: no selection, no image target, and no document',
  );
}

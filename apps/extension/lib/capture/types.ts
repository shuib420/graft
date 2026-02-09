import type { ContentType, SnipSource, SnipAnchor } from '@kt/core';

/** Raw context gathered from the page before engine selection. */
export interface CaptureContext {
  url: string;
  title: string;
  domain: string;
  selection?: {
    text: string;
    html: string;
  };
  targetElement?: {
    tagName: string;
    src?: string;
    alt?: string;
    naturalWidth?: number;
    naturalHeight?: number;
  };
}

/** Result from a capture engine. */
export interface CaptureResult {
  contentType: ContentType;
  title: string;
  source: SnipSource;
  content: string; // primary content (HTML or text)
  cleanText: string; // plain text version for search indexing
  anchor?: SnipAnchor;
  imageUrl?: string; // for image captures
}

// ContentProcessor: Smart content detection and processing pipeline.
// Takes raw input (text, URLs, binary files) and produces CaptureReadyData
// that feeds into the existing SaveSnipDialog.

import type { SendMessageFn, CaptureReadyData, CaptureResult } from '@kt/ui';
import type { SnipData } from '@kt/core';

// --- Input classification ---

export type InputType =
  | 'url'
  | 'image'
  | 'video'
  | 'pdf'
  | 'file'
  | 'note';

export interface DetectedInput {
  type: InputType;
  url?: string;
  text?: string;
  base64?: string;
  filePath?: string;
  mimeType?: string;
  fileName?: string;
}

const URL_REGEX = /https?:\/\/[^\s<>"{}|\\^`[\]]+/i;
const VIDEO_DOMAINS = [
  'youtube.com', 'youtu.be', 'vimeo.com', 'dailymotion.com',
  'twitch.tv', 'tiktok.com',
];

function extractUrl(text: string): string | null {
  const match = text.match(URL_REGEX);
  return match ? match[0] : null;
}

function isVideoDomain(url: string): boolean {
  try {
    const hostname = new URL(url).hostname.replace(/^www\./, '');
    return VIDEO_DOMAINS.some((d) => hostname === d || hostname.endsWith('.' + d));
  } catch {
    return false;
  }
}

function getExtFromMime(mime: string): string {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'application/pdf': 'pdf',
    'text/html': 'html',
    'text/plain': 'txt',
  };
  return map[mime] || 'bin';
}

function getExtFromFilename(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : 'bin';
}

/** Classify raw input into a typed DetectedInput. */
export function detectInput(opts: {
  text?: string;
  base64?: string;
  filePath?: string;
  mimeType?: string;
  fileName?: string;
}): DetectedInput {
  const { text, base64, filePath, mimeType, fileName } = opts;

  // File on device (from share intent) or binary data with MIME type
  if ((filePath || base64) && mimeType) {
    if (mimeType.startsWith('image/')) {
      return { type: 'image', base64, filePath, mimeType, fileName };
    }
    if (mimeType.startsWith('video/')) {
      return { type: 'video', base64, filePath, mimeType, fileName };
    }
    if (mimeType === 'application/pdf') {
      return { type: 'pdf', base64, filePath, mimeType, fileName };
    }
    return { type: 'file', base64, filePath, mimeType, fileName };
  }

  // Text input — check for URL
  if (text) {
    const url = extractUrl(text);
    if (url) {
      return { type: 'url', url, text };
    }
    return { type: 'note', text };
  }

  // Fallback
  return { type: 'note', text: '' };
}

// --- Processing functions ---

/** Process a URL: fetch and extract metadata/content. */
async function processUrl(
  url: string,
  originalText: string | undefined,
  sendMessage: SendMessageFn,
): Promise<CaptureReadyData> {
  const domain = (() => {
    try { return new URL(url).hostname.replace(/^www\./, ''); }
    catch { return url; }
  })();

  const now = Date.now();

  // For video domains, try oEmbed
  if (isVideoDomain(url)) {
    return processVideoUrl(url, domain, now);
  }

  // For everything else, try to fetch and extract OG tags
  // We use the Tauri http plugin or fall back to simple metadata
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Graft/1.0)' },
      signal: AbortSignal.timeout(10000),
    });

    const contentType = response.headers.get('content-type') || '';

    // Image URL
    if (contentType.startsWith('image/')) {
      const blob = await response.arrayBuffer();
      const base64 = arrayBufferToBase64(blob);
      return processImage({ base64 }, contentType.split(';')[0], url.split('/').pop() || 'image', sendMessage, url);
    }

    // PDF URL
    if (contentType.includes('application/pdf')) {
      const blob = await response.arrayBuffer();
      const base64 = arrayBufferToBase64(blob);
      return processPdf({ base64 }, 'application/pdf', url.split('/').pop() || 'document.pdf', sendMessage, url);
    }

    // HTML — extract OG tags + Readability-style content
    if (contentType.includes('text/html') || contentType.includes('text/')) {
      const html = await response.text();
      return processHtml(html, url, domain, now, sendMessage);
    }

    // Other binary — treat as file
    const blob = await response.arrayBuffer();
    const base64 = arrayBufferToBase64(blob);
    const ext = getExtFromMime(contentType.split(';')[0]);
    return processGenericFile({ base64 }, contentType.split(';')[0], `download.${ext}`, sendMessage, url);
  } catch {
    // Fetch failed — still store the URL as a bookmark-style snip
    const captureResult: CaptureResult = {
      contentType: 'text',
      title: originalText || url,
      source: { url, domain, capturedAt: now, pageTitle: url },
      content: originalText || url,
      cleanText: originalText || url,
    };
    const snipData: SnipData = {
      contentType: 'text',
      source: captureResult.source,
      files: [],
    };
    return { captureResult, snipData };
  }
}

/** Extract Open Graph metadata and content from HTML. */
async function processHtml(
  html: string,
  url: string,
  domain: string,
  capturedAt: number,
  sendMessage: SendMessageFn,
): Promise<CaptureReadyData> {
  // Parse OG tags from HTML using a simple regex approach
  // (no DOM parser needed on this side)
  const ogTitle = extractMeta(html, 'og:title') || extractTag(html, 'title') || url;
  const ogDescription = extractMeta(html, 'og:description') || extractMeta(html, 'description') || '';
  const ogImage = extractMeta(html, 'og:image') || '';
  const ogAuthor = extractMeta(html, 'author') || '';

  // Extract readable text (simple: strip tags)
  const cleanText = stripHtml(html).slice(0, 10000);

  // Store the HTML content as a blob
  const htmlBase64 = btoa(unescape(encodeURIComponent(
    ogDescription || cleanText.slice(0, 5000)
  )));
  const blobResult = await sendMessage('BLOB_PUT', {
    base64: htmlBase64,
    mimeType: 'text/html',
  });

  const files = [{
    sha256: blobResult.sha256,
    mimeType: 'text/html',
    size: htmlBase64.length,
    role: 'primary' as const,
    path: '',
    filename: 'content.html',
  }];

  const captureResult: CaptureResult = {
    contentType: 'text',
    title: ogTitle,
    source: {
      url,
      domain,
      capturedAt,
      pageTitle: ogTitle,
      author: ogAuthor || undefined,
    },
    content: ogDescription || cleanText.slice(0, 500),
    cleanText: ogDescription || cleanText.slice(0, 500),
    imageUrl: ogImage || undefined,
  };

  const snipData: SnipData = {
    contentType: 'text',
    source: captureResult.source,
    files,
  };

  return { captureResult, snipData };
}

/** Process a known video domain URL via oEmbed. */
async function processVideoUrl(
  url: string,
  domain: string,
  capturedAt: number,
): Promise<CaptureReadyData> {
  let title = url;
  let thumbnailUrl: string | undefined;
  let author: string | undefined;

  // Try oEmbed for YouTube
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
    const resp = await fetch(oembedUrl, { signal: AbortSignal.timeout(5000) });
    if (resp.ok) {
      const data = await resp.json();
      title = data.title || title;
      thumbnailUrl = data.thumbnail_url;
      author = data.author_name;
    }
  } catch {
    // oEmbed failed, try generic fetch for OG tags
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Graft/1.0)' },
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const html = await resp.text();
        title = extractMeta(html, 'og:title') || extractTag(html, 'title') || title;
        thumbnailUrl = extractMeta(html, 'og:image') || undefined;
        author = extractMeta(html, 'author') || undefined;
      }
    } catch {
      // Give up on metadata
    }
  }

  const captureResult: CaptureResult = {
    contentType: 'video',
    title,
    source: {
      url,
      domain,
      capturedAt,
      pageTitle: title,
      author,
    },
    content: title,
    cleanText: title,
    imageUrl: thumbnailUrl,
  };

  const snipData: SnipData = {
    contentType: 'video',
    source: captureResult.source,
    files: [],
  };

  return { captureResult, snipData };
}

/** Process an image file. If filePath given, reference in place. Otherwise store from base64. */
async function processImage(
  input: { base64?: string; filePath?: string },
  mimeType: string,
  fileName: string,
  sendMessage: SendMessageFn,
  sourceUrl?: string,
): Promise<CaptureReadyData> {
  let sha256: string;
  let size: number;
  let storagePath: string | undefined;
  let contentUri: string | undefined;

  if (input.filePath) {
    // File exists on device — just hash it, no copy
    const result = await sendMessage('FILE_IMPORT', { sourcePath: input.filePath, mimeType });
    sha256 = result.sha256;
    size = result.size;
    contentUri = input.filePath;
  } else {
    const ext = getExtFromFilename(fileName) || getExtFromMime(mimeType);
    const result = await sendMessage('FILE_STORE', { base64: input.base64!, mimeType, extension: ext });
    sha256 = result.sha256;
    size = result.size;
    storagePath = result.path;
  }

  const domain = sourceUrl ? (() => {
    try { return new URL(sourceUrl).hostname.replace(/^www\./, ''); }
    catch { return ''; }
  })() : '';

  const now = Date.now();
  const title = fileName || 'Image';

  const captureResult: CaptureResult = {
    contentType: 'image',
    title,
    source: { url: sourceUrl || '', domain, capturedAt: now, pageTitle: title },
    content: '',
    cleanText: title,
  };

  const snipData: SnipData = {
    contentType: 'image',
    source: captureResult.source,
    files: [{
      sha256, mimeType, size,
      role: 'media' as const,
      path: storagePath || '',
      filename: fileName || 'image',
      storagePath,
      contentUri,
    }],
  };

  return { captureResult, snipData };
}

/** Process a video file. If filePath given, reference in place. Otherwise store from base64. */
async function processVideo(
  input: { base64?: string; filePath?: string },
  mimeType: string,
  fileName: string,
  sendMessage: SendMessageFn,
): Promise<CaptureReadyData> {
  let sha256: string;
  let size: number;
  let storagePath: string | undefined;
  let contentUri: string | undefined;

  if (input.filePath) {
    const result = await sendMessage('FILE_IMPORT', { sourcePath: input.filePath, mimeType });
    sha256 = result.sha256;
    size = result.size;
    contentUri = input.filePath;
  } else {
    const ext = getExtFromFilename(fileName) || getExtFromMime(mimeType);
    const result = await sendMessage('FILE_STORE', { base64: input.base64!, mimeType, extension: ext });
    sha256 = result.sha256;
    size = result.size;
    storagePath = result.path;
  }

  const now = Date.now();
  const title = fileName || 'Video';

  const captureResult: CaptureResult = {
    contentType: 'video',
    title,
    source: { url: '', domain: '', capturedAt: now, pageTitle: title },
    content: '',
    cleanText: title,
  };

  const snipData: SnipData = {
    contentType: 'video',
    source: captureResult.source,
    files: [{
      sha256, mimeType, size,
      role: 'media' as const,
      path: storagePath || '',
      filename: fileName || 'video',
      storagePath,
      contentUri,
    }],
  };

  return { captureResult, snipData };
}

/** Process a PDF file. If filePath given, reference in place. Otherwise store from base64. */
async function processPdf(
  input: { base64?: string; filePath?: string },
  mimeType: string,
  fileName: string,
  sendMessage: SendMessageFn,
  sourceUrl?: string,
): Promise<CaptureReadyData> {
  let sha256: string;
  let size: number;
  let storagePath: string | undefined;
  let contentUri: string | undefined;

  if (input.filePath) {
    const result = await sendMessage('FILE_IMPORT', { sourcePath: input.filePath, mimeType });
    sha256 = result.sha256;
    size = result.size;
    contentUri = input.filePath;
  } else {
    const result = await sendMessage('FILE_STORE', { base64: input.base64!, mimeType, extension: 'pdf' });
    sha256 = result.sha256;
    size = result.size;
    storagePath = result.path;
  }

  const domain = sourceUrl ? (() => {
    try { return new URL(sourceUrl).hostname.replace(/^www\./, ''); }
    catch { return ''; }
  })() : '';
  const now = Date.now();
  const title = fileName || 'Document';

  const captureResult: CaptureResult = {
    contentType: 'pdf',
    title,
    source: { url: sourceUrl || '', domain, capturedAt: now, pageTitle: title },
    content: '',
    cleanText: title,
  };

  const snipData: SnipData = {
    contentType: 'pdf',
    source: captureResult.source,
    files: [{
      sha256, mimeType, size,
      role: 'primary' as const,
      path: storagePath || '',
      filename: fileName || 'document.pdf',
      storagePath,
      contentUri,
    }],
  };

  return { captureResult, snipData };
}

/** Process a generic file. If filePath given, reference in place. Otherwise store from base64. */
async function processGenericFile(
  input: { base64?: string; filePath?: string },
  mimeType: string,
  fileName: string,
  sendMessage: SendMessageFn,
  sourceUrl?: string,
): Promise<CaptureReadyData> {
  let sha256: string;
  let size: number;
  let storagePath: string | undefined;
  let contentUri: string | undefined;

  if (input.filePath) {
    const result = await sendMessage('FILE_IMPORT', { sourcePath: input.filePath, mimeType });
    sha256 = result.sha256;
    size = result.size;
    contentUri = input.filePath;
  } else {
    const ext = getExtFromFilename(fileName) || getExtFromMime(mimeType);
    const result = await sendMessage('FILE_STORE', { base64: input.base64!, mimeType, extension: ext });
    sha256 = result.sha256;
    size = result.size;
    storagePath = result.path;
  }

  const now = Date.now();
  const title = fileName || 'File';

  const captureResult: CaptureResult = {
    contentType: 'file',
    title,
    source: { url: sourceUrl || '', domain: '', capturedAt: now, pageTitle: title },
    content: '',
    cleanText: title,
  };

  const snipData: SnipData = {
    contentType: 'file',
    source: captureResult.source,
    files: [{
      sha256, mimeType, size,
      role: 'primary' as const,
      path: storagePath || '',
      filename: fileName || 'file',
      storagePath,
      contentUri,
    }],
  };

  return { captureResult, snipData };
}

/** Process plain text as a note. */
async function processNote(
  text: string,
  sendMessage: SendMessageFn,
): Promise<CaptureReadyData> {
  const now = Date.now();

  // Store text content as blob
  const base64 = btoa(unescape(encodeURIComponent(text)));
  const blobResult = await sendMessage('BLOB_PUT', {
    base64,
    mimeType: 'text/plain',
  });

  const title = text.slice(0, 80).replace(/\n/g, ' ').trim() || 'Note';

  const captureResult: CaptureResult = {
    contentType: 'note',
    title,
    source: {
      url: '',
      domain: '',
      capturedAt: now,
      pageTitle: title,
    },
    content: text,
    cleanText: text,
  };

  const snipData: SnipData = {
    contentType: 'note',
    source: captureResult.source,
    files: [{
      sha256: blobResult.sha256,
      mimeType: 'text/plain',
      size: text.length,
      role: 'primary' as const,
      path: '',
      filename: 'note.txt',
    }],
  };

  return { captureResult, snipData };
}

// --- Main entry point ---

/**
 * Process any input into CaptureReadyData.
 * This is the main entry point for the content processor.
 */
export async function processContent(
  input: DetectedInput,
  sendMessage: SendMessageFn,
): Promise<CaptureReadyData> {
  const fileInput = { base64: input.base64, filePath: input.filePath };
  switch (input.type) {
    case 'url':
      return processUrl(input.url!, input.text, sendMessage);
    case 'image':
      return processImage(fileInput, input.mimeType!, input.fileName || 'image', sendMessage);
    case 'video':
      return processVideo(fileInput, input.mimeType!, input.fileName || 'video', sendMessage);
    case 'pdf':
      return processPdf(fileInput, input.mimeType!, input.fileName || 'document.pdf', sendMessage);
    case 'file':
      return processGenericFile(fileInput, input.mimeType!, input.fileName || 'file', sendMessage);
    case 'note':
      return processNote(input.text || '', sendMessage);
  }
}

// --- Utility helpers ---

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/** Extract meta content by property or name from raw HTML. */
function extractMeta(html: string, name: string): string | null {
  // Try property="name"
  const propRegex = new RegExp(
    `<meta[^>]+(?:property|name)=["'](?:og:)?${name}["'][^>]+content=["']([^"']+)["']`,
    'i',
  );
  let match = html.match(propRegex);
  if (match) return decodeHtmlEntities(match[1]);

  // Try content before property (reversed order)
  const revRegex = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:)?${name}["']`,
    'i',
  );
  match = html.match(revRegex);
  if (match) return decodeHtmlEntities(match[1]);

  return null;
}

/** Extract <title> tag content. */
function extractTag(html: string, tag: string): string | null {
  const regex = new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`, 'i');
  const match = html.match(regex);
  return match ? decodeHtmlEntities(match[1].trim()) : null;
}

/** Strip HTML tags to get plain text. */
function stripHtml(html: string): string {
  return html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/');
}

/** Read a File object as base64. */
export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      // Strip "data:...;base64," prefix
      const base64 = dataUrl.split(',')[1] || '';
      resolve(base64);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

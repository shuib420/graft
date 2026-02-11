// Monkey-patches console.log/warn/error to buffer entries for the debug panel.
// Original console methods still work — devtools output is unchanged.

import type { DebugLogEntry } from './types';
import { MAX_LOG_ENTRIES } from './types';

type Source = DebugLogEntry['source'];
type Level = DebugLogEntry['level'];

let buffer: DebugLogEntry[] = [];
let idCounter = 0;
let installedSource: Source | null = null;

const TAG_RE = /^\[([^\]]+)\]\s*/;

function stringify(args: unknown[]): string {
  return args
    .map((a) => {
      if (typeof a === 'string') return a;
      if (a instanceof Error) return `${a.message}`;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(' ');
}

function extractTag(message: string): { tag: string; rest: string } {
  const match = TAG_RE.exec(message);
  if (match) {
    return { tag: match[1], rest: message.slice(match[0].length) };
  }
  return { tag: '', rest: message };
}

function pushEntry(source: Source, level: Level, args: unknown[]): void {
  const raw = stringify(args);
  const { tag, rest } = extractTag(raw);

  const entry: DebugLogEntry = {
    id: ++idCounter,
    ts: Date.now(),
    source,
    level,
    tag,
    message: rest,
  };

  buffer.push(entry);
  if (buffer.length > MAX_LOG_ENTRIES) {
    buffer = buffer.slice(buffer.length - MAX_LOG_ENTRIES);
  }
}

/**
 * Install the log interceptor for the given context.
 * Safe to call multiple times — only installs once.
 */
export function installLogInterceptor(source: Source): void {
  if (installedSource !== null) return;
  installedSource = source;

  const origLog = console.log.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);

  console.log = (...args: unknown[]) => {
    pushEntry(source, 'log', args);
    origLog(...args);
  };

  console.warn = (...args: unknown[]) => {
    pushEntry(source, 'warn', args);
    origWarn(...args);
  };

  console.error = (...args: unknown[]) => {
    pushEntry(source, 'error', args);
    origError(...args);
  };
}

/**
 * Return all buffered entries and clear the buffer.
 */
export function getAndDrainLogs(): DebugLogEntry[] {
  const drained = buffer;
  buffer = [];
  return drained;
}

/**
 * Clear all buffered entries without returning them.
 */
export function clearLogs(): void {
  buffer = [];
}

// Tracks Chrome message flow (direction, timing, success/failure) for the debug panel.

import type { DebugMessageEntry } from './types';
import { MAX_MESSAGE_ENTRIES } from './types';

let buffer: DebugMessageEntry[] = [];
let idCounter = 0;

function summarizeData(data: unknown): string {
  if (data == null) return '';
  if (typeof data === 'string') return data.slice(0, 300);
  try {
    const s = JSON.stringify(data);
    return s.length > 300 ? s.slice(0, 297) + '...' : s;
  } catch {
    return String(data);
  }
}

function pushEntry(entry: DebugMessageEntry): void {
  buffer.push(entry);
  if (buffer.length > MAX_MESSAGE_ENTRIES) {
    buffer = buffer.slice(buffer.length - MAX_MESSAGE_ENTRIES);
  }
}

/**
 * Wrap a message-sending function to track outgoing messages.
 * Returns a wrapped version with the same signature.
 */
export function trackSender<T extends (msg: { type: string; data?: any }) => Promise<any>>(
  fn: T,
  direction: string,
): T {
  const wrapped = async (msg: { type: string; data?: any }): Promise<any> => {
    // Skip tracking debug messages to avoid noise
    if (msg.type.startsWith('DEBUG_')) return fn(msg);

    const entryId = ++idCounter;
    const start = Date.now();

    const entry: DebugMessageEntry = {
      id: entryId,
      ts: start,
      direction,
      messageType: msg.type,
      dataSummary: summarizeData(msg.data),
      durationMs: null,
      success: null,
    };

    try {
      const result = await fn(msg);
      entry.durationMs = Date.now() - start;
      entry.success = true;
      entry.responseSummary = summarizeData(result);
      pushEntry(entry);
      return result;
    } catch (err) {
      entry.durationMs = Date.now() - start;
      entry.success = false;
      entry.error = err instanceof Error ? err.message : String(err);
      entry.responseSummary = entry.error;
      pushEntry(entry);
      throw err;
    }
  };
  return wrapped as T;
}

/**
 * Record an incoming message (fire-and-forget, no timing).
 */
export function trackIncoming(direction: string, messageType: string, data?: unknown): void {
  if (messageType.startsWith('DEBUG_')) return;

  pushEntry({
    id: ++idCounter,
    ts: Date.now(),
    direction,
    messageType,
    dataSummary: summarizeData(data),
    durationMs: null,
    success: null,
  });
}

/**
 * Return all buffered entries and clear the buffer.
 */
export function getAndDrainMessages(): DebugMessageEntry[] {
  const drained = buffer;
  buffer = [];
  return drained;
}

/**
 * Clear all buffered entries.
 */
export function clearMessages(): void {
  buffer = [];
}

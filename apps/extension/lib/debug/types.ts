// Debug panel shared types and constants

export interface DebugLogEntry {
  id: number;
  ts: number;
  source: 'background' | 'offscreen' | 'sidepanel';
  level: 'log' | 'warn' | 'error';
  tag: string;
  message: string;
}

export interface DebugMessageEntry {
  id: number;
  ts: number;
  direction: string;
  messageType: string;
  dataSummary: string;
  durationMs: number | null;
  success: boolean | null;
  error?: string;
  responseSummary?: string;
}

export interface DebugCollectResponse {
  logs: DebugLogEntry[];
  messages: DebugMessageEntry[];
}

export const MAX_LOG_ENTRIES = 500;
export const MAX_MESSAGE_ENTRIES = 200;
export const POLL_INTERVAL_MS = 1000;

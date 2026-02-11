import { useState, useEffect, useRef, useCallback, useMemo } from 'preact/hooks';
import { sendMessage } from '../../../lib/messages';
import type { SeedingInfo } from '../../../lib/messages';
import { getAndDrainLogs } from '../../../lib/debug/log-interceptor';
import type { DebugLogEntry, DebugMessageEntry } from '../../../lib/debug/types';
import { POLL_INTERVAL_MS } from '../../../lib/debug/types';

type SourceFilter = 'background' | 'offscreen' | 'sidepanel';
type LevelFilter = 'log' | 'warn' | 'error';
type TimelineEntry =
  | { kind: 'log'; entry: DebugLogEntry }
  | { kind: 'msg'; entry: DebugMessageEntry };

function pad2(n: number): string {
  return n < 10 ? '0' + n : '' + n;
}

function formatTs(ts: number): string {
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

function formatCopyLine(item: TimelineEntry): string {
  if (item.kind === 'log') {
    const e = item.entry;
    const level = e.level.toUpperCase().padEnd(5);
    const src = e.source.padEnd(11);
    const tag = e.tag ? `[${e.tag}] ` : '';
    return `${formatTs(e.ts)} ${level} ${src} ${tag}${e.message}`;
  } else {
    const e = item.entry;
    const dur = e.durationMs != null ? ` (${e.durationMs}ms)` : '';
    const status = e.success === true ? ' OK' : e.success === false ? ` ERR: ${e.error ?? 'unknown'}` : '';
    const resp = e.responseSummary ? `\n  -> ${e.responseSummary}` : '';
    return `${formatTs(e.ts)} MSG   ${e.direction.padEnd(20)} ${e.messageType}${dur}${status}${resp}`;
  }
}

function durationClass(ms: number): string {
  if (ms < 100) return 'debug-duration-fast';
  if (ms <= 1000) return 'debug-duration-medium';
  return 'debug-duration-slow';
}

function matchesSearch(item: TimelineEntry, q: string): boolean {
  if (!q) return true;
  const lower = q.toLowerCase();
  if (item.kind === 'log') {
    const e = item.entry;
    return (
      e.message.toLowerCase().includes(lower) ||
      e.tag.toLowerCase().includes(lower) ||
      e.source.toLowerCase().includes(lower)
    );
  } else {
    const e = item.entry;
    return (
      e.messageType.toLowerCase().includes(lower) ||
      e.dataSummary.toLowerCase().includes(lower) ||
      e.direction.toLowerCase().includes(lower) ||
      (e.responseSummary ?? '').toLowerCase().includes(lower)
    );
  }
}

interface Props {
  onClose: () => void;
}

const STATUS_POLL_MS = 2000;

export function DebugPanel({ onClose }: Props) {
  const [logs, setLogs] = useState<DebugLogEntry[]>([]);
  const [messages, setMessages] = useState<DebugMessageEntry[]>([]);
  const [sources, setSources] = useState<Set<SourceFilter>>(
    new Set(['background', 'offscreen', 'sidepanel']),
  );
  const [levels, setLevels] = useState<Set<LevelFilter>>(
    new Set(['log', 'warn', 'error']),
  );
  const [activeTags, setActiveTags] = useState<Set<string> | null>(null); // null = show all
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const logAreaRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef(true);

  // P2P status bar state
  const [p2pConnected, setP2pConnected] = useState(false);
  const [p2pSeeds, setP2pSeeds] = useState<SeedingInfo[]>([]);

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 200);
    return () => clearTimeout(t);
  }, [search]);

  // Poll for logs from background + offscreen every 1s
  useEffect(() => {
    let timer: ReturnType<typeof setInterval>;

    async function poll() {
      try {
        const spLogs = getAndDrainLogs();
        const remote = await sendMessage('DEBUG_GET_LOGS', {});

        setLogs((prev) => [...prev, ...remote.logs, ...spLogs]);
        setMessages((prev) => [...prev, ...remote.messages]);
      } catch {
        const spLogs = getAndDrainLogs();
        if (spLogs.length > 0) {
          setLogs((prev) => [...prev, ...spLogs]);
        }
      }
    }

    poll();
    timer = setInterval(poll, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  // Poll P2P seed status every 2s
  useEffect(() => {
    let timer: ReturnType<typeof setInterval>;

    async function pollStatus() {
      try {
        const result = await sendMessage('P2P_SEED_STATUS', {});
        setP2pConnected(result.connected);
        setP2pSeeds(result.seeds);
      } catch {
        setP2pConnected(false);
        setP2pSeeds([]);
      }
    }

    pollStatus();
    timer = setInterval(pollStatus, STATUS_POLL_MS);
    return () => clearInterval(timer);
  }, []);

  // Auto-scroll to bottom when new entries arrive
  useEffect(() => {
    if (autoScrollRef.current && logAreaRef.current) {
      logAreaRef.current.scrollTop = logAreaRef.current.scrollHeight;
    }
  }, [logs, messages]);

  function handleScroll() {
    const el = logAreaRef.current;
    if (!el) return;
    autoScrollRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  }

  function toggleSource(s: SourceFilter) {
    setSources((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  }

  function toggleLevel(l: LevelFilter) {
    setLevels((prev) => {
      const next = new Set(prev);
      if (next.has(l)) next.delete(l);
      else next.add(l);
      return next;
    });
  }

  const toggleTag = useCallback((tag: string) => {
    setActiveTags((prev) => {
      if (prev === null) {
        // First click: show only this tag
        return new Set([tag]);
      }
      const next = new Set(prev);
      if (next.has(tag)) {
        next.delete(tag);
        // If empty, go back to "show all"
        return next.size === 0 ? null : next;
      } else {
        next.add(tag);
        return next;
      }
    });
  }, []);

  function resetTags() {
    setActiveTags(null);
  }

  function toggleExpand(key: string) {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function handleClear() {
    setLogs([]);
    setMessages([]);
    setExpandedRows(new Set());
    sendMessage('DEBUG_CLEAR_LOGS', {}).catch(() => {});
  }

  // Discover unique tags from logs
  const allTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const entry of logs) {
      if (entry.tag) tagSet.add(entry.tag);
    }
    return Array.from(tagSet).sort();
  }, [logs]);

  // Build filtered timeline
  const timeline: TimelineEntry[] = [];

  for (const entry of logs) {
    if (!sources.has(entry.source)) continue;
    if (!levels.has(entry.level)) continue;
    if (activeTags !== null && entry.tag && !activeTags.has(entry.tag)) continue;
    if (activeTags !== null && !entry.tag) continue; // hide untagged when filtering by tag
    timeline.push({ kind: 'log', entry });
  }
  for (const entry of messages) {
    // Hide messages when tag filtering is active (messages don't have tags)
    if (activeTags !== null) continue;
    timeline.push({ kind: 'msg', entry });
  }

  timeline.sort((a, b) => a.entry.ts - b.entry.ts);

  // Apply search filter
  const filtered = debouncedSearch
    ? timeline.filter((item) => matchesSearch(item, debouncedSearch))
    : timeline;

  function handleCopy() {
    const text = filtered.map(formatCopyLine).join('\n');
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  const sourceLabels: { key: SourceFilter; label: string }[] = [
    { key: 'background', label: 'BG' },
    { key: 'offscreen', label: 'OS' },
    { key: 'sidepanel', label: 'SP' },
  ];

  const levelLabels: { key: LevelFilter; label: string }[] = [
    { key: 'log', label: 'Log' },
    { key: 'warn', label: 'Warn' },
    { key: 'error', label: 'Err' },
  ];

  const totalPeers = p2pSeeds.reduce((sum, s) => sum + s.numPeers, 0);

  return (
    <div class="debug-panel">
      {/* Status bar */}
      <div class="debug-status-bar">
        <span class={`debug-status-dot ${p2pConnected ? 'connected' : 'disconnected'}`} />
        <span class="debug-status-label">
          {p2pConnected ? 'Connected' : 'Disconnected'}
        </span>
        <span class="debug-status-stats">
          {p2pSeeds.length} seed{p2pSeeds.length !== 1 ? 's' : ''}
          {' / '}
          {totalPeers} peer{totalPeers !== 1 ? 's' : ''}
        </span>
      </div>

      {/* Toolbar: source/level filters + search + actions */}
      <div class="debug-toolbar">
        <div class="debug-filters">
          {sourceLabels.map(({ key, label }) => (
            <button
              key={key}
              class={`debug-chip debug-chip-source-${key}${sources.has(key) ? ' active' : ''}`}
              onClick={() => toggleSource(key)}
            >
              {label}
            </button>
          ))}
          <span class="debug-sep">|</span>
          {levelLabels.map(({ key, label }) => (
            <button
              key={key}
              class={`debug-chip debug-chip-level-${key}${levels.has(key) ? ' active' : ''}`}
              onClick={() => toggleLevel(key)}
            >
              {label}
            </button>
          ))}
          <span class="debug-sep">|</span>
          <input
            type="text"
            class="debug-search"
            placeholder="Search..."
            value={search}
            onInput={(e) => setSearch((e.target as HTMLInputElement).value)}
          />
        </div>
        <div class="debug-actions">
          <button class="btn btn-ghost btn-sm" onClick={handleCopy}>
            {copied ? 'Copied!' : 'Copy'}
          </button>
          <button class="btn btn-ghost btn-sm" onClick={handleClear}>
            Clear
          </button>
          <button class="btn btn-ghost btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      {/* Tag filter chips */}
      {allTags.length > 0 && (
        <div class="debug-tag-filters">
          <button
            class={`debug-tag-chip${activeTags === null ? ' active' : ''}`}
            onClick={resetTags}
          >
            All
          </button>
          {allTags.map((tag) => (
            <button
              key={tag}
              class={`debug-tag-chip${activeTags?.has(tag) ? ' active' : ''}`}
              onClick={() => toggleTag(tag)}
            >
              {tag}
            </button>
          ))}
        </div>
      )}

      {/* Log area */}
      <div class="debug-log-area" ref={logAreaRef} onScroll={handleScroll}>
        {filtered.length === 0 && (
          <div class="debug-empty">No log entries yet</div>
        )}
        {filtered.map((item) => {
          if (item.kind === 'log') {
            const e = item.entry;
            const key = `l-${e.source}-${e.id}`;
            const expanded = expandedRows.has(key);
            return (
              <div
                key={key}
                class={`debug-log-row debug-source-${e.source} debug-level-${e.level}${expanded ? ' debug-row-expanded' : ''}`}
                onClick={() => toggleExpand(key)}
              >
                <div class="debug-row-main">
                  <span class="debug-ts">{formatTs(e.ts)}</span>
                  <span class={`debug-level-badge debug-level-${e.level}`}>
                    {e.level.toUpperCase()}
                  </span>
                  <span class="debug-source">{e.source.slice(0, 2).toUpperCase()}</span>
                  {e.tag && <span class="debug-tag">[{e.tag}]</span>}
                  <span class="debug-message">{e.message}</span>
                </div>
              </div>
            );
          } else {
            const e = item.entry;
            const key = `m-${e.id}`;
            const expanded = expandedRows.has(key);
            return (
              <div
                key={key}
                class={`debug-msg-row${expanded ? ' debug-row-expanded' : ''}`}
                onClick={() => toggleExpand(key)}
              >
                <div class="debug-row-main">
                  <span class="debug-ts">{formatTs(e.ts)}</span>
                  <span class="debug-level-badge debug-level-msg">MSG</span>
                  <span class="debug-direction">{e.direction}</span>
                  <span class="debug-msg-type">{e.messageType}</span>
                  {e.durationMs != null && (
                    <span class={`debug-duration ${durationClass(e.durationMs)}`}>
                      {e.durationMs}ms
                    </span>
                  )}
                  {e.success === true && <span class="debug-ok">OK</span>}
                  {e.success === false && (
                    <span class="debug-err">{e.error ?? 'ERR'}</span>
                  )}
                </div>
                {e.dataSummary && (
                  <div class="debug-data-line">{e.dataSummary}</div>
                )}
                {expanded && e.responseSummary && (
                  <div class="debug-data-line debug-response-line">
                    {'-> '}{e.responseSummary}
                  </div>
                )}
              </div>
            );
          }
        })}
      </div>
    </div>
  );
}

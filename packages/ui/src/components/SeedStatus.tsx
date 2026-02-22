import { useState, useEffect, useRef } from 'preact/hooks';
import { useSendMessage } from '../messaging';
import type { SeedingInfo } from '../messaging';
import { encode as qrEncode } from 'uqr';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function QRCode({ value, size = 160 }: { value: string; size?: number }) {
  const { data } = qrEncode(value);
  const modules = data.length;
  const cellSize = size / modules;

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <rect width={size} height={size} fill="white" />
      {data.map((row, y) =>
        row.map((cell, x) =>
          cell ? (
            <rect
              key={`${x}-${y}`}
              x={x * cellSize}
              y={y * cellSize}
              width={cellSize}
              height={cellSize}
              fill="black"
            />
          ) : null,
        ),
      )}
    </svg>
  );
}

interface SeedStatusProps {
  address?: string | null;
}

const TRACKERS = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.webtorrent.dev',
];

function buildMagnetURI(infoHash: string): string {
  const params = [`xt=urn:btih:${infoHash}`];
  for (const tr of TRACKERS) {
    params.push(`tr=${encodeURIComponent(tr)}`);
  }
  return `magnet:?${params.join('&')}`;
}

export function SeedStatus({ address }: SeedStatusProps) {
  const sendMessage = useSendMessage();
  const [connected, setConnected] = useState(false);
  const [seeds, setSeeds] = useState<SeedingInfo[]>([]);
  const [copied, setCopied] = useState(false);
  const [showQR, setShowQR] = useState(false);
  const [showSeeds, setShowSeeds] = useState(false);
  const [copiedMagnet, setCopiedMagnet] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    pollStatus();
    intervalRef.current = setInterval(pollStatus, 10_000);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, []);

  async function pollStatus() {
    try {
      const result = await sendMessage('P2P_SEED_STATUS', {});
      setConnected(result.connected);
      setSeeds(result.seeds);
    } catch {
      setConnected(false);
      setSeeds([]);
    }
  }

  async function copyAddress() {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback: select text
    }
  }

  async function copyMagnetForSeed(infoHash: string) {
    const magnet = buildMagnetURI(infoHash);
    try {
      await navigator.clipboard.writeText(magnet);
      setCopiedMagnet(infoHash);
      setTimeout(() => setCopiedMagnet(null), 2000);
    } catch {
      console.log('[SeedStatus] Magnet URI:', magnet);
    }
  }

  const totalPeers = seeds.reduce((sum, s) => sum + s.numPeers, 0);
  const totalUploaded = seeds.reduce((sum, s) => sum + s.uploaded, 0);

  return (
    <div class="seed-status-bar">
      {address && (
        <div class="seed-status-address">
          <span
            class="seed-status-address-content"
            onClick={copyAddress}
            title="Click to copy your address"
          >
            <span class="seed-status-address-label">My address:</span>
            <span class="seed-status-address-value">
              {address.slice(0, 8)}...{address.slice(-8)}
            </span>
            <span class="seed-status-copy">
              {copied ? '\u2713' : '\u{1F4CB}'}
            </span>
          </span>
          <button
            class="btn btn-icon seed-status-qr-btn"
            onClick={() => setShowQR(!showQR)}
            title="Show QR code"
          >
            {'\u2587\u2587\n\u2587\u2587'}
          </button>
        </div>
      )}
      {showQR && address && (
        <div class="dialog-backdrop" onClick={() => setShowQR(false)}>
          <div class="dialog seed-status-qr-dialog" onClick={(e: Event) => e.stopPropagation()}>
            <h2 class="dialog-title">Share your address</h2>
            <div class="seed-status-qr-wrap">
              <QRCode value={`graft://${address}`} size={180} />
            </div>
            <div class="seed-status-qr-address">{address}</div>
            <div class="dialog-actions">
              <button class="btn btn-secondary btn-sm" onClick={() => setShowQR(false)}>
                Close
              </button>
              <button class="btn btn-primary btn-sm" onClick={copyAddress}>
                {copied ? 'Copied!' : 'Copy address'}
              </button>
            </div>
          </div>
        </div>
      )}
      <div
        class="seed-status"
        onClick={() => seeds.length > 0 && setShowSeeds(!showSeeds)}
        style={seeds.length > 0 ? 'cursor: pointer;' : ''}
      >
        <span
          class={`seed-status-dot ${connected ? 'connected' : 'disconnected'}`}
          title={connected ? 'Relay connected' : 'Relay disconnected'}
        />
        <span class="seed-status-text">
          {seeds.length > 0
            ? `Seeding: ${seeds.length} tree${seeds.length !== 1 ? 's' : ''} | ${totalPeers} peer${totalPeers !== 1 ? 's' : ''} | ${formatBytes(totalUploaded)} up`
            : connected
              ? 'Connected, no seeds'
              : 'Not connected'}
        </span>
        {seeds.length > 0 && (
          <span class="seed-status-expand">{showSeeds ? '\u25BC' : '\u25B6'}</span>
        )}
      </div>
      {showSeeds && seeds.length > 0 && (
        <div class="seed-details">
          {seeds.map((s) => (
            <div key={s.infoHash} class="seed-detail-row">
              <span class="seed-detail-id" title={s.treeId}>
                {s.treeId === '__forest__' ? 'Forest' : s.treeId.slice(0, 12)}
              </span>
              <span class="seed-detail-hash" title={s.infoHash}>
                {s.infoHash.slice(0, 8)}...
              </span>
              <span class="seed-detail-peers">
                {s.numPeers}p
              </span>
              <button
                class="btn btn-icon btn-xs"
                title={copiedMagnet === s.infoHash ? 'Copied!' : 'Copy magnet URI'}
                onClick={(e: Event) => {
                  e.stopPropagation();
                  copyMagnetForSeed(s.infoHash);
                }}
              >
                {copiedMagnet === s.infoHash ? '\u2713' : '\u{1F9F2}'}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

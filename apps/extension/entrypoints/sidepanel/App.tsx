import { useState, useEffect, useCallback } from 'preact/hooks';
import { getShortAddress, generateIdentity } from '@kt/core';
import type { Identity } from '@kt/core';

interface TorrentState {
  type?: string;
  magnetURI?: string;
  infoHash?: string;
  uploaded?: number;
  numPeers?: number;
  error?: string;
}

export function App() {
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [torrent, setTorrent] = useState<TorrentState>({});
  const [spikeRunning, setSpikeRunning] = useState(false);

  useEffect(() => {
    const id = generateIdentity();
    setIdentity(id);
  }, []);

  // Poll torrent state from background
  useEffect(() => {
    if (!spikeRunning) return;
    const interval = setInterval(() => {
      chrome.runtime.sendMessage({ type: 'GET_TORRENT_STATE' }, (state) => {
        if (state && !chrome.runtime.lastError) {
          setTorrent(state);
        }
      });
    }, 2000);
    return () => clearInterval(interval);
  }, [spikeRunning]);

  const startSpike = useCallback(() => {
    setSpikeRunning(true);
    chrome.runtime.sendMessage({ type: 'START_SPIKE' }, (response) => {
      if (chrome.runtime.lastError) {
        setTorrent({ error: chrome.runtime.lastError.message });
      }
      console.log('Spike started:', response);
    });
  }, []);

  return (
    <div style={{ padding: '16px', fontFamily: 'system-ui, sans-serif', fontSize: '14px' }}>
      <h1 style={{ fontSize: '18px', margin: '0 0 16px' }}>Graft</h1>

      {identity && (
        <p style={{ fontSize: '12px', color: '#666', marginBottom: '16px' }}>
          {getShortAddress(identity)}
        </p>
      )}

      <div style={{ borderTop: '1px solid #eee', paddingTop: '16px' }}>
        <h2 style={{ fontSize: '14px', margin: '0 0 8px', fontWeight: 600 }}>
          WebTorrent Spike
        </h2>

        {!spikeRunning ? (
          <button
            onClick={startSpike}
            style={{
              padding: '8px 16px',
              background: '#333',
              color: '#fff',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '13px',
            }}
          >
            Seed test file
          </button>
        ) : (
          <div>
            {torrent.error && (
              <p style={{ color: 'red' }}>Error: {torrent.error}</p>
            )}
            {torrent.magnetURI ? (
              <div>
                <p style={{ color: 'green', marginBottom: '8px' }}>Seeding</p>
                <div style={{ fontSize: '12px', wordBreak: 'break-all', background: '#f5f5f5', padding: '8px', borderRadius: '4px', marginBottom: '8px' }}>
                  {torrent.magnetURI}
                </div>
                <p style={{ fontSize: '12px', color: '#666' }}>
                  Peers: {torrent.numPeers ?? 0} | Uploaded: {formatBytes(torrent.uploaded ?? 0)}
                </p>
              </div>
            ) : (
              <p style={{ color: '#888' }}>Starting WebTorrent...</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

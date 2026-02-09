import WebTorrent from 'webtorrent';

let client: InstanceType<typeof WebTorrent> | null = null;

function getClient(): InstanceType<typeof WebTorrent> {
  if (!client) {
    client = new WebTorrent({ dht: false, lsd: false, utp: false });
    console.log('[offscreen] WebTorrent client created');

    client.on('error', (err: Error) => {
      console.error('[offscreen] WebTorrent error:', err.message);
      sendToBackground({ type: 'TORRENT_ERROR', error: err.message });
    });
  }
  return client;
}

// Listen for commands from service worker
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  console.log('[offscreen] received message:', message.type);

  switch (message.type) {
    case 'SEED_TEST': {
      seedTestFile();
      sendResponse({ ok: true });
      return false;
    }
    case 'GET_STATUS': {
      sendResponse(getStatus());
      return false;
    }
    case 'DESTROY': {
      destroy();
      sendResponse({ ok: true });
      return false;
    }
    default:
      return false;
  }
});

function seedTestFile() {
  const wt = getClient();
  const testContent = `Graft spike test - ${new Date().toISOString()}\nThis file is being seeded via WebTorrent from a Chrome MV3 offscreen document.`;
  const buf = new TextEncoder().encode(testContent);
  const file = new File([buf], 'graft-spike-test.txt', { type: 'text/plain' });

  wt.seed(file as any, { announce: ['wss://tracker.openwebtorrent.com', 'wss://tracker.btorrent.xyz', 'wss://tracker.files.fm:7073/announce'] }, (torrent) => {
    console.log('[offscreen] Seeding:', torrent.magnetURI);

    // Log tracker events
    torrent.on('warning', (err: Error) => console.warn('[offscreen] torrent warning:', err.message));
    torrent.on('error', (err: Error) => console.error('[offscreen] torrent error:', err.message));
    torrent.on('wire', (wire: any) => console.log('[offscreen] new peer connected:', wire.peerId));
    torrent.on('upload', (bytes: number) => console.log('[offscreen] uploaded', bytes, 'bytes'));

    // Log tracker-specific events
    const disc = (torrent as any).discovery;
    if (disc?.tracker) {
      disc.tracker.on('peer', (addr: string) => console.log('[offscreen] tracker found peer:', addr));
      disc.tracker.on('warning', (err: Error) => console.warn('[offscreen] tracker warning:', err.message));
      disc.tracker.on('error', (err: Error) => console.error('[offscreen] tracker error:', err.message));
      disc.tracker.on('update', (data: any) => console.log('[offscreen] tracker update:', JSON.stringify(data)));
    } else {
      console.warn('[offscreen] No tracker discovery available');
    }

    sendToBackground({
      type: 'SEEDING',
      magnetURI: torrent.magnetURI,
      infoHash: torrent.infoHash,
    });

    // Report stats periodically
    const interval = setInterval(() => {
      if (torrent.destroyed) {
        clearInterval(interval);
        return;
      }
      sendToBackground({
        type: 'STATS',
        infoHash: torrent.infoHash,
        uploaded: torrent.uploaded,
        numPeers: torrent.numPeers,
        ratio: torrent.ratio,
      });
    }, 5000);
  });
}

function getStatus() {
  if (!client) return { running: false, torrents: [] };
  return {
    running: true,
    torrents: client.torrents.map((t) => ({
      infoHash: t.infoHash,
      magnetURI: t.magnetURI,
      uploaded: t.uploaded,
      numPeers: t.numPeers,
    })),
  };
}

function destroy() {
  if (client) {
    client.destroy();
    client = null;
    console.log('[offscreen] WebTorrent client destroyed');
  }
}

function sendToBackground(msg: Record<string, unknown>) {
  chrome.runtime.sendMessage(msg).catch(() => {
    // Background may not be listening, ignore
  });
}

console.log('[offscreen] Offscreen document loaded, waiting for commands');

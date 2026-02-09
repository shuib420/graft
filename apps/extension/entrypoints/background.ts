export default defineBackground(() => {
  console.log('Graft service worker started');

  let offscreenReady = false;

  // Register context menu
  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({
      id: 'snip-selection',
      title: 'Snip to tree',
      contexts: ['selection'],
    });
  });

  // Handle context menu clicks
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === 'snip-selection' && tab?.id) {
      console.log('Snip selection:', info.selectionText?.slice(0, 100));
    }
  });

  // --- Offscreen document management ---

  async function ensureOffscreen() {
    // @ts-expect-error - chrome.offscreen types may not be in WXT's type defs
    const existing = await chrome.offscreen.hasDocument?.();
    if (existing) {
      offscreenReady = true;
      return;
    }
    try {
      // @ts-expect-error
      await chrome.offscreen.createDocument({
        url: '/offscreen.html',
        reasons: ['WEB_RTC'],
        justification: 'WebTorrent P2P seeding requires WebRTC connections',
      });
      offscreenReady = true;
      console.log('Offscreen document created');
    } catch (err) {
      console.error('Failed to create offscreen document:', err);
    }
  }

  async function sendToOffscreen(message: Record<string, unknown>) {
    await ensureOffscreen();
    return chrome.runtime.sendMessage(message);
  }

  // --- Message relay: sidepanel/popup → background → offscreen ---

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Messages from the offscreen doc (no tab, no url starting with chrome-extension side panel)
    if (message.type === 'SEEDING' || message.type === 'STATS' || message.type === 'TORRENT_ERROR') {
      // Store latest state for side panel to query
      torrentState = { ...torrentState, ...message };
      return false;
    }

    // Commands from side panel
    if (message.type === 'START_SPIKE') {
      sendToOffscreen({ type: 'SEED_TEST' }).then(sendResponse).catch((e: Error) =>
        sendResponse({ error: e.message }),
      );
      return true; // async response
    }

    if (message.type === 'GET_TORRENT_STATE') {
      sendResponse(torrentState);
      return false;
    }

    return false;
  });

  let torrentState: Record<string, unknown> = {};
});

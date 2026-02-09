# SPEC-004: Extension Architecture

> Chrome/Firefox extension internals: Manifest V3 structure, component communication,
> offscreen document lifecycle, side panel, content script injection, and storage strategy.
> References: SPEC-001 (Data Model), SPEC-002 (Capture System), SPEC-003 (P2P Network).

**Status:** DRAFT
**Version:** 0.1
**Last Updated:** 2026-02-04

---

## 1. Design Principles

1. **MV3-native.** Built for Manifest V3 from day one. No MV2 shims or workarounds that will break.
2. **Component isolation.** Each extension component (service worker, content script, offscreen doc, side panel, popup) has a single responsibility and communicates via typed messages.
3. **Service worker is the coordinator.** It receives events, dispatches to the right component, and never does heavy work itself (it's ephemeral — Chrome kills it after ~30 seconds of inactivity).
4. **Offscreen document is the engine.** WebTorrent, LLM inference, OCR, and torrent packaging all run here. It stays alive as long as WebRTC connections exist.
5. **Side panel is the home.** The persistent tree browser. Always accessible, never in the way.

---

## 2. Component Map

```
┌─────────────────────────────────────────────────────────────────┐
│ CHROME EXTENSION (Manifest V3)                                   │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  ┌─────────────────────────────────┐                             │
│  │ Service Worker (background.ts)  │                             │
│  │ ─────────────────────────────── │                             │
│  │ • Event listener & dispatcher   │                             │
│  │ • Context menu registration     │                             │
│  │ • Keyboard shortcut handler     │                             │
│  │ • Alarm scheduling (republish)  │                             │
│  │ • Tab/navigation events         │                             │
│  │ • Message router                │                             │
│  │ • Extension lifecycle           │                             │
│  │                                 │                             │
│  │ DOES NOT: run WebTorrent,       │                             │
│  │ access DOM, do heavy compute    │                             │
│  └──────────┬──────────────────────┘                             │
│             │ chrome.runtime.sendMessage                         │
│    ┌────────┼────────────┬──────────────────┐                    │
│    ▼        ▼            ▼                  ▼                    │
│  ┌──────┐ ┌──────────┐ ┌───────────────┐ ┌──────────────────┐  │
│  │Popup │ │Side Panel│ │Content Scripts│ │Offscreen Document│  │
│  │      │ │          │ │(per tab)      │ │                  │  │
│  │Quick │ │Tree      │ │              │ │WebTorrent client │  │
│  │snip  │ │browser   │ │Capture       │ │DHT operations    │  │
│  │confirm│ │Search    │ │engines       │ │Torrent packaging │  │
│  │      │ │Graph view│ │Snip mode     │ │LLM inference     │  │
│  │      │ │Settings  │ │FAB overlay   │ │OCR (Tesseract)   │  │
│  │      │ │          │ │DOM access    │ │Media downloads   │  │
│  └──────┘ └──────────┘ └───────────────┘ │Proof-of-seed    │  │
│                                           │                  │  │
│                                           │Runs persistent   │  │
│                                           │WebRTC = stays    │  │
│                                           │alive             │  │
│                                           └──────────────────┘  │
│                                                                  │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │ Storage Layer                                             │   │
│  │ ├── chrome.storage.local    (settings, identity, follows) │   │
│  │ ├── chrome.storage.session  (ephemeral session state)     │   │
│  │ └── IndexedDB (Dexie.js)   (trees, nodes, snips, blobs)  │   │
│  └──────────────────────────────────────────────────────────┘   │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

---

## 3. Manifest

```json
{
  "manifest_version": 3,
  "name": "Knowledge Tree",
  "version": "0.1.0",
  "description": "Snip, organize, and share knowledge across a decentralized network.",
  
  "permissions": [
    "activeTab",
    "contextMenus",
    "offscreen",
    "sidePanel",
    "storage",
    "alarms",
    "clipboardRead"
  ],
  
  "optional_permissions": [
    "tabs",
    "notifications",
    "downloads"
  ],
  
  "host_permissions": [
    "<all_urls>"
  ],
  
  "background": {
    "service_worker": "background/service-worker.ts",
    "type": "module"
  },
  
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["content/main.ts"],
      "css": ["content/styles.css"],
      "run_at": "document_idle"
    }
  ],
  
  "side_panel": {
    "default_path": "sidepanel/index.html"
  },
  
  "action": {
    "default_popup": "popup/index.html",
    "default_icon": {
      "16": "icons/icon-16.png",
      "32": "icons/icon-32.png",
      "48": "icons/icon-48.png",
      "128": "icons/icon-128.png"
    }
  },
  
  "commands": {
    "snip": {
      "suggested_key": {
        "default": "Ctrl+Shift+S",
        "mac": "Command+Shift+S"
      },
      "description": "Snip selection or enter snip mode"
    },
    "toggle-sidepanel": {
      "suggested_key": {
        "default": "Ctrl+Shift+K",
        "mac": "Command+Shift+K"
      },
      "description": "Toggle side panel"
    }
  },
  
  "icons": {
    "16": "icons/icon-16.png",
    "32": "icons/icon-32.png",
    "48": "icons/icon-48.png",
    "128": "icons/icon-128.png"
  },
  
  "web_accessible_resources": [
    {
      "resources": ["content/snip-ui.html", "content/snip-ui.css"],
      "matches": ["<all_urls>"]
    }
  ]
}
```

---

## 4. Service Worker

The service worker is the central coordinator. It is ephemeral — Chrome can terminate it at any time when idle. It must be stateless: all state lives in storage.

### 4.1 Lifecycle

```
INSTALL:
  → Create offscreen document
  → Register context menus
  → Register alarms (DHT republish)
  → Initialize default settings

ACTIVATE:
  → Claim all open tabs

WAKE (on event):
  → Ensure offscreen document exists
  → Handle event
  → Return to idle (Chrome may terminate after ~30s)

Events that wake the service worker:
  - chrome.commands.onCommand (keyboard shortcut)
  - chrome.contextMenus.onClicked
  - chrome.action.onClicked (toolbar button)
  - chrome.runtime.onMessage (from content scripts, popup, side panel)
  - chrome.alarms.onAlarm (periodic tasks)
  - chrome.tabs.onUpdated (page navigation)
```

### 4.2 Responsibilities

```typescript
// background/service-worker.ts

// 1. EXTENSION LIFECYCLE
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    await setupDefaultSettings()
    await createOffscreenDocument()
    await registerContextMenus()
    await registerAlarms()
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false })
  }
})

// 2. KEYBOARD SHORTCUT
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'snip') {
    await handleSnipCommand(tab)
  }
  if (command === 'toggle-sidepanel') {
    await chrome.sidePanel.open({ tabId: tab.id })
  }
})

// 3. CONTEXT MENU
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'snip-selection') {
    await handleSnipCommand(tab)
  }
  if (info.menuItemId === 'snip-page') {
    await handleFullPageSnip(tab)
  }
  if (info.menuItemId === 'snip-link') {
    await handleLinkSnip(info.linkUrl, tab)
  }
  if (info.menuItemId === 'snip-image') {
    await handleImageSnip(info.srcUrl, tab)
  }
})

// 4. MESSAGE ROUTER
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  routeMessage(message, sender).then(sendResponse)
  return true // async response
})

// 5. ALARMS (periodic tasks)
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'dht-republish') {
    await sendToOffscreen({ action: 'republish-all' })
  }
  if (alarm.name === 'check-follows') {
    await sendToOffscreen({ action: 'check-follows' })
  }
})

// 6. TAB EVENTS (for snip mode state tracking)
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status === 'complete') {
    // Re-inject content script state if needed
    await syncContentScriptState(tabId)
  }
})
```

### 4.3 Context Menus

```typescript
async function registerContextMenus() {
  chrome.contextMenus.create({
    id: 'snip-selection',
    title: '📎 Snip selection to tree',
    contexts: ['selection']
  })
  
  chrome.contextMenus.create({
    id: 'snip-page',
    title: '📎 Snip full page',
    contexts: ['page']
  })
  
  chrome.contextMenus.create({
    id: 'snip-link',
    title: '📎 Snip linked page',
    contexts: ['link']
  })
  
  chrome.contextMenus.create({
    id: 'snip-image',
    title: '📎 Snip image',
    contexts: ['image']
  })
  
  chrome.contextMenus.create({
    id: 'snip-video',
    title: '📎 Snip video',
    contexts: ['video']
  })
}
```

### 4.4 Alarms

```typescript
async function registerAlarms() {
  // Republish DHT entries every 30 minutes
  chrome.alarms.create('dht-republish', {
    periodInMinutes: 30
  })
  
  // Check followed users for updates every 15 minutes
  chrome.alarms.create('check-follows', {
    periodInMinutes: 15
  })
  
  // Clean up expired cache every 6 hours
  chrome.alarms.create('cache-cleanup', {
    periodInMinutes: 360
  })
}
```

---

## 5. Offscreen Document

The offscreen document is the workhorse. It runs persistently (as long as WebRTC connections are active) and handles all heavy computation and networking.

### 5.1 Creation

```typescript
// background/offscreen.ts

const OFFSCREEN_URL = 'offscreen/index.html'

async function createOffscreenDocument() {
  // Check if already exists
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)]
  })
  
  if (existingContexts.length > 0) return
  
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: [
      chrome.offscreen.Reason.WEB_RTC,     // WebTorrent peer connections
      chrome.offscreen.Reason.WORKERS,      // Web Workers for compute
      chrome.offscreen.Reason.BLOBS,        // Binary content handling
      chrome.offscreen.Reason.LOCAL_STORAGE  // IndexedDB access
    ],
    justification: 'WebTorrent P2P networking, LLM inference, torrent packaging'
  })
}

// Ensure offscreen doc exists before sending messages
async function sendToOffscreen(message: OffscreenMessage): Promise<any> {
  await createOffscreenDocument()
  return chrome.runtime.sendMessage({ target: 'offscreen', ...message })
}
```

### 5.2 Offscreen Document Structure

```html
<!-- offscreen/index.html -->
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
</head>
<body>
  <!-- No visible UI. This page exists only for its JS execution context. -->
  <script type="module" src="offscreen-main.ts"></script>
</body>
</html>
```

### 5.3 Offscreen Main Module

```typescript
// offscreen/offscreen-main.ts

import { TorrentManager } from './torrent-manager'
import { DHTBridge } from './dht-bridge'
import { LLMRunner } from './llm-runner'
import { OCRRunner } from './ocr-runner'
import { MediaDownloader } from './media-downloader'

// Initialize subsystems
const torrentMgr = new TorrentManager()
const dht = new DHTBridge()
const llm = new LLMRunner()
const ocr = new OCRRunner()
const media = new MediaDownloader()

// Message handler
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.target !== 'offscreen') return false
  
  handleOffscreenMessage(message)
    .then(sendResponse)
    .catch(err => sendResponse({ error: err.message }))
  
  return true // async
})

async function handleOffscreenMessage(msg: OffscreenMessage) {
  switch (msg.action) {
    // === Torrent operations ===
    case 'publish-tree':
      return torrentMgr.publishTree(msg.treeId)
    case 'republish-all':
      return torrentMgr.republishAll()
    case 'resolve-user':
      return torrentMgr.resolveUser(msg.pubkey)
    case 'resolve-tree':
      return torrentMgr.resolveTree(msg.pubkey, msg.treeId)
    case 'seed-status':
      return torrentMgr.getStatus()
    case 'stop-seeding':
      return torrentMgr.stopSeeding(msg.treeId)
    
    // === LLM operations ===
    case 'categorize-snip':
      return llm.categorize(msg.snipContent, msg.treeSummary)
    case 'analyze-snip':
      return llm.analyze(msg.snipContent)
    case 'suggest-crosslinks':
      return llm.suggestCrossLinks(msg.snipContent, msg.allTrees)
    
    // === OCR ===
    case 'ocr-image':
      return ocr.recognize(msg.imageData)
    
    // === Media downloads ===
    case 'download-media':
      return media.queue(msg.url, msg.type, msg.snipId)
    case 'download-status':
      return media.getStatus()
    case 'cancel-download':
      return media.cancel(msg.downloadId)
    
    // === Discovery ===
    case 'announce-topic':
      return dht.announceTopic(msg.topic, msg.treeMeta)
    case 'discover-topic':
      return dht.discoverTopic(msg.topic)
    case 'check-follows':
      return torrentMgr.checkFollowUpdates()
    
    // === Proof of seed ===
    case 'get-seed-score':
      return torrentMgr.getSeedScore()
    case 'respond-challenge':
      return torrentMgr.respondToChallenge(msg.challenge)
    
    default:
      throw new Error(`Unknown offscreen action: ${msg.action}`)
  }
}
```

### 5.4 Keeping Offscreen Document Alive

Chrome may close the offscreen document if it thinks it's idle. WebRTC connections prevent this, but we need to ensure connections are maintained:

```typescript
// offscreen/keepalive.ts

// WebTorrent maintains WebRTC connections to peers.
// As long as we're seeding at least one torrent with peers, 
// Chrome considers the WebRTC reason "active" and keeps us alive.

// Fallback: if no peers are connected (lonely node), 
// create a self-connection to stay alive.
function ensureAlive() {
  const activePeers = torrentMgr.getTotalPeerCount()
  
  if (activePeers === 0) {
    // No peers — create a minimal WebRTC connection to self
    // This is a known pattern for MV3 offscreen keepalive
    maintainKeepaliveConnection()
  }
}

// Check every 20 seconds
setInterval(ensureAlive, 20000)

// Also: service worker pings us periodically via alarm
// If we don't respond, service worker re-creates us
```

### 5.5 Torrent Manager

```typescript
// offscreen/torrent-manager.ts

import WebTorrent from 'webtorrent'
import { createTorrent } from 'create-torrent'
import { db } from '../shared/db'
import { signDHTEntry, verifyDHTEntry } from '../shared/crypto'

export class TorrentManager {
  private client: WebTorrent.Instance
  private activeTorrents: Map<string, WebTorrent.Torrent> = new Map()
  
  constructor() {
    this.client = new WebTorrent({
      tracker: {
        announce: [
          'wss://tracker.openwebtorrent.com',
          'wss://tracker.webtorrent.dev',
          'wss://tracker.btorrent.xyz',
        ]
      },
      dht: false,    // Browser can't do UDP DHT — use bridge
      maxConns: 50,
    })
    
    // Restore previously seeded torrents from DB
    this.restoreSeedState()
  }
  
  async publishTree(treeId: string) {
    // 1. Load tree from local DB
    const tree = await db.trees.get(treeId)
    if (!tree) throw new Error(`Tree ${treeId} not found`)
    
    // 2. Package as torrent files
    const files = await this.packageTree(tree)
    
    // 3. Create torrent
    const torrentBuf = await new Promise<Buffer>((resolve, reject) => {
      createTorrent(files, {
        name: `${tree.meta.id}`,
        createdBy: 'KnowledgeTree',
        private: false,
        announceList: [
          ['wss://tracker.openwebtorrent.com'],
          ['wss://tracker.webtorrent.dev'],
        ],
      }, (err, buf) => err ? reject(err) : resolve(buf))
    })
    
    // 4. Get infohash
    const parsed = parseTorrent(torrentBuf)
    const infohash = parsed.infoHash
    
    // 5. Sign and publish to DHT
    const identity = await db.getIdentity()
    const seq = (await db.getSeqNumber(treeId)) + 1
    
    await this.dhtPublish(identity, treeId, infohash, seq)
    await db.setSeqNumber(treeId, seq)
    
    // 6. Begin seeding
    const torrent = this.client.seed(files, {
      name: tree.meta.id,
      announce: this.getTrackers(),
    })
    
    // 7. Stop seeding old version if exists
    const oldTorrent = this.activeTorrents.get(treeId)
    if (oldTorrent) {
      oldTorrent.destroy()
    }
    this.activeTorrents.set(treeId, torrent)
    
    // 8. Notify service worker
    chrome.runtime.sendMessage({
      target: 'service-worker',
      event: 'tree-published',
      treeId,
      infohash,
      seq,
    })
    
    return { infohash, seq }
  }
  
  async packageTree(tree: Tree): Promise<File[]> {
    const files: File[] = []
    
    // tree.json
    files.push(new File(
      [JSON.stringify(tree, null, 2)],
      `${tree.meta.id}/tree.json`,
      { type: 'application/json' }
    ))
    
    // Snippet files
    for (const [nodeId, node] of Object.entries(tree.nodes)) {
      if (node.type !== 'snip' || !node.snip) continue
      
      for (const snipFile of node.snip.files) {
        const blob = await db.getContentBlob(snipFile.sha256)
        if (blob) {
          files.push(new File(
            [blob],
            `${tree.meta.id}/${snipFile.path}`,
            { type: snipFile.mimeType }
          ))
        }
      }
    }
    
    // Static index.html (browsable version)
    const indexHtml = generateStaticIndex(tree)
    files.push(new File(
      [indexHtml],
      `${tree.meta.id}/index.html`,
      { type: 'text/html' }
    ))
    
    return files
  }
}
```

---

## 6. Content Scripts

Content scripts run in every page and handle DOM interaction: capture engines, snip mode overlay, and the floating action button.

### 6.1 Injection Strategy

```
Main content script: content/main.ts
  - Always injected (via manifest content_scripts)
  - Lightweight: only sets up message listener and selection watcher
  - Does NOT inject UI until needed

On-demand injection:
  - Snip mode UI (overlay, highlights) — injected when snip mode activates
  - Save dialog — injected when a snip is ready to save
  - Floating action button — injected when text is selected
  
Why on-demand:
  - Minimize page impact (no CSS conflicts, no performance hit)
  - Shadow DOM for all injected UI (complete style isolation)
  - Only loaded when user interacts with extension
```

### 6.2 Main Content Script

```typescript
// content/main.ts

import { CaptureDispatcher } from './capture/dispatcher'
import { SnipModeController } from './snip-mode/controller'
import { FloatingButton } from './ui/floating-button'
import { SaveDialog } from './ui/save-dialog'

// Global state for this tab
let snipMode: SnipModeController | null = null
let floatingBtn: FloatingButton | null = null
let saveDialog: SaveDialog | null = null

// Listen for messages from service worker
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  switch (msg.action) {
    case 'activate-snip-mode':
      activateSnipMode()
      respond({ ok: true })
      break
      
    case 'capture-selection':
      captureCurrentSelection().then(respond)
      return true // async
      
    case 'capture-element':
      captureElement(msg.selector).then(respond)
      return true
      
    case 'capture-full-page':
      captureFullPage().then(respond)
      return true
      
    case 'show-save-dialog':
      showSaveDialog(msg.captureResult, msg.llmSuggestion)
      respond({ ok: true })
      break
      
    case 'get-page-context':
      respond(getPageContext())
      break
  }
})

// Watch for text selection → show floating button
document.addEventListener('mouseup', (e) => {
  const selection = window.getSelection()
  if (selection && selection.toString().trim().length > 0) {
    showFloatingButton(selection, e)
  } else {
    hideFloatingButton()
  }
})

// Clean up on page unload
window.addEventListener('beforeunload', () => {
  snipMode?.deactivate()
  floatingBtn?.destroy()
  saveDialog?.destroy()
})
```

### 6.3 Floating Action Button (FAB)

The FAB appears near the text selection, providing a one-click snip trigger:

```typescript
// content/ui/floating-button.ts

export class FloatingButton {
  private root: ShadowRoot
  private container: HTMLDivElement
  
  constructor() {
    // Create host element
    const host = document.createElement('div')
    host.id = 'kt-fab-host'
    this.root = host.attachShadow({ mode: 'closed' })
    document.body.appendChild(host)
    
    // Inject styles (isolated in shadow DOM)
    const style = document.createElement('style')
    style.textContent = `
      .kt-fab {
        position: fixed;
        z-index: 2147483647;
        width: 36px;
        height: 36px;
        border-radius: 50%;
        background: #3B82F6;
        border: none;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 2px 8px rgba(0,0,0,0.25);
        transition: transform 0.15s ease, opacity 0.15s ease;
        opacity: 0;
        transform: scale(0.8);
        pointer-events: none;
      }
      .kt-fab.visible {
        opacity: 1;
        transform: scale(1);
        pointer-events: auto;
      }
      .kt-fab:hover {
        transform: scale(1.1);
        background: #2563EB;
      }
      .kt-fab:active {
        transform: scale(0.95);
      }
      .kt-fab svg {
        width: 18px;
        height: 18px;
        fill: white;
      }
    `
    this.root.appendChild(style)
    
    // Create button
    this.container = document.createElement('div')
    this.container.innerHTML = `
      <button class="kt-fab" title="Snip to Knowledge Tree">
        <svg viewBox="0 0 24 24"><path d="M16.5 3C13.3 3 12 5.6 12 5.6S10.7 3 7.5 3C4.4 3 2 5.4 2 8.5c0 3.8 3.4 6.9 8.5 11.5L12 21.4l1.5-1.4C18.6 15.4 22 12.3 22 8.5 22 5.4 19.6 3 16.5 3z"/></svg>
      </button>
    `
    this.root.appendChild(this.container)
    
    // Click handler
    this.container.querySelector('button')!.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      this.onSnipClick()
    })
  }
  
  show(x: number, y: number) {
    const btn = this.container.querySelector('.kt-fab') as HTMLElement
    btn.style.left = `${x + 10}px`
    btn.style.top = `${y - 45}px`
    btn.classList.add('visible')
  }
  
  hide() {
    const btn = this.container.querySelector('.kt-fab') as HTMLElement
    btn.classList.remove('visible')
  }
  
  private async onSnipClick() {
    this.hide()
    // Send capture request to service worker
    chrome.runtime.sendMessage({
      action: 'snip-selection-clicked',
      pageContext: getPageContext()
    })
  }
  
  destroy() {
    this.root.host.remove()
  }
}
```

### 6.4 Save Dialog (In-Page)

The save dialog is injected into the page as a shadow DOM overlay:

```typescript
// content/ui/save-dialog.ts

export class SaveDialog {
  private root: ShadowRoot
  private state: SaveDialogState
  
  constructor() {
    const host = document.createElement('div')
    host.id = 'kt-save-dialog-host'
    this.root = host.attachShadow({ mode: 'closed' })
    document.body.appendChild(host)
  }
  
  async show(capture: CaptureOutput, suggestion?: LLMSuggestion) {
    // Load trees from storage for the dropdown
    const trees = await this.loadTrees()
    
    this.state = {
      capture,
      suggestion,
      selectedTree: suggestion?.tree || trees[0]?.id || null,
      selectedPath: suggestion?.path || [],
      title: suggestion?.title || capture.title,
      note: '',
      tags: suggestion?.tags || [],
      crossLinks: suggestion?.crossLinks || [],
      autoSave: await this.getAutoSaveSetting(),
    }
    
    // If auto-save is enabled and we have a suggestion, save immediately
    if (this.state.autoSave && this.state.suggestion) {
      await this.save()
      this.showToast()
      return
    }
    
    this.render()
    this.setupKeyboardHandlers()
  }
  
  private render() {
    // Full Preact component tree rendered into shadow DOM
    // See SPEC-002 §6.1 for dialog layout
    // Uses Preact for reactivity within the shadow DOM
    render(
      h(SaveDialogUI, {
        state: this.state,
        onSave: () => this.save(),
        onCancel: () => this.dismiss(),
        onTreeChange: (treeId) => this.updateTree(treeId),
        onPathChange: (path) => this.updatePath(path),
        onTitleChange: (title) => this.updateTitle(title),
        onNoteChange: (note) => this.updateNote(note),
        onTagsChange: (tags) => this.updateTags(tags),
        onCrossLinkToggle: (id, accepted) => this.toggleCrossLink(id, accepted),
      }),
      this.root
    )
  }
  
  private async save() {
    // Send save request to service worker
    const result = await chrome.runtime.sendMessage({
      action: 'save-snip',
      treeId: this.state.selectedTree,
      path: this.state.selectedPath,
      title: this.state.title,
      note: this.state.note,
      tags: this.state.tags,
      capture: this.state.capture,
      crossLinks: this.state.crossLinks.filter(cl => cl.accepted),
    })
    
    if (result.ok) {
      this.showToast(`📎 Saved to ${this.state.selectedPath.join(' > ')}`)
      this.dismiss()
    } else {
      this.showError(result.error)
    }
  }
  
  private setupKeyboardHandlers() {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        this.save()
      }
      if (e.key === 'Enter' && !this.isTextareaFocused()) {
        e.preventDefault()
        this.save()
      }
      if (e.key === 'Escape') {
        this.dismiss()
      }
    }
    
    // Listen on shadow root to not conflict with page
    this.root.addEventListener('keydown', handler as EventListener)
  }
  
  destroy() {
    this.root.host.remove()
  }
}
```

### 6.5 Shadow DOM Isolation

All extension UI injected into pages uses Shadow DOM:

```
WHY:
  - Page CSS cannot affect our UI
  - Our CSS cannot affect the page
  - No class name conflicts
  - No z-index wars (we use max z-index)
  - Page JS cannot access our DOM
  
HOW:
  - host.attachShadow({ mode: 'closed' })
  - 'closed' mode prevents page JS from accessing shadow root
  - All styles are inline within shadow DOM
  - Preact renders into shadow root
  - Event listeners on shadow root, not document
```

---

## 7. Side Panel

The side panel is the persistent home for tree browsing, search, and management.

### 7.1 Panel Structure

```
┌─────────────────────────────────────┐
│ 🌲 Knowledge Tree            ⚙  ↗ │  ← Header (settings, pop-out)
├─────────────────────────────────────┤
│ 🔍 Search trees and snips...       │  ← Global search
├─────────────────────────────────────┤
│                                     │
│ MY TREES                            │
│ ▼ 🎬 Cinema                   (47) │
│   ▼ Directors                       │
│     ▶ Christopher Nolan        (12) │
│     ▶ David Lynch               (5) │
│     ▶ Tarkovsky                 (8) │
│   ▶ Theory                     (3) │
│   ▶ Reviews                   (19) │
│                                     │
│ ▶ 🔧 Engineering              (24) │
│ ▶ 📚 Reading List             (31) │
│ ▶ 🧠 AI/ML                   (19) │
│ ▶ 📓 Journal              🔒 (142)│  ← Lock icon = private
│                                     │
│ ──────────────────────────────      │
│ FOLLOWING                           │
│ ▶ 👤 Alice · Film Theory      (33) │
│ ▶ 👤 Bob · Systems Design     (28) │
│   ✨ Updated 5 min ago              │
│                                     │
│ ──────────────────────────────      │
│ CROSS-LINKS (recent)                │
│ 🔗 Cinema/Nolan ↔ Eng/Prototyping │
│ 🔗 AI/RL ↔ Alice/Learning Theory  │
│                                     │
│ ──────────────────────────────      │
│ RECENT SNIPS                        │
│ 📎 "Nolan's ship was real"         │
│    2 min ago · Cinema > Nolan       │
│ 📎 "RL reward shaping paper"       │
│    1 hr ago · AI/ML > RL           │
│ 📎 [screenshot region]             │
│    3 hrs ago · Engineering > Notes  │
│                                     │
├─────────────────────────────────────┤
│ [+ New Tree]              [📊 Graph]│
└─────────────────────────────────────┘
```

### 7.2 Side Panel Routes

```typescript
// sidepanel/router.ts

type Route =
  | { page: 'home' }                              // Main tree list
  | { page: 'tree'; treeId: string }              // Single tree view
  | { page: 'node'; treeId: string; nodeId: string } // Single node/snip view
  | { page: 'search'; query: string }             // Search results
  | { page: 'graph' }                             // Visual graph explorer
  | { page: 'follows' }                           // Manage follows
  | { page: 'follow-detail'; address: string }    // View followed user
  | { page: 'settings' }                          // Extension settings
  | { page: 'identity' }                          // Key management
  | { page: 'seed-status' }                       // Seeding status & proof-of-seed score
  | { page: 'discover'; topic?: string }          // Topic discovery browser
```

### 7.3 Tree Interaction

```
CLICK on tree name → expand/collapse tree
CLICK on node → show snips/children
CLICK on snip → show snip preview (inline expandable or navigate to node view)
DOUBLE-CLICK on node name → rename inline
RIGHT-CLICK on node → context menu:
  ├── Rename
  ├── Move to...
  ├── Delete
  ├── Add branch here
  ├── Copy link (knowledgetree:// URI)
  └── Make public / Make private

DRAG node → reorder within parent or move to different parent
DRAG snip from page → drop on tree node in side panel → save there
```

### 7.4 Node/Snip Detail View

When a snip is selected in the side panel:

```
┌─────────────────────────────────────┐
│ ← Cinema > Nolan > Techniques      │
├─────────────────────────────────────┤
│                                     │
│ Nolan's Dunkirk ship was real       │
│ vanityfair.com · 2 days ago         │
│                                     │
│ ┌─────────────────────────────────┐ │
│ │ [Rendered preview of captured   │ │
│ │  content — HTML or image or     │ │
│ │  video thumbnail]               │ │
│ └─────────────────────────────────┘ │
│                                     │
│ 📝 Note:                           │
│ Example of his commitment to       │
│ practical effects                   │
│                                     │
│ 🏷 Tags: practical-effects ·       │
│          filmmaking                 │
│                                     │
│ 🔗 Cross-links:                    │
│ ├ ↔ Engineering > Prototyping      │
│ └ ↔ Reading > "On Building"        │
│                                     │
│ 🤖 Analysis:                       │
│ Entities: Christopher Nolan, Dunkirk│
│ Summary: Nolan built a full-scale   │
│ ship for Dunkirk, reflecting his    │
│ practical effects philosophy.       │
│                                     │
│ [🔗 View Original] [📋 Copy]       │
│ [✏️ Edit] [🗑 Delete]              │
└─────────────────────────────────────┘
```

---

## 8. Popup

The popup is minimal — it's only for quick snip confirmation when the user clicks the toolbar button without a selection.

### 8.1 Popup States

```
STATE 1: No selection, no snip in progress
  ┌────────────────────────┐
  │ 🌲 Knowledge Tree      │
  ├────────────────────────┤
  │                        │
  │ Select text or enter   │
  │ snip mode to capture.  │
  │                        │
  │ [📎 Snip Mode]         │
  │ [📄 Snip Full Page]    │
  │ [📋 Open Side Panel]   │
  │                        │
  │ Seeding: 3 trees 🟢    │
  │ Peers: 12              │
  └────────────────────────┘

STATE 2: Text selected on active tab
  ┌────────────────────────┐
  │ 🌲 Quick Snip          │
  ├────────────────────────┤
  │                        │
  │ "Selected text          │
  │  preview..."           │
  │ ── example.com         │
  │                        │
  │ 🤖 → Cinema > Nolan    │
  │                        │
  │ [⏎ Save]  [✎ Details]  │
  └────────────────────────┘
```

---

## 9. Message Protocol

All extension components communicate via `chrome.runtime.sendMessage` with typed messages.

### 9.1 Message Types

```typescript
// shared/messages.ts

// === Direction: Content Script → Service Worker ===

interface SnipSelectionClicked {
  action: 'snip-selection-clicked'
  pageContext: PageContext
}

interface SnipElementClicked {
  action: 'snip-element-clicked'
  elementSelector: string
  contentType: ContentType
  pageContext: PageContext
}

interface SaveSnip {
  action: 'save-snip'
  treeId: string
  path: string[]
  title: string
  note: string
  tags: string[]
  capture: CaptureOutput
  crossLinks: AcceptedCrossLink[]
}

interface GetPageContext {
  action: 'get-page-context'
}

// === Direction: Service Worker → Content Script (via chrome.tabs.sendMessage) ===

interface ActivateSnipMode {
  action: 'activate-snip-mode'
}

interface CaptureSelection {
  action: 'capture-selection'
}

interface ShowSaveDialog {
  action: 'show-save-dialog'
  captureResult: CaptureOutput
  llmSuggestion?: LLMSuggestion
}

// === Direction: Service Worker → Offscreen ===

interface PublishTree {
  action: 'publish-tree'
  target: 'offscreen'
  treeId: string
}

interface CategorizeSnip {
  action: 'categorize-snip'
  target: 'offscreen'
  snipContent: string
  treeSummary: TreeSummary[]
}

interface RepublishAll {
  action: 'republish-all'
  target: 'offscreen'
}

// === Direction: Offscreen → Service Worker ===

interface TreePublished {
  target: 'service-worker'
  event: 'tree-published'
  treeId: string
  infohash: string
  seq: number
}

interface FollowUpdated {
  target: 'service-worker'
  event: 'follow-updated'
  address: string
  treeId: string
  changes: string[]
}

// === Direction: Side Panel ↔ Service Worker ===
// Side panel uses same message protocol as content scripts.
// It can directly access IndexedDB for reads (shared DB instance).
// Writes go through service worker for coordination.

// Union type for all messages
type ExtensionMessage =
  | SnipSelectionClicked
  | SnipElementClicked
  | SaveSnip
  | ActivateSnipMode
  | CaptureSelection
  | ShowSaveDialog
  | PublishTree
  | CategorizeSnip
  | RepublishAll
  | TreePublished
  | FollowUpdated
  // ... etc
```

### 9.2 Message Flow: Complete Snip Lifecycle

```
User highlights text → clicks FAB

  Content Script                Service Worker              Offscreen
  ─────────────────            ──────────────────          ────────────
  │                            │                           │
  │ snip-selection-clicked ──→ │                           │
  │                            │                           │
  │ ←── capture-selection ──── │                           │
  │                            │                           │
  │ [runs SelectionEngine]     │                           │
  │                            │                           │
  │ capture-result ──────────→ │                           │
  │                            │                           │
  │                            │ categorize-snip ────────→ │
  │                            │                           │ [runs LLM]
  │                            │ ←──── llm-suggestion ──── │
  │                            │                           │
  │ ←── show-save-dialog ───── │                           │
  │                            │                           │
  │ [user reviews, edits,      │                           │
  │  clicks Save]              │                           │
  │                            │                           │
  │ save-snip ───────────────→ │                           │
  │                            │ [writes to IndexedDB]     │
  │                            │                           │
  │                            │ publish-tree ───────────→ │
  │                            │ (debounced, 60s)          │ [packages torrent]
  │                            │                           │ [signs BEP 46]
  │                            │                           │ [publishes to DHT]
  │                            │ ←── tree-published ────── │ [begins seeding]
  │                            │                           │
```

---

## 10. Storage Strategy

### 10.1 Storage Split

| Store                    | Contents                                    | Quota     |
|--------------------------|---------------------------------------------|-----------|
| `chrome.storage.local`   | Settings, identity (encrypted), follow list | 10 MB     |
| `chrome.storage.session` | Ephemeral state: active snip mode, pending  | 10 MB     |
| IndexedDB (`kt-db`)     | Trees, nodes, snips, content blobs, cache   | ~80% disk |

### 10.2 IndexedDB Schema (Dexie.js)

```typescript
// shared/db/schema.ts

import Dexie, { Table } from 'dexie'

interface KnowledgeTreeDB extends Dexie {
  // Core data
  trees: Table<TreeRecord>
  nodes: Table<NodeRecord>
  contentBlobs: Table<ContentBlobRecord>
  
  // Network state
  follows: Table<FollowRecord>
  cachedTrees: Table<CachedTreeRecord>
  
  // Processing queues
  llmQueue: Table<LLMQueueItem>
  downloadQueue: Table<DownloadQueueItem>
  publishQueue: Table<PublishQueueItem>
  
  // LLM learning
  corrections: Table<CorrectionRecord>
  
  // Seed score
  seedAttestation: Table<SeedAttestationRecord>
}

const db = new Dexie('kt-db') as KnowledgeTreeDB

db.version(1).stores({
  trees:          'id, visibility, updated',
  nodes:          'id, treeId, parentId, type, [treeId+parentId], created',
  contentBlobs:   'sha256, snipNodeId, mimeType, size',
  
  follows:        'address, lastChecked',
  cachedTrees:    '[ownerAddress+treeId], lastAccessed',
  
  llmQueue:       'id, status, created',
  downloadQueue:  'id, status, snipId, created',
  publishQueue:   'treeId, status',
  
  corrections:    'id, created',
  seedAttestation:'id, address, infohash, verified',
})
```

### 10.3 Content Blob Storage

Large binary content (images, screenshots, PDFs) is stored separately from the tree structure:

```typescript
interface ContentBlobRecord {
  sha256: string           // Primary key — content-addressed
  data: Blob               // Actual binary content
  mimeType: string
  size: number
  snipNodeId: string       // Which snip owns this
  created: number
}

// Deduplication: if two snips capture the same image,
// only one blob is stored (same sha256 = same content).

// Cleanup: when a snip is deleted, check if any other snip
// references the same sha256. If not, delete the blob.
```

### 10.4 Storage Quota Management

```typescript
async function checkStorageQuota(): Promise<StorageStatus> {
  const estimate = await navigator.storage.estimate()
  
  return {
    used: estimate.usage || 0,
    total: estimate.quota || 0,
    percentUsed: ((estimate.usage || 0) / (estimate.quota || 1)) * 100,
    
    // Breakdown by category
    trees: await db.trees.count(),
    nodes: await db.nodes.count(),
    blobsSize: await db.contentBlobs.toArray()
      .then(blobs => blobs.reduce((sum, b) => sum + b.size, 0)),
    cacheSize: await db.cachedTrees.toArray()
      .then(trees => trees.reduce((sum, t) => sum + (t.totalSize || 0), 0)),
  }
}

// When storage is > 80% full:
// 1. Warn user
// 2. Suggest clearing cached (followed) trees
// 3. Suggest clearing download queue
// 4. Never auto-delete user's own trees/snips
```

---

## 11. Build System

### 11.1 Tooling

```
Build:      Vite + CRXJS (Chrome extension Vite plugin)
Language:   TypeScript (strict mode)
UI:         Preact (3KB, React-compatible API)
Styling:    CSS Modules (scoped by default)
Testing:    Vitest (unit) + Playwright (e2e with real Chrome)
Linting:    ESLint + Prettier
Bundling:   Separate entry points per component (tree-shaking)
```

### 11.2 Entry Points

```
src/
├── background/
│   └── service-worker.ts          → background service worker
├── content/
│   └── main.ts                    → content script (injected in all pages)
├── offscreen/
│   ├── index.html                 → offscreen document HTML
│   └── offscreen-main.ts         → offscreen entry point
├── popup/
│   ├── index.html                → popup HTML
│   └── popup-main.tsx            → popup Preact app
├── sidepanel/
│   ├── index.html                → side panel HTML
│   └── sidepanel-main.tsx        → side panel Preact app
└── shared/
    ├── db/                       → Dexie database (shared across components)
    ├── messages.ts               → Typed message definitions
    ├── crypto.ts                 → Signing/encryption utilities
    ├── types.ts                  → Core type definitions
    └── capture/                  → Capture engine registry
```

### 11.3 Development Workflow

```bash
# Install dependencies
pnpm install

# Development (hot reload, auto-loads in Chrome)
pnpm dev
# → Opens Chrome with extension loaded from dist/
# → Changes to any file trigger rebuild
# → Content scripts hot-reload (page refresh needed)
# → Popup/side panel hot-reload (instant)

# Build for production
pnpm build
# → dist/ contains the packed extension

# Run tests
pnpm test              # Unit tests (Vitest)
pnpm test:e2e          # E2E tests (Playwright + Chrome)

# Type checking
pnpm typecheck

# Lint
pnpm lint
pnpm lint:fix
```

---

## 12. Firefox Compatibility

### 12.1 Differences from Chrome

```
| Feature            | Chrome MV3              | Firefox MV3 (127+)      |
|--------------------|-------------------------|--------------------------|
| Service worker     | ✓                       | ✓ (with event pages too) |
| Offscreen document | ✓ chrome.offscreen      | ✗ Not supported          |
| Side panel         | ✓ chrome.sidePanel      | ✓ browser.sidebarAction  |
| WebRTC             | ✓                       | ✓                        |
| IndexedDB          | ✓                       | ✓                        |
| Shadow DOM         | ✓                       | ✓                        |
```

### 12.2 Firefox Offscreen Workaround

Firefox doesn't support `chrome.offscreen`. Alternative approaches:

```
OPTION A: Background page (Firefox still supports these in MV3)
  - Firefox MV3 allows persistent background pages
  - WebTorrent runs directly in the background page
  - Same code, different manifest entry

OPTION B: Hidden popup / sidebar
  - Open a hidden popup that stays alive
  - Less reliable than option A

RECOMMENDED: Option A
  - In manifest.json (Firefox):
    "background": { "page": "background/index.html" }
  - Same code as offscreen document, different container
  - Build script generates both Chrome and Firefox manifests
```

### 12.3 Cross-Browser Build

```typescript
// vite.config.ts
import { crx } from '@crxjs/vite-plugin'

export default defineConfig(({ mode }) => {
  const browser = process.env.BROWSER || 'chrome'
  
  return {
    plugins: [
      crx({
        manifest: browser === 'firefox' 
          ? './manifest.firefox.json' 
          : './manifest.json'
      })
    ],
    define: {
      __BROWSER__: JSON.stringify(browser),
      __HAS_OFFSCREEN__: browser === 'chrome',
    }
  }
})
```

---

*End of SPEC-004. Next: SPEC-005 (Mobile Architecture) — React Native / Capacitor, share extensions, background sync, mobile-specific UX.*

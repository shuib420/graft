# SPEC-005: Mobile Architecture

> iOS and Android apps: share extensions, background sync, in-app browser,
> local storage, WebTorrent on mobile, and platform-specific UX.
> References: SPEC-001 (Data Model), SPEC-002 (Capture), SPEC-003 (P2P), SPEC-004 (Extension).

**Status:** DRAFT
**Version:** 0.1
**Last Updated:** 2026-02-04

---

## 1. Design Principles

1. **Share sheet is the capture surface.** On mobile, the share sheet replaces the browser extension. Snipping must work from ANY app: Safari, Chrome, Twitter, YouTube, Reddit, Notes, Files.
2. **Background processing for heavy work.** The share extension has strict memory limits (~120MB iOS). Capture metadata quickly, dismiss fast, process fully later.
3. **Same data model, same identity.** The mobile app uses the exact same forest/tree/node structures and ed25519 keypair as the extension. One identity across all devices.
4. **Offline-capable.** All trees and snips stored locally. Sync when connected.
5. **Selective seeding.** Mobile devices seed conservatively: WiFi-only, battery-aware, limited upload rate.

---

## 2. Platform Choice

### 2.1 React Native + Expo

```
Why React Native:
  - Share ~70% of code with web (types, data model, crypto, LLM prompts)
  - Native share extensions supported via native modules
  - SQLite for local storage (faster than IndexedDB on mobile)
  - Native background tasks
  - Mature WebRTC libraries (react-native-webrtc)
  - Expo for build tooling, OTA updates, easier maintenance

Why NOT Flutter:
  - Less code sharing with TypeScript extension codebase
  - Dart vs TypeScript split increases maintenance burden

Why NOT Capacitor/Ionic:
  - WebView-based = worse performance for torrent operations
  - Share extension support is hacky
  - Background tasks limited
```

### 2.2 Shared Code Strategy

```
Shared across extension + mobile (TypeScript):
  ├── shared/types.ts         # All data types (Forest, Tree, Node, etc.)
  ├── shared/crypto/          # Identity, signing, encryption
  ├── shared/messages.ts      # LLM prompt construction
  ├── shared/tree-ops.ts      # Tree manipulation (add node, move, etc.)
  ├── shared/cross-links.ts   # Cross-link creation and verification
  └── shared/constants.ts     # Limits, defaults

Platform-specific:
  Extension:
    ├── IndexedDB (Dexie.js)
    ├── WebTorrent (browser build)
    ├── Offscreen document
    └── Content scripts
    
  Mobile:
    ├── SQLite (expo-sqlite)
    ├── WebTorrent (react-native-webrtc)
    ├── Native share extension
    └── Background tasks
```

---

## 3. App Structure

### 3.1 Module Map

```
┌─────────────────────────────────────────────────────────────┐
│ KNOWLEDGE TREE MOBILE APP                                    │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  ┌────────────────────────────────────────────────────────┐ │
│  │ React Native UI                                         │ │
│  │ ├── Tab Navigator                                       │ │
│  │ │   ├── Trees tab (browse + manage)                    │ │
│  │ │   ├── Following tab                                  │ │
│  │ │   ├── Discover tab                                   │ │
│  │ │   └── Profile tab (identity, settings, seed score)   │ │
│  │ ├── In-app browser (WebView with snip injection)       │ │
│  │ ├── Snip detail screens                                │ │
│  │ └── Snip save flow (post-share-sheet)                  │ │
│  └────────────────────────────────────────────────────────┘ │
│                                                              │
│  ┌────────────────────────────────────────────────────────┐ │
│  │ Data Layer                                              │ │
│  │ ├── SQLite (expo-sqlite)                               │ │
│  │ │   ├── Trees, nodes, snips                            │ │
│  │ │   ├── Follows                                        │ │
│  │ │   └── Processing queues                              │ │
│  │ ├── File System (expo-file-system)                     │ │
│  │ │   └── Content blobs (images, PDFs, media)            │ │
│  │ └── Secure Store (expo-secure-store)                   │ │
│  │     └── Encrypted keypair                              │ │
│  └────────────────────────────────────────────────────────┘ │
│                                                              │
│  ┌────────────────────────────────────────────────────────┐ │
│  │ Network Layer                                           │ │
│  │ ├── WebTorrent (via react-native-webrtc)               │ │
│  │ ├── DHT client (native UDP — no relay needed!)         │ │
│  │ ├── Background fetch / sync                            │ │
│  │ └── Push notifications (follow updates)                │ │
│  └────────────────────────────────────────────────────────┘ │
│                                                              │
│  ┌────────────────────────────────────────────────────────┐ │
│  │ Share Extension (separate process)                      │ │
│  │ ├── Receives shared content from other apps            │ │
│  │ ├── Quick preview + categorize                         │ │
│  │ ├── Writes to shared App Group container               │ │
│  │ └── Main app processes queue on next launch            │ │
│  └────────────────────────────────────────────────────────┘ │
│                                                              │
│  ┌────────────────────────────────────────────────────────┐ │
│  │ LLM (optional)                                          │ │
│  │ ├── On-device: llama.cpp via react-native binding      │ │
│  │ ├── API: fetch() to user-configured endpoint           │ │
│  │ └── None: manual categorization                        │ │
│  └────────────────────────────────────────────────────────┘ │
│                                                              │
└─────────────────────────────────────────────────────────────┘
```

### 3.2 Native Modules Required

```
Core:
  expo-sqlite            Local database
  expo-file-system       Content blob storage
  expo-secure-store      Keypair storage (Keychain / Android Keystore)
  expo-crypto            Random bytes, hashing
  
Network:
  react-native-webrtc    WebRTC for WebTorrent peer connections
  react-native-udp       Native UDP for DHT (no relay needed on mobile!)
  
UI:
  expo-web-browser       In-app browser for snipping
  expo-haptics           Tactile feedback on snip
  expo-image-picker      Camera/gallery for visual snips
  expo-document-picker   File snipping
  expo-sharing           Share your tree links
  expo-clipboard         Paste pubkeys, copy links
  
Platform:
  expo-notifications     Follow update alerts
  expo-background-fetch  Periodic sync and seeding
  expo-task-manager      Background task registration
  expo-keep-awake        During active seeding sessions
```

---

## 4. Share Extension

The share extension is the primary capture mechanism on mobile.

### 4.1 iOS Share Extension

```
Architecture:
  MainApp.app                        (main app process)
  MainApp.app/PlugIns/ShareExt.appex (share extension process)
  
  Shared App Group: group.com.knowledgetree.shared
    ├── shared.sqlite               (shared database)
    └── pending/                    (pending snip files)

Flow:
  1. User in any app → taps Share → selects "Knowledge Tree"
  2. Share extension launches (separate process, ~120MB memory limit)
  3. Extension reads shared items:
     - URL → store URL, thumbnail if available
     - Text → store text content
     - Image → copy to shared container
     - File → copy to shared container
  4. Show minimal UI: preview + tree selector + save button
  5. Write to shared SQLite: pending_snips table
  6. Dismiss extension (< 2 seconds ideal)
  7. Main app processes pending snips on next foreground:
     a. Fetch full page content (if URL)
     b. Run LLM categorization
     c. Generate thumbnails
     d. Move from pending to permanent storage
     e. Update tree
     f. Queue torrent republish
```

### 4.2 iOS Share Extension Code

```swift
// ios/ShareExtension/ShareViewController.swift

import UIKit
import Social
import MobileCoreServices

class ShareViewController: SLComposeServiceViewController {
    
    private var sharedItems: [SharedItem] = []
    
    override func viewDidLoad() {
        super.viewDidLoad()
        self.title = "Knowledge Tree"
        self.placeholder = "Add a note..."
        extractSharedItems()
    }
    
    override func isContentValid() -> Bool {
        return !sharedItems.isEmpty
    }
    
    override func didSelectPost() {
        // Write to shared container
        let note = self.contentText ?? ""
        saveToSharedContainer(items: sharedItems, note: note)
        
        // Dismiss immediately
        self.extensionContext?.completeRequest(
            returningItems: nil, completionHandler: nil
        )
    }
    
    private func extractSharedItems() {
        guard let items = self.extensionContext?.inputItems as? [NSExtensionItem] else { return }
        
        for item in items {
            guard let attachments = item.attachments else { continue }
            
            for provider in attachments {
                if provider.hasItemConformingToTypeIdentifier(kUTTypeURL as String) {
                    provider.loadItem(forTypeIdentifier: kUTTypeURL as String) { [weak self] item, _ in
                        if let url = item as? URL {
                            self?.sharedItems.append(.url(url))
                        }
                    }
                }
                
                if provider.hasItemConformingToTypeIdentifier(kUTTypeImage as String) {
                    provider.loadItem(forTypeIdentifier: kUTTypeImage as String) { [weak self] item, _ in
                        if let imageUrl = item as? URL {
                            self?.sharedItems.append(.imageFile(imageUrl))
                        } else if let image = item as? UIImage {
                            self?.sharedItems.append(.image(image))
                        }
                    }
                }
                
                if provider.hasItemConformingToTypeIdentifier(kUTTypePlainText as String) {
                    provider.loadItem(forTypeIdentifier: kUTTypePlainText as String) { [weak self] item, _ in
                        if let text = item as? String {
                            self?.sharedItems.append(.text(text))
                        }
                    }
                }
                
                if provider.hasItemConformingToTypeIdentifier(kUTTypePDF as String) {
                    provider.loadItem(forTypeIdentifier: kUTTypePDF as String) { [weak self] item, _ in
                        if let pdfUrl = item as? URL {
                            self?.sharedItems.append(.file(pdfUrl, "application/pdf"))
                        }
                    }
                }
            }
        }
    }
    
    private func saveToSharedContainer(items: [SharedItem], note: String) {
        let sharedDir = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: "group.com.knowledgetree.shared"
        )!
        
        let pendingDir = sharedDir.appendingPathComponent("pending")
        try? FileManager.default.createDirectory(at: pendingDir, withIntermediateDirectories: true)
        
        let snipId = UUID().uuidString
        let snipDir = pendingDir.appendingPathComponent(snipId)
        try? FileManager.default.createDirectory(at: snipDir, withIntermediateDirectories: true)
        
        // Write metadata
        var meta: [String: Any] = [
            "id": snipId,
            "note": note,
            "timestamp": Date().timeIntervalSince1970 * 1000,
            "items": []
        ]
        
        var itemMetas: [[String: Any]] = []
        
        for (index, item) in items.enumerated() {
            switch item {
            case .url(let url):
                itemMetas.append(["type": "url", "value": url.absoluteString])
                
            case .text(let text):
                itemMetas.append(["type": "text", "value": text])
                
            case .image(let image):
                let filename = "image_\(index).jpg"
                let path = snipDir.appendingPathComponent(filename)
                if let data = image.jpegData(compressionQuality: 0.85) {
                    try? data.write(to: path)
                    itemMetas.append(["type": "image", "file": filename])
                }
                
            case .imageFile(let url):
                let filename = "image_\(index).\(url.pathExtension)"
                let dest = snipDir.appendingPathComponent(filename)
                try? FileManager.default.copyItem(at: url, to: dest)
                itemMetas.append(["type": "image", "file": filename])
                
            case .file(let url, let mimeType):
                let filename = url.lastPathComponent
                let dest = snipDir.appendingPathComponent(filename)
                try? FileManager.default.copyItem(at: url, to: dest)
                itemMetas.append(["type": "file", "file": filename, "mimeType": mimeType])
            }
        }
        
        meta["items"] = itemMetas
        
        let metaPath = snipDir.appendingPathComponent("meta.json")
        if let data = try? JSONSerialization.data(withJSONObject: meta) {
            try? data.write(to: metaPath)
        }
    }
}
```

### 4.3 Android Share Target

```xml
<!-- android/app/src/main/AndroidManifest.xml -->
<activity
    android:name=".ShareReceiverActivity"
    android:theme="@style/ShareTheme"
    android:exported="true">
    
    <intent-filter>
        <action android:name="android.intent.action.SEND" />
        <category android:name="android.intent.category.DEFAULT" />
        <data android:mimeType="text/plain" />
    </intent-filter>
    
    <intent-filter>
        <action android:name="android.intent.action.SEND" />
        <category android:name="android.intent.category.DEFAULT" />
        <data android:mimeType="image/*" />
    </intent-filter>
    
    <intent-filter>
        <action android:name="android.intent.action.SEND" />
        <category android:name="android.intent.category.DEFAULT" />
        <data android:mimeType="application/pdf" />
    </intent-filter>
    
    <intent-filter>
        <action android:name="android.intent.action.SEND_MULTIPLE" />
        <category android:name="android.intent.category.DEFAULT" />
        <data android:mimeType="image/*" />
    </intent-filter>
</activity>
```

Android is more generous with share targets — can show a mini Activity with tree selector, preview, and note field. More memory available than iOS share extensions.

### 4.4 Pending Snip Processing

When the main app comes to foreground:

```typescript
// mobile/src/services/pending-processor.ts

export async function processPendingSnips(): Promise<number> {
  const pendingDir = `${FileSystem.documentDirectory}../shared/pending`
  const entries = await FileSystem.readDirectoryAsync(pendingDir)
  
  let processed = 0
  
  for (const snipId of entries) {
    const metaPath = `${pendingDir}/${snipId}/meta.json`
    const metaJson = await FileSystem.readAsStringAsync(metaPath)
    const meta = JSON.parse(metaJson)
    
    try {
      // Process each item
      for (const item of meta.items) {
        switch (item.type) {
          case 'url':
            await processUrlSnip(snipId, item.value, meta.note)
            break
          case 'text':
            await processTextSnip(snipId, item.value, meta.note)
            break
          case 'image':
            await processImageSnip(snipId, `${pendingDir}/${snipId}/${item.file}`, meta.note)
            break
          case 'file':
            await processFileSnip(snipId, `${pendingDir}/${snipId}/${item.file}`, item.mimeType, meta.note)
            break
        }
      }
      
      // Clean up pending
      await FileSystem.deleteAsync(`${pendingDir}/${snipId}`)
      processed++
      
    } catch (err) {
      console.error(`Failed to process pending snip ${snipId}:`, err)
      // Leave in pending dir for retry
    }
  }
  
  if (processed > 0) {
    // Show notification
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Knowledge Tree',
        body: `📎 ${processed} snip${processed > 1 ? 's' : ''} processed and saved`,
      },
      trigger: null // Immediate
    })
  }
  
  return processed
}

async function processUrlSnip(snipId: string, url: string, note: string) {
  // 1. Fetch the page
  const response = await fetch(url)
  const html = await response.text()
  
  // 2. Run Readability extraction
  const article = extractReadableContent(html, url)
  
  // 3. Download images from article
  const images = await downloadArticleImages(article)
  
  // 4. Generate thumbnail (screenshot not possible on mobile,
  //    so use first image or og:image)
  const thumbnail = await generateThumbnail(article, images)
  
  // 5. Run LLM categorization (if available)
  const suggestion = await categorizeSnip(article.textContent, article.title)
  
  // 6. If auto-save: save directly with LLM suggestion
  //    If manual: queue for user review
  if (settings.autoSave && suggestion) {
    await saveSnip({
      treeId: suggestion.treeId,
      path: suggestion.path,
      title: suggestion.title || article.title,
      note,
      contentType: 'text',
      files: [
        { filename: 'content.html', data: article.html, role: 'primary' },
        { filename: 'clean.txt', data: article.textContent, role: 'clean-text' },
        ...(thumbnail ? [{ filename: 'thumb.webp', data: thumbnail, role: 'thumbnail' }] : []),
      ],
      source: { url, domain: new URL(url).hostname, pageTitle: article.title },
      analysis: suggestion,
    })
  } else {
    // Queue for review in app
    await db.pendingReview.add({
      id: snipId,
      type: 'url',
      url,
      title: article.title,
      textContent: article.textContent,
      suggestion,
      note,
      created: Date.now(),
    })
  }
}
```

---

## 5. Local Storage

### 5.1 SQLite Schema

Mobile uses SQLite instead of IndexedDB for better performance:

```sql
-- Core tables (same data model as SPEC-001, relational format)

CREATE TABLE identity (
  id TEXT PRIMARY KEY DEFAULT 'primary',
  public_key BLOB NOT NULL,           -- 32 bytes
  encrypted_secret BLOB NOT NULL,     -- encrypted ed25519 secret key
  salt BLOB NOT NULL,                 -- Argon2 salt
  nonce BLOB NOT NULL,                -- secretbox nonce
  display_name TEXT,
  created INTEGER NOT NULL
);

CREATE TABLE trees (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT,
  visibility TEXT NOT NULL DEFAULT 'private',  -- 'private'|'public'|'shared'
  root_node_id TEXT NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  node_count INTEGER DEFAULT 0,
  snip_count INTEGER DEFAULT 0,
  total_size INTEGER DEFAULT 0,
  tags TEXT,                           -- JSON array
  sharing TEXT                         -- JSON (SharedMember[] + keyVersion)
);

CREATE TABLE nodes (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES trees(id) ON DELETE CASCADE,
  type TEXT NOT NULL,                  -- 'branch'|'snip'
  title TEXT NOT NULL,
  parent_id TEXT REFERENCES nodes(id),
  children TEXT NOT NULL DEFAULT '[]', -- JSON array of NodeIds (ordered)
  note TEXT,
  tags TEXT,                           -- JSON array
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX idx_nodes_tree ON nodes(tree_id);
CREATE INDEX idx_nodes_parent ON nodes(tree_id, parent_id);

CREATE TABLE snip_data (
  node_id TEXT PRIMARY KEY REFERENCES nodes(id) ON DELETE CASCADE,
  source_url TEXT NOT NULL,
  source_domain TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  page_title TEXT,
  author TEXT,
  published_at INTEGER,
  content_type TEXT NOT NULL,
  anchor TEXT,                         -- JSON (selector, textBefore, textAfter)
  analysis TEXT                        -- JSON (SnipAnalysis)
);

CREATE TABLE snip_files (
  id TEXT PRIMARY KEY,                 -- node_id/filename
  node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  role TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  file_path TEXT NOT NULL              -- Path on device filesystem
);
CREATE INDEX idx_snip_files_node ON snip_files(node_id);

CREATE TABLE cross_links (
  id TEXT PRIMARY KEY,
  from_owner TEXT NOT NULL,
  from_tree TEXT NOT NULL,
  from_node TEXT NOT NULL,
  to_owner TEXT NOT NULL,
  to_tree TEXT NOT NULL,
  to_node TEXT NOT NULL,
  created_by TEXT NOT NULL,
  label TEXT,
  bidirectional INTEGER DEFAULT 0,
  signature TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX idx_crosslinks_from ON cross_links(from_tree, from_node);
CREATE INDEX idx_crosslinks_to ON cross_links(to_tree, to_node);

-- Network tables

CREATE TABLE follows (
  address TEXT PRIMARY KEY,
  display_name TEXT,
  followed_at INTEGER NOT NULL,
  last_checked INTEGER,
  last_seen_seq INTEGER DEFAULT 0,
  tracked_trees TEXT                   -- JSON array of tracked tree IDs
);

CREATE TABLE publish_log (
  tree_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  infohash TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  PRIMARY KEY (tree_id, seq)
);

-- Processing queues

CREATE TABLE pending_review (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  url TEXT,
  title TEXT,
  text_content TEXT,
  suggestion TEXT,                     -- JSON (LLM suggestion)
  note TEXT,
  created INTEGER NOT NULL
);

CREATE TABLE download_queue (
  id TEXT PRIMARY KEY,
  snip_id TEXT NOT NULL,
  url TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  progress REAL DEFAULT 0,
  attempts INTEGER DEFAULT 0,
  created INTEGER NOT NULL
);

CREATE TABLE corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT,
  suggested_tree TEXT,
  suggested_path TEXT,
  actual_tree TEXT,
  actual_path TEXT,
  keywords TEXT,
  created INTEGER NOT NULL
);
```

### 5.2 File Storage

Content blobs stored on filesystem (not in SQLite — better for large files):

```
App Documents/
├── trees/
│   ├── <tree-id>/
│   │   └── snippets/
│   │       ├── <node-id>/
│   │       │   ├── content.html
│   │       │   ├── clean.txt
│   │       │   ├── thumb.webp
│   │       │   └── meta.json
│   │       └── <node-id>/
│   │           ├── image.jpg
│   │           └── thumb.webp
│   └── <tree-id>/
│       └── ...
├── cache/                 # Downloaded trees from followed users
│   ├── <address>/
│   │   └── <tree-id>/
│   │       └── ...
│   └── ...
└── temp/                  # Processing temp files
```

### 5.3 Keychain / Keystore

Identity keys stored in the platform's secure enclave:

```typescript
// mobile/src/services/identity.ts

import * as SecureStore from 'expo-secure-store'

export async function storeIdentity(
  publicKey: Uint8Array,
  encryptedSecret: Uint8Array,
  salt: Uint8Array,
  nonce: Uint8Array
) {
  await SecureStore.setItemAsync('kt_pubkey', toHex(publicKey), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY
  })
  await SecureStore.setItemAsync('kt_enc_secret', toHex(encryptedSecret), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY
  })
  await SecureStore.setItemAsync('kt_salt', toHex(salt))
  await SecureStore.setItemAsync('kt_nonce', toHex(nonce))
}

export async function unlockIdentity(passphrase: string): Promise<Identity> {
  const pubkey = hexToBytes(await SecureStore.getItemAsync('kt_pubkey'))
  const encSecret = hexToBytes(await SecureStore.getItemAsync('kt_enc_secret'))
  const salt = hexToBytes(await SecureStore.getItemAsync('kt_salt'))
  const nonce = hexToBytes(await SecureStore.getItemAsync('kt_nonce'))
  
  // Derive key from passphrase
  const kdfKey = await argon2id(passphrase, salt, { m: 64 * 1024, t: 3, p: 1 })
  
  // Decrypt secret key
  const secretKey = nacl.secretbox.open(encSecret, nonce, kdfKey)
  if (!secretKey) throw new Error('Wrong passphrase')
  
  return { signingPublicKey: pubkey, signingSecretKey: secretKey }
}

// Biometric unlock (iOS Face ID / Android fingerprint)
export async function unlockWithBiometric(): Promise<Identity> {
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: 'Unlock Knowledge Tree',
    fallbackLabel: 'Use passphrase'
  })
  
  if (!result.success) throw new Error('Biometric auth failed')
  
  // Biometric unlocks the Keychain entry directly
  // (set keychainAccessible to WHEN_UNLOCKED_THIS_DEVICE_ONLY with biometric policy)
  return loadIdentityFromKeychain()
}
```

---

## 6. WebTorrent on Mobile

### 6.1 Mobile WebTorrent Architecture

```
Mobile has advantages over browser:
  ✓ Native UDP sockets → real DHT (no WebSocket relay needed!)
  ✓ Background execution (with limits)
  ✓ More memory for torrent operations
  ✓ Can participate as "hybrid peer" (WebRTC + native protocols)
  
Mobile challenges:
  ✗ Battery drain from constant networking
  ✗ Cellular data usage
  ✗ iOS background execution is heavily limited
  ✗ App can be killed by OS at any time
```

### 6.2 Seeding Strategy

```typescript
// mobile/src/services/torrent-service.ts

interface MobileSeedConfig {
  seedOnWifiOnly: boolean             // Default: true
  seedOnCellular: boolean             // Default: false
  maxUploadRateWifi: number           // Default: 512 KB/s
  maxUploadRateCellular: number       // Default: 0 (disabled)
  pauseOnLowBattery: boolean          // Default: true (< 20%)
  maxConcurrentSeeds: number          // Default: 10
  seedWhileCharging: boolean          // Default: true (more aggressive)
}

export class MobileTorrentService {
  private client: WebTorrent.Instance | null = null
  private config: MobileSeedConfig
  
  async start() {
    const netInfo = await NetInfo.fetch()
    
    if (netInfo.type === 'wifi' || this.config.seedOnCellular) {
      this.client = new WebTorrent({
        maxConns: 20,    // Lower than desktop
        uploadLimit: this.getUploadLimit(netInfo.type),
      })
      
      // Seed public trees
      const trees = await db.getPublicTrees()
      for (const tree of trees.slice(0, this.config.maxConcurrentSeeds)) {
        await this.seedTree(tree.id)
      }
    }
    
    // Listen for network changes
    NetInfo.addEventListener(state => {
      this.handleNetworkChange(state)
    })
    
    // Listen for battery changes
    Battery.addBatteryLevelListener(({ batteryLevel }) => {
      if (batteryLevel < 0.2 && this.config.pauseOnLowBattery) {
        this.pauseAllSeeding()
      }
    })
  }
  
  private handleNetworkChange(state: NetInfoState) {
    if (state.type === 'wifi') {
      this.resumeSeeding()
    } else if (state.type === 'cellular' && !this.config.seedOnCellular) {
      this.pauseAllSeeding()
    } else if (!state.isConnected) {
      this.pauseAllSeeding()
    }
  }
}
```

### 6.3 DHT on Mobile (Native UDP)

Mobile apps can use native UDP, so they talk to the real BitTorrent DHT directly:

```typescript
// mobile/src/services/dht-native.ts

import dgram from 'react-native-udp'

export class NativeDHTClient {
  private socket: any
  private routingTable: RoutingTable
  
  async init() {
    this.socket = dgram.createSocket('udp4')
    this.socket.bind(0)  // Random port
    
    this.socket.on('message', (data: Buffer, rinfo: any) => {
      this.handleDHTMessage(data, rinfo)
    })
    
    // Bootstrap
    await this.bootstrap([
      { host: 'router.bittorrent.com', port: 6881 },
      { host: 'dht.transmissionbt.com', port: 6881 },
      { host: 'router.utorrent.com', port: 6881 },
    ])
  }
  
  // BEP 44: Store mutable item
  async put(key: Buffer, value: Buffer, opts: { seq: number, sig: Buffer, salt?: Buffer }) {
    const target = sha1(key, opts.salt)
    const closestNodes = this.routingTable.closest(target, 8)
    
    for (const node of closestNodes) {
      await this.sendPut(node, { k: key, v: value, ...opts })
    }
  }
  
  // BEP 44: Retrieve mutable item
  async get(target: Buffer): Promise<DHTGetResult | null> {
    const closestNodes = this.routingTable.closest(target, 8)
    
    for (const node of closestNodes) {
      const result = await this.sendGet(node, target)
      if (result && result.v) return result
    }
    
    return null
  }
}
```

This is a major advantage over the browser extension — mobile doesn't need the WebSocket relay.

---

## 7. Background Sync

### 7.1 iOS Background Modes

```
iOS severely limits background execution. Available mechanisms:

1. Background App Refresh (BAR)
   - OS decides when to wake your app
   - ~30 seconds of execution time
   - Perfect for: checking followed users, processing pending snips
   
2. Background URL Session
   - Downloads/uploads continue when app is backgrounded
   - Good for: torrent downloads (large files)
   
3. BGProcessingTask
   - Up to several minutes of processing
   - Runs when device is idle + charging
   - Good for: torrent re-packaging, LLM categorization queue

Strategy:
  - Register BGAppRefreshTask for follow checking
  - Register BGProcessingTask for heavy processing
  - Use Background URL Session for large downloads
  - Accept that seeding stops when app is backgrounded
```

```typescript
// mobile/src/services/background-ios.ts

import * as TaskManager from 'expo-task-manager'
import * as BackgroundFetch from 'expo-background-fetch'

const CHECK_FOLLOWS_TASK = 'CHECK_FOLLOWS'
const PROCESS_PENDING_TASK = 'PROCESS_PENDING'

// Register tasks
TaskManager.defineTask(CHECK_FOLLOWS_TASK, async () => {
  const updates = await checkFollowedUsers()
  
  if (updates.length > 0) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Knowledge Tree',
        body: `🌲 ${updates.length} tree${updates.length > 1 ? 's' : ''} updated`,
      },
      trigger: null
    })
    return BackgroundFetch.BackgroundFetchResult.NewData
  }
  
  return BackgroundFetch.BackgroundFetchResult.NoData
})

TaskManager.defineTask(PROCESS_PENDING_TASK, async () => {
  const count = await processPendingSnips()
  await processLLMQueue()
  await republishDirtyTrees()
  
  return count > 0 
    ? BackgroundFetch.BackgroundFetchResult.NewData
    : BackgroundFetch.BackgroundFetchResult.NoData
})

// Register on app startup
export async function registerBackgroundTasks() {
  await BackgroundFetch.registerTaskAsync(CHECK_FOLLOWS_TASK, {
    minimumInterval: 15 * 60,  // 15 minutes minimum
    stopOnTerminate: false,
    startOnBoot: true,
  })
  
  // Processing task (iOS 13+ BGProcessingTask)
  // Runs when device is idle + charging
  await BackgroundFetch.registerTaskAsync(PROCESS_PENDING_TASK, {
    minimumInterval: 30 * 60,
    stopOnTerminate: false,
    startOnBoot: true,
  })
}
```

### 7.2 Android Background

```
Android is more flexible:

1. WorkManager (recommended)
   - Guaranteed execution (survives app kill, device reboot)
   - Constraints: network, charging, idle
   - Perfect for all background tasks

2. Foreground Service (for active seeding)
   - Persistent notification: "Seeding 3 trees · 12 peers"
   - User can see and control seeding
   - Stays alive as long as notification is shown
```

```typescript
// mobile/src/services/background-android.ts

// WorkManager tasks (via expo-task-manager / react-native-background-actions)

export async function registerAndroidBackground() {
  // Periodic follow checking
  await BackgroundActions.start({
    taskName: 'check-follows',
    taskTitle: 'Knowledge Tree Sync',
    taskDesc: 'Checking for tree updates',
    taskIcon: { name: 'ic_notification', type: 'mipmap' },
    period: 15 * 60 * 1000,  // 15 minutes
    constraints: {
      networkType: 'connected'
    }
  }, async () => {
    await checkFollowedUsers()
    await processPendingSnips()
    await processLLMQueue()
  })
}

// Optional: foreground service for active seeding
export async function startSeedingService() {
  await BackgroundActions.start({
    taskName: 'seeding',
    taskTitle: 'Knowledge Tree',
    taskDesc: 'Seeding your public trees',
    taskIcon: { name: 'ic_seed', type: 'mipmap' },
    ongoing: true,
    visibility: 'public',
    actions: [
      { type: 'button', text: 'Stop Seeding', id: 'stop' }
    ]
  }, async () => {
    const torrentService = new MobileTorrentService()
    await torrentService.start()
    
    // Keep alive until stopped
    await new Promise(() => {})
  })
}
```

---

## 8. Mobile UI

### 8.1 Navigation Structure

```
Tab Navigator (bottom)
├── 🌲 Trees
│   ├── Tree list (FlatList with collapsible sections)
│   │   ├── Tap tree → expand to show branches
│   │   ├── Tap branch → show child nodes
│   │   ├── Tap snip → navigate to SnipDetail
│   │   ├── Long press → context menu (rename, move, delete)
│   │   └── Pull-to-refresh → check for updates
│   ├── Floating action button [+] → new tree
│   └── Header: search bar
│
├── 👥 Following
│   ├── Followed users list
│   │   ├── User → their public trees
│   │   ├── Badge: "3 new" on updated trees
│   │   └── Tap tree → browse (read-only)
│   ├── [+ Follow] → paste pubkey or scan QR
│   └── Suggested follows
│
├── 🔍 Discover
│   ├── Topic search
│   ├── Topic grid (popular topics)
│   ├── Trending trees
│   └── Featured directories
│
└── 👤 Profile
    ├── Your identity (short address, QR code)
    ├── Seed score
    ├── Network status (peers, seeding)
    ├── Pending snips queue
    ├── Settings
    │   ├── Identity management (backup, restore)
    │   ├── LLM configuration
    │   ├── Network (WiFi-only, upload limits)
    │   ├── Storage management
    │   └── Theme
    └── About

Stack screens (pushed on top):
  ├── SnipDetail      — Full snip view with content, tags, cross-links
  ├── TreeDetail      — Full tree view with graph mini-map
  ├── InAppBrowser    — WebView with snip injection
  ├── ReviewPending   — Review and categorize pending snips
  ├── QRScanner       — Scan another user's QR code
  └── EditSnip        — Edit title, note, tags, tree placement
```

### 8.2 In-App Browser

The in-app browser is a WebView with Knowledge Tree integration:

```typescript
// mobile/src/screens/InAppBrowser.tsx

export function InAppBrowser({ url }: { url: string }) {
  const webViewRef = useRef<WebView>(null)
  const [selection, setSelection] = useState<string | null>(null)
  
  // Inject script to detect text selection
  const injectedJS = `
    document.addEventListener('selectionchange', () => {
      const sel = window.getSelection();
      if (sel && sel.toString().trim()) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'selection',
          text: sel.toString(),
          html: sel.rangeCount > 0 
            ? new XMLSerializer().serializeToString(sel.getRangeAt(0).cloneContents())
            : sel.toString()
        }));
      } else {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'selection-cleared' }));
      }
    });
    true;
  `
  
  return (
    <View style={styles.container}>
      <WebView
        ref={webViewRef}
        source={{ uri: url }}
        injectedJavaScript={injectedJS}
        onMessage={(event) => {
          const msg = JSON.parse(event.nativeEvent.data)
          if (msg.type === 'selection') {
            setSelection(msg)
          } else if (msg.type === 'selection-cleared') {
            setSelection(null)
          }
        }}
      />
      
      {/* Snip button appears when text is selected */}
      {selection && (
        <TouchableOpacity
          style={styles.snipButton}
          onPress={() => handleSnip(selection, url)}
        >
          <Text style={styles.snipButtonText}>📎 Snip</Text>
        </TouchableOpacity>
      )}
      
      {/* Bottom toolbar */}
      <View style={styles.toolbar}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Icon name="arrow-left" />
        </TouchableOpacity>
        <TouchableOpacity onPress={() => handleSnipFullPage(url)}>
          <Icon name="file-text" />
        </TouchableOpacity>
        <TouchableOpacity onPress={() => shareUrl(url)}>
          <Icon name="share" />
        </TouchableOpacity>
      </View>
    </View>
  )
}
```

### 8.3 Snip Save Flow (Mobile)

```
FLOW 1: From share sheet (most common mobile flow)

  [Other app] → Share → "Knowledge Tree"
  → Share extension opens
  ┌──────────────────────────────┐
  │ 📎 Snip to Knowledge Tree   │
  ├──────────────────────────────┤
  │                              │
  │ [URL preview / text / image] │
  │                              │
  │ 🌳 [Auto: Cinema > Nolan ▾] │
  │                              │
  │ Note: ___________________    │
  │                              │
  │        [Cancel] [Save 📎]   │
  └──────────────────────────────┘
  → Save → dismiss
  → Background processing completes later
  → Notification: "📎 Saved to Cinema > Nolan > Techniques"

FLOW 2: From in-app browser

  [Knowledge Tree app] → Browse → select text → tap "📎 Snip"
  → Bottom sheet slides up
  ┌──────────────────────────────┐
  │ ┄┄┄┄┄┄ (drag handle)        │
  │                              │
  │ "Selected text preview..."   │
  │ ── example.com               │
  │                              │
  │ 🤖 Cinema > Nolan > Techniques
  │    [✓ Accept] [✎ Change]    │
  │                              │
  │ Note: ___________________    │
  │ Tags: filmmaking · effects   │
  │                              │
  │ 🔗 Link: Engineering > Proto │
  │    [Link it] [Skip]         │
  │                              │
  │        [Save 📎]            │
  └──────────────────────────────┘

FLOW 3: Manual snip (from Trees tab)

  [Trees tab] → [+] → "📎 New Snip"
  → Full screen editor
  → Paste URL, type note, or attach file
  → LLM suggests placement
  → Save
```

---

## 9. On-Device LLM

### 9.1 llama.cpp Bindings

```typescript
// mobile/src/services/local-llm.ts

// react-native-llama (llama.cpp bindings for React Native)
import { Llama } from 'react-native-llama'

export class MobileLLM {
  private model: Llama | null = null
  private modelPath: string
  
  async init() {
    // Model stored in app documents
    this.modelPath = `${FileSystem.documentDirectory}models/phi-3-mini-4k-q4.gguf`
    
    // Check if model exists
    const exists = await FileSystem.getInfoAsync(this.modelPath)
    if (!exists.exists) {
      // Model needs to be downloaded first (user-triggered)
      return false
    }
    
    this.model = new Llama({
      modelPath: this.modelPath,
      contextSize: 2048,
      threads: 4,          // Use 4 cores (balanced)
      gpuLayers: 0,        // CPU-only for compatibility
    })
    
    return true
  }
  
  async categorize(text: string, treeSummary: string): Promise<LLMSuggestion | null> {
    if (!this.model) return null
    
    const prompt = buildCategorizationPrompt(text, treeSummary)
    
    const result = await this.model.completion({
      prompt,
      maxTokens: 200,
      temperature: 0.3,
      stopSequences: ['}'],  // Stop after JSON closes
    })
    
    try {
      return JSON.parse(result.text + '}')
    } catch {
      return null
    }
  }
}
```

### 9.2 Model Management

```
Supported models (sorted by size):
  Phi-3 Mini (Q4):    ~2.3 GB  — Best quality/size for phones
  TinyLlama (Q4):     ~700 MB  — Minimal, still useful
  Gemma 2B (Q4):      ~1.5 GB  — Good alternative

Download flow:
  Settings → LLM → "Download local model"
  → Show model options with sizes
  → Download (progress bar)
  → "Model ready! Categorization will now work automatically."

Storage:
  Models stored in app documents directory
  User can delete model to reclaim space
  Model download is always optional
```

---

## 10. Cross-Device Sync

### 10.1 Same Identity, Multiple Devices

```
User has:
  - Chrome extension on laptop (identity A)
  - iOS app on phone (identity A — same mnemonic phrase)
  - Desktop app on PC (identity A — same mnemonic phrase)

All devices publish to the same DHT key (same ed25519 pubkey).
All devices can resolve and download from each other.

Sync flow:
  1. Phone creates a snip
  2. Phone updates local tree
  3. Phone publishes to DHT: seq=5 for tree "cinema"
  4. Laptop's offscreen doc checks DHT every 15 min
  5. Laptop sees seq=5 (was seq=4) → downloads update
  6. Laptop merges new snip into local copy
  
Conflict: if two devices publish at the same seq, last-write-wins.
Future: CRDT-based merge (see SPEC-001 §8.3 from architecture discussion).
```

### 10.2 Efficient Sync

```
Not every device needs every file:

Phone priorities:
  - tree.json (always sync — it's small)
  - thumbnails (sync for browsing)
  - text content (sync — small files)
  - full images (sync on WiFi only)
  - full video/audio (never auto-sync to phone)

Desktop priorities:
  - everything (it has storage and bandwidth)

Strategy:
  - tree.json is always the first file downloaded
  - Device requests specific files on demand
  - Thumbnails prefetched for visible nodes
  - Full content downloaded when user navigates to snip
```

---

## 11. Platform Permissions

### 11.1 iOS

```
Info.plist entries:
  NSPhotoLibraryUsageDescription     — "Save snipped images to your library"
  NSCameraUsageDescription           — "Capture visual snips with your camera"
  NSFaceIDUsageDescription           — "Unlock your knowledge tree with Face ID"
  NSLocalNetworkUsageDescription     — "Connect to peers for knowledge sharing"

Capabilities:
  - App Groups (shared container with share extension)
  - Background Modes:
    - Background fetch
    - Background processing
  - Keychain Sharing (between main app and share extension)
```

### 11.2 Android

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.USE_BIOMETRIC" />
<uses-permission android:name="android.permission.CAMERA" />
<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" />
<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" />
<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
```

---

*End of SPEC-005. Next: SPEC-006 (Proof-of-Seed Deep Dive) or SPEC-007 (Implementation Plan).*

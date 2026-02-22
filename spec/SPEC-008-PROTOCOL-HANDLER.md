# SPEC-008: Protocol Handler & Deep Linking

> How `graft://` URLs work: URL scheme definition, browser extension interception,
> OS-level registration, DHT resolution from URLs, explorer deep linking, and
> web gateway fallback for users without the extension.
> References: SPEC-001 (Data Model), SPEC-003 (P2P Network), SPEC-004 (Extension Architecture), SPEC-006 (UX Flows).

**Status:** DRAFT
**Version:** 0.1
**Last Updated:** 2026-02-11

---

## 1. Design Principles

1. **A URL is a place.** `graft://` makes the knowledge graph feel like a navigable space, not a tool. You go *to* a tree, not open a file.
2. **Works with just the extension.** No native app required. The browser extension intercepts `graft://` URLs and handles everything.
3. **Graceful degradation.** If someone clicks a `graft://` link without the extension, they land on a web gateway that explains what Graft is and lets them preview the content (if available via public seed nodes).
4. **Zero ambiguity.** Every `graft://` URL resolves deterministically to exactly one piece of content via cryptographic identity + content addressing.
5. **Shareable everywhere.** `graft://` links work in chat, email, social media, QR codes, documents — anywhere a URL works.

---

## 2. URL Scheme

### 2.1 Scheme Registration

The scheme is `graft`. Not `web+graft` (that's a fallback for browsers that block unregistered schemes — see §6.2).

```
graft://<resource-type>/<identifier>[/<path>][?<params>]
```

### 2.2 Resource Types & URL Structure

```
IDENTITY (a user)
  graft://user/<pubkey-hex>
  graft://user/<pubkey-hex>?name=hint

  Examples:
    graft://user/7f3a9b2c...64chars
    graft://user/7f3a9b2c...64chars?name=alice

FOREST (all public trees for a user)
  graft://forest/<pubkey-hex>

  Examples:
    graft://forest/7f3a9b2c...64chars

TREE (a specific tree)
  graft://tree/<pubkey-hex>/<tree-id>

  Examples:
    graft://tree/7f3a9b2c...64chars/cinema
    graft://tree/7f3a9b2c...64chars/distributed-systems

NODE (a specific node within a tree)
  graft://tree/<pubkey-hex>/<tree-id>/<node-path>

  Examples:
    graft://tree/7f3a9b2c...64chars/cinema/directors/kubrick
    graft://tree/7f3a9b2c...64chars/physics/quantum/entanglement

SNIP (a specific content snip by hash)
  graft://snip/<content-hash>

  Examples:
    graft://snip/sha256-a1b2c3d4...64chars

CROSS-LINK (a specific connection between trees)
  graft://crosslink/<link-id>
  graft://crosslink/<source-pubkey>/<source-tree>/<source-node>/<target-pubkey>/<target-tree>/<target-node>

  Examples:
    graft://crosslink/sha256-e5f6a7b8...64chars
    graft://crosslink/7f3a.../cinema/kubrick/b2c4.../philosophy/existentialism

EXPLORE (entry point for discovery — the "homepage")
  graft://explore
  graft://explore/<topic>

  Examples:
    graft://explore
    graft://explore/quantum-computing
    graft://explore/topic/cinema

SEARCH (search across known graph)
  graft://search?q=<query>

  Examples:
    graft://search?q=distributed+systems
    graft://search?q=kubrick+cinematography
```

### 2.3 Short URLs

Full pubkey-hex URLs are 64 characters. For shareability, support short addresses (first 16 hex chars from SPEC-001 §2.1):

```
graft://tree/7f3a9b2c4d5e6f01/cinema

Resolution: extension tries short address against local known-peers cache.
If ambiguous (multiple known peers share prefix), prompt user to disambiguate.
If unknown, fall back to DHT scan (slower, may fail).
```

Short addresses are convenience, not canonical. Canonical URLs always use full 64-char pubkey.

### 2.4 URL Encoding Rules

```
- Pubkey: lowercase hex, 64 chars (full) or 16 chars (short)
- Tree ID: lowercase alphanumeric + hyphens, as defined in SPEC-001
- Node path: slash-separated segments, URL-encoded if containing special chars
- Content hash: prefixed with algorithm, e.g. sha256-<hex>
- Query params: standard URL encoding
```

---

## 3. Extension Interception (Primary Handler)

The browser extension is the primary `graft://` handler. No native app needed.

### 3.1 Interception Strategy

Chrome and Firefox don't natively allow extensions to register custom protocol handlers (only `navigator.registerProtocolHandler` for `web+` schemes). Instead, we intercept at multiple layers:

```
LAYER 1: Omnibox / URL bar
  User types "graft://..." in the address bar.
  Chrome treats unknown schemes as search queries.

  Solution: Use chrome.omnibox API with keyword trigger.
  Register keyword: "graft"

  User types: "graft tree/7f3a.../cinema"
  → Extension catches it via onInputEntered
  → Parses as graft://tree/7f3a.../cinema
  → Opens explorer tab with resolved content

LAYER 2: Link clicks on web pages
  A webpage contains <a href="graft://tree/7f3a.../cinema">
  Browser blocks navigation (unknown scheme).

  Solution: Content script intercepts clicks on graft:// links.

  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[href^="graft://"]')
    if (link) {
      e.preventDefault()
      chrome.runtime.sendMessage({
        type: 'NAVIGATE_GRAFT',
        url: link.href
      })
    }
  })

LAYER 3: Programmatic navigation / window.location
  A script sets window.location = "graft://..."

  Solution: Content script uses MutationObserver or
  beforeunload to catch scheme navigations. Less reliable.
  Fallback: webNavigation API in service worker.

LAYER 4: External (links from other apps — email, chat, etc.)
  User clicks graft:// link in Slack, email, etc.
  OS doesn't know what to do with it.

  Solution A (extension only): Can't intercept external links.
  Solution B (with companion native app): OS-level protocol handler
  that opens graft:// in browser with extension. See §4.
  Solution C (web gateway fallback): Rewrite graft:// as
  https://graft.pub/... which redirects to extension or shows preview.
  See §6.
```

### 3.2 Service Worker Handler

```typescript
// background/service-worker.ts

// Omnibox integration
chrome.omnibox.setDefaultSuggestion({
  description: 'Navigate Graft: %s'
})

chrome.omnibox.onInputEntered.addListener((text, disposition) => {
  const url = parseGraftInput(text)
  if (!url) return

  handleGraftNavigation(url, disposition)
})

// Message handler for content script interceptions
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'NAVIGATE_GRAFT') {
    handleGraftNavigation(msg.url, 'currentTab')
    sendResponse({ ok: true })
  }
})

async function handleGraftNavigation(
  graftUrl: string,
  disposition: 'currentTab' | 'newForegroundTab' | 'newBackgroundTab'
) {
  const parsed = parseGraftUrl(graftUrl)
  if (!parsed) {
    // Invalid URL — open error page
    openExplorerTab({ error: 'invalid_url', raw: graftUrl }, disposition)
    return
  }

  // Route to explorer with parsed components
  openExplorerTab(parsed, disposition)
}
```

### 3.3 URL Parser

```typescript
// shared/graft-url.ts

interface GraftUrl {
  scheme: 'graft'
  resourceType: 'user' | 'forest' | 'tree' | 'snip' | 'crosslink' | 'explore' | 'search'
  pubkey?: string          // Full 64-char or short 16-char
  treeId?: string
  nodePath?: string[]      // Split path segments
  contentHash?: string
  query?: string
  params?: Record<string, string>
}

function parseGraftUrl(input: string): GraftUrl | null {
  // Normalize: accept both "graft://..." and "graft ..." (from omnibox)
  let url = input.trim()
  if (!url.startsWith('graft://')) {
    url = 'graft://' + url
  }

  // Remove scheme
  const body = url.slice('graft://'.length)

  // Split path and query
  const [pathPart, queryPart] = body.split('?', 2)
  const segments = pathPart.split('/').filter(Boolean)
  const params = queryPart ? Object.fromEntries(new URLSearchParams(queryPart)) : {}

  if (segments.length === 0) {
    return { scheme: 'graft', resourceType: 'explore', params }
  }

  const resourceType = segments[0]

  switch (resourceType) {
    case 'user':
      if (segments.length < 2) return null
      return {
        scheme: 'graft',
        resourceType: 'user',
        pubkey: segments[1],
        params
      }

    case 'forest':
      if (segments.length < 2) return null
      return {
        scheme: 'graft',
        resourceType: 'forest',
        pubkey: segments[1],
        params
      }

    case 'tree':
      if (segments.length < 3) return null
      return {
        scheme: 'graft',
        resourceType: 'tree',
        pubkey: segments[1],
        treeId: segments[2],
        nodePath: segments.length > 3 ? segments.slice(3) : undefined,
        params
      }

    case 'snip':
      if (segments.length < 2) return null
      return {
        scheme: 'graft',
        resourceType: 'snip',
        contentHash: segments[1],
        params
      }

    case 'crosslink':
      return {
        scheme: 'graft',
        resourceType: 'crosslink',
        contentHash: segments.length === 2 ? segments[1] : undefined,
        // Full form parsed separately if needed
        params
      }

    case 'explore':
      return {
        scheme: 'graft',
        resourceType: 'explore',
        nodePath: segments.length > 1 ? segments.slice(1) : undefined,
        params
      }

    case 'search':
      return {
        scheme: 'graft',
        resourceType: 'search',
        query: params.q,
        params
      }

    default:
      // Unknown resource type — might be a short-form:
      // graft://7f3a.../cinema → implicit tree
      if (isHex(segments[0]) && segments[0].length >= 16) {
        return {
          scheme: 'graft',
          resourceType: 'tree',
          pubkey: segments[0],
          treeId: segments[1],
          nodePath: segments.length > 2 ? segments.slice(2) : undefined,
          params
        }
      }
      return null
  }
}

// Canonical URL serializer
function toGraftUrl(parsed: GraftUrl): string {
  let path = parsed.resourceType

  switch (parsed.resourceType) {
    case 'user':
    case 'forest':
      path += '/' + parsed.pubkey
      break
    case 'tree':
      path += '/' + parsed.pubkey + '/' + parsed.treeId
      if (parsed.nodePath?.length) {
        path += '/' + parsed.nodePath.join('/')
      }
      break
    case 'snip':
      path += '/' + parsed.contentHash
      break
    case 'crosslink':
      if (parsed.contentHash) path += '/' + parsed.contentHash
      break
    case 'explore':
      if (parsed.nodePath?.length) path += '/' + parsed.nodePath.join('/')
      break
    case 'search':
      break
  }

  const params = new URLSearchParams(parsed.params || {})
  if (parsed.query) params.set('q', parsed.query)
  const qs = params.toString()

  return 'graft://' + path + (qs ? '?' + qs : '')
}
```

### 3.4 Content Script Link Interceptor

```typescript
// content/graft-links.ts
// Injected on all pages to intercept graft:// links

;(function() {
  // Intercept clicks on graft:// links
  document.addEventListener('click', (e: MouseEvent) => {
    const target = e.target as HTMLElement
    const anchor = target.closest('a') as HTMLAnchorElement | null
    if (!anchor) return

    const href = anchor.getAttribute('href')
    if (!href || !href.startsWith('graft://')) return

    e.preventDefault()
    e.stopPropagation()

    chrome.runtime.sendMessage({
      type: 'NAVIGATE_GRAFT',
      url: href,
      newTab: e.ctrlKey || e.metaKey || e.button === 1
    })
  }, true) // Capture phase — catch before page handlers

  // Also intercept middle-clicks (open in new tab)
  document.addEventListener('auxclick', (e: MouseEvent) => {
    if (e.button !== 1) return // Only middle click
    const target = e.target as HTMLElement
    const anchor = target.closest('a') as HTMLAnchorElement | null
    if (!anchor) return

    const href = anchor.getAttribute('href')
    if (!href || !href.startsWith('graft://')) return

    e.preventDefault()
    chrome.runtime.sendMessage({
      type: 'NAVIGATE_GRAFT',
      url: href,
      newTab: true
    })
  }, true)

  // Enhance graft:// links with visual indicator
  function decorateGraftLinks() {
    const links = document.querySelectorAll('a[href^="graft://"]')
    links.forEach(link => {
      if (link.getAttribute('data-graft-decorated')) return
      link.setAttribute('data-graft-decorated', 'true')
      link.classList.add('graft-link')

      // Add small graft icon before link text
      const icon = document.createElement('span')
      icon.className = 'graft-link-icon'
      icon.textContent = '🌿'  // Or SVG inline icon
      icon.style.cssText = 'margin-right:3px;font-size:0.9em;'
      link.prepend(icon)
    })
  }

  // Run on load and observe for dynamic content
  decorateGraftLinks()
  const observer = new MutationObserver(decorateGraftLinks)
  observer.observe(document.body, { childList: true, subtree: true })
})()
```

---

## 4. OS-Level Protocol Handler (Desktop App / Companion)

For `graft://` links clicked outside the browser (email clients, chat apps, terminal, file managers), the OS needs to know what application handles the `graft` scheme.

### 4.1 Native Messaging Host (Extension Companion)

A lightweight native app that registers `graft://` with the OS and forwards to the browser extension via Native Messaging.

```
USER CLICKS graft://tree/7f3a.../cinema IN SLACK
  → OS opens native companion app
  → Companion extracts URL
  → Companion opens Chrome/Firefox with:
      chrome-extension://<extension-id>/explorer.html#/tree/7f3a.../cinema
  → Extension handles from there
```

### 4.2 Platform Registration

**macOS** — Info.plist:
```xml
<key>CFBundleURLTypes</key>
<array>
  <dict>
    <key>CFBundleURLName</key>
    <string>Graft Protocol</string>
    <key>CFBundleURLSchemes</key>
    <array>
      <string>graft</string>
    </array>
  </dict>
</array>
```

**Windows** — Registry:
```reg
[HKEY_CLASSES_ROOT\graft]
@="URL:Graft Protocol"
"URL Protocol"=""

[HKEY_CLASSES_ROOT\graft\shell\open\command]
@="\"C:\\Program Files\\Graft\\graft-handler.exe\" \"%1\""
```

**Linux** — graft-handler.desktop:
```ini
[Desktop Entry]
Name=Graft Protocol Handler
Exec=graft-handler %u
Type=Application
MimeType=x-scheme-handler/graft;
NoDisplay=true
```

Register:
```bash
xdg-mime default graft-handler.desktop x-scheme-handler/graft
```

### 4.3 Native Companion App

Minimal implementation (Node.js / Rust / Go — whatever ships smallest):

```
graft-handler receives: graft://tree/7f3a.../cinema

1. Detect installed browser with Graft extension
   - Check Chrome registry for extension ID
   - Check Firefox profile for extension

2. Construct browser URL
   Chrome: chrome-extension://<ext-id>/explorer.html#/tree/7f3a.../cinema
   Firefox: moz-extension://<ext-uuid>/explorer.html#/tree/7f3a.../cinema

3. Open URL in browser
   macOS:   open -a "Google Chrome" "<url>"
   Windows: start chrome "<url>"
   Linux:   xdg-open "<url>" (or specific browser)

4. If no extension detected, open web gateway:
   https://graft.pub/tree/7f3a.../cinema
```

### 4.4 Installation

The native companion is optional. Installed via:
- Extension settings: "Enable system-wide graft:// links" → downloads + installs native host
- Standalone installer (for native app versions of Graft)
- Package managers: `brew install graft`, `winget install graft`, `apt install graft`

---

## 5. Resolution Flow

What happens when a `graft://` URL is navigated to, from parse to pixels.

### 5.1 Full Resolution Pipeline

```
INPUT: graft://tree/7f3a9b2c4d5e6f01a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5/cinema/directors/kubrick

STEP 1: PARSE
  resourceType = "tree"
  pubkey       = "7f3a9b2c..."  (64 chars)
  treeId       = "cinema"
  nodePath     = ["directors", "kubrick"]

STEP 2: LOCAL CACHE CHECK
  Check IndexedDB for cached tree:
    const cachedTree = await db.trees
      .where({ ownerPubkey: pubkey, treeId: 'cinema' })
      .first()

  If found AND fresh (last checked < 5 min ago):
    → Skip to STEP 5 (render immediately, check for updates in background)
  If found AND stale:
    → Render cached version immediately
    → Continue to STEP 3 in background to check for updates
  If not found:
    → Show loading state
    → Continue to STEP 3

STEP 3: DHT RESOLUTION (via SPEC-003 §4.3)
  Send to offscreen document:
    { type: 'RESOLVE_TREE', pubkey, treeId: 'cinema' }

  Offscreen doc:
    target = sha1(pubkeyBytes + encode('cinema'))
    result = await dht.get(target)
    verify ed25519 signature
    extract infohash from result

  Returns: { infohash, seq, signature }

STEP 4: TORRENT DOWNLOAD (via SPEC-003 §4.3)
  If infohash matches cached version → no download needed
  If different → download updated tree torrent
    torrent = client.add(infohash, { trackers: [...] })
    await torrent.ready
    treeJson = parse(torrent.file('tree.json'))

  Cache in IndexedDB. Begin seeding.

STEP 5: PATH RESOLUTION
  Walk nodePath through tree structure:
    tree → root.children → find("directors") → children → find("kubrick")

  If path invalid:
    → Show "node not found" in explorer with tree context
    → Suggest nearest matches

STEP 6: RENDER IN EXPLORER
  Open explorer tab (or update existing):
    chrome.tabs.create({
      url: chrome.runtime.getURL(
        `explorer/index.html#/tree/${pubkey}/${treeId}/${nodePath.join('/')}`
      )
    })

  Explorer renders:
    - Tree sidebar (full tree structure, current node highlighted)
    - Node content (snips under this node)
    - Cross-links panel (outgoing/incoming connections)
    - Breadcrumb: 🌿 alice > cinema > directors > kubrick
    - Address bar shows: graft://tree/7f3a.../cinema/directors/kubrick
```

### 5.2 Resolution Timing Targets

```
| Scenario                          | Target    | Notes                        |
|-----------------------------------|-----------|------------------------------|
| Cached + fresh                    | < 50ms    | Pure local read              |
| Cached + stale (show cached)      | < 50ms    | Update in background         |
| Not cached, peer online           | < 3s      | DHT lookup + torrent start   |
| Not cached, peer offline but seeded| < 5s     | DHT lookup + find seeders    |
| Not cached, no seeders available  | Timeout   | Show "unavailable" after 15s |
```

### 5.3 Resolution State Machine

```
IDLE → PARSING → LOCAL_CHECK →
  ├── HIT_FRESH → RENDERING → DONE
  ├── HIT_STALE → RENDERING → BACKGROUND_UPDATE → DONE (or RERENDER if changed)
  └── MISS → RESOLVING_DHT →
        ├── DHT_SUCCESS → DOWNLOADING → CACHING → RENDERING → DONE
        ├── DHT_TIMEOUT → UNAVAILABLE
        └── DHT_ERROR → ERROR_STATE

Explorer UI maps each state to visual feedback:
  PARSING:          Omnibox shows "Resolving..."
  LOCAL_CHECK:      Instant (no visual)
  RESOLVING_DHT:    Explorer shows pulsing graft icon + "Finding tree on the network..."
  DOWNLOADING:      Progress bar with peer count: "Downloading from 3 peers..."
  RENDERING:        Content appears
  UNAVAILABLE:      "This tree isn't available right now. 0 peers online."
                    + Suggest: "Subscribe to get notified when it comes online"
  ERROR_STATE:      "Couldn't resolve this address. Check the URL."
```

### 5.4 Resource Type Resolution Specifics

```
graft://user/<pubkey>
  → Resolve forest.json via BEP 46 (salt = empty or "forest")
  → Render user profile: display name, bio, list of public trees
  → Show seed reputation if receipt log available

graft://forest/<pubkey>
  → Same as user, but skip profile, show tree listing directly

graft://tree/<pubkey>/<treeId>
  → Resolve specific tree via BEP 46 (salt = treeId)
  → Render tree root in explorer

graft://tree/<pubkey>/<treeId>/<path>
  → Resolve tree, then walk path to specific node
  → Render that node focused in explorer

graft://snip/<content-hash>
  → Search local DB for snip by content hash
  → If not local, this is hard — content-hash alone doesn't tell us
    which tree/peer to ask. Options:
    a) Search local cross-link index for references to this hash
    b) Use DHT topic channels to ask network
    c) Fail with "snip not found — need tree context"
  → NOTE: snip URLs are primarily for internal/API use, not sharing

graft://explore
  → Open explorer discovery view
  → Show: followed trees updates, topic explorer, trending, local graph

graft://explore/<topic>
  → Open explorer filtered to topic
  → DHT topic channel scan (SPEC-003 §7.3)

graft://search?q=<query>
  → Open explorer search view
  → Search local indexed content + optional network search
```

---

## 6. Web Gateway Fallback

For users who don't have the extension installed. A thin web layer that provides preview + install prompt.

### 6.1 Gateway Domain

```
https://graft.pub

URL mapping:
  graft://tree/7f3a.../cinema     →  https://graft.pub/tree/7f3a.../cinema
  graft://user/7f3a...            →  https://graft.pub/user/7f3a...
  graft://explore                 →  https://graft.pub/explore
  graft://search?q=hello          →  https://graft.pub/search?q=hello

Same path structure, just https:// instead of graft://
```

### 6.2 Gateway Behavior

```
REQUEST: https://graft.pub/tree/7f3a.../cinema

STEP 1: Check for extension
  Page loads JS that tries to ping the extension:
    chrome.runtime.sendMessage(EXTENSION_ID, { type: 'PING' })

  If extension responds:
    → Redirect to graft://tree/7f3a.../cinema (extension handles it)

  If no extension:
    → Continue to step 2

STEP 2: Server-side resolution (optional)
  Gateway server runs a lightweight DHT node.
  Resolves tree, fetches content, renders read-only HTML preview.

  Preview shows:
    - Tree structure (navigable)
    - Snip content (read-only)
    - Cross-links (clickable, lead to other graft.pub previews)
    - Banner: "Install Graft to explore, graft, and build your own trees"
    - One-click install button for Chrome/Firefox

  NOTE: The gateway is optional infrastructure. Graft works without it.
  It exists solely for onboarding and link sharing with non-users.

STEP 3: web+graft fallback (if no gateway server)
  For zero-infrastructure deployment, use web+graft:// scheme:

  Extension registers: navigator.registerProtocolHandler(
    'web+graft',
    chrome.runtime.getURL('explorer/index.html?url=%s'),
    'Graft'
  )

  Shared links become: web+graft://tree/7f3a.../cinema
  Browser asks user which handler to use → opens in extension.

  Downside: ugly scheme name, browser permission prompt.
  Upside: zero infrastructure, standards-compliant.
```

### 6.3 Smart Link Format for Sharing

When a user copies a link to share, generate a dual-format URL:

```
Primary (for Graft users):     graft://tree/7f3a.../cinema
Fallback (for everyone):       https://graft.pub/tree/7f3a.../cinema

Share format (auto-copied):
  https://graft.pub/tree/7f3a.../cinema

  The web page at this URL:
  1. Checks for extension → redirects to graft:// if present
  2. Shows preview + install prompt if not

This is the same strategy as magnet links + instant.io,
or ipfs:// + ipfs.io gateway, or nostr: + njump.me
```

### 6.4 QR Code Support

```typescript
// Generate QR for any graft URL
function generateShareQR(graftUrl: string): QRData {
  // QR always points to web gateway (phones can't handle custom schemes
  // without native app)
  const webUrl = graftUrl.replace('graft://', 'https://graft.pub/')

  return {
    url: webUrl,
    // Also encode graft:// in QR metadata for native app deep linking
    // via Android App Links / iOS Universal Links
    alternateUrl: graftUrl
  }
}
```

---

## 7. Explorer Deep Linking

How the explorer UI maps `graft://` URLs to views internally.

### 7.1 Explorer Router

The explorer is a single-page app served from `chrome-extension://<id>/explorer/index.html`. Internal routing uses hash-based navigation:

```
explorer/index.html#/tree/<pubkey>/<treeId>
explorer/index.html#/tree/<pubkey>/<treeId>/<path>
explorer/index.html#/user/<pubkey>
explorer/index.html#/forest/<pubkey>
explorer/index.html#/explore
explorer/index.html#/explore/<topic>
explorer/index.html#/search?q=<query>
explorer/index.html#/snip/<hash>
explorer/index.html#/crosslink/<id>
```

### 7.2 Navigation Within Explorer

```typescript
// explorer/router.ts

// When user clicks a cross-link or tree reference inside the explorer:
function navigateGraft(graftUrl: string) {
  const parsed = parseGraftUrl(graftUrl)
  if (!parsed) return

  // Update hash (triggers router)
  window.location.hash = graftUrlToHash(parsed)

  // Update displayed address
  updateAddressBar(graftUrl)

  // Push to history for back/forward
  history.pushState({ graftUrl }, '', window.location.href)
}

// Browser back/forward support
window.addEventListener('popstate', (e) => {
  if (e.state?.graftUrl) {
    const parsed = parseGraftUrl(e.state.graftUrl)
    renderView(parsed)
    updateAddressBar(e.state.graftUrl)
  }
})
```

### 7.3 Explorer Address Bar

The explorer has its own address bar (within the extension page) that displays and accepts `graft://` URLs:

```
┌─────────────────────────────────────────────────────────┐
│ 🌿 graft://tree/7f3a.../cinema/directors/kubrick   📋  │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  Navigation happens here...                             │
│                                                         │
└─────────────────────────────────────────────────────────┘

Features:
  - Editable: user can type/paste a graft:// URL to navigate directly
  - Copy button: copies the graft:// URL (or gateway URL, user preference)
  - Autocomplete: suggests from local cache and followed users
  - Short/full toggle: click pubkey to expand/collapse
  - Verified indicator: ✓ if tree signature valid and fresh
```

---

## 8. Mobile Deep Linking

### 8.1 iOS Universal Links

```json
// apple-app-site-association (hosted at graft.pub/.well-known/)
{
  "applinks": {
    "apps": [],
    "details": [{
      "appID": "TEAM_ID.pub.graft.app",
      "paths": ["/tree/*", "/user/*", "/forest/*", "/explore/*", "/search*"]
    }]
  }
}
```

### 8.2 Android App Links

```xml
<!-- AndroidManifest.xml -->
<intent-filter android:autoVerify="true">
  <action android:name="android.intent.action.VIEW" />
  <category android:name="android.intent.category.DEFAULT" />
  <category android:name="android.intent.category.BROWSABLE" />

  <data android:scheme="graft" />
  <data android:scheme="https" android:host="graft.pub" />
</intent-filter>
```

### 8.3 Mobile Resolution Flow

```
LINK CLICKED ON MOBILE:

If native app installed:
  graft:// → OS opens app directly
  https://graft.pub/... → OS opens app via App Links / Universal Links

If native app NOT installed:
  graft:// → OS shows "no app to handle" (or app store prompt)
  https://graft.pub/... → Opens in browser → web gateway preview + app store link
```

---

## 9. Clipboard & Share Sheet Integration

### 9.1 Copy Link

When user copies any graft content link:

```typescript
async function copyGraftLink(graftUrl: string, format: 'graft' | 'web' | 'smart') {
  switch (format) {
    case 'graft':
      // Raw graft:// URL
      await navigator.clipboard.writeText(graftUrl)
      break

    case 'web':
      // Web gateway URL
      const webUrl = graftUrl.replace('graft://', 'https://graft.pub/')
      await navigator.clipboard.writeText(webUrl)
      break

    case 'smart':
      // Rich clipboard: plain text = web URL, HTML = clickable graft link
      const web = graftUrl.replace('graft://', 'https://graft.pub/')
      const html = `<a href="${web}" data-graft="${graftUrl}">${graftUrl}</a>`

      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([web], { type: 'text/plain' }),
          'text/html': new Blob([html], { type: 'text/html' })
        })
      ])
      break
  }
}
```

Default: `smart` format. Pastes as web URL in plain text contexts, as rich link in HTML contexts.

### 9.2 Mobile Share Sheet

When sharing from the Graft mobile app:

```typescript
// React Native share
Share.share({
  title: 'Kubrick — Cinema Tree by alice',
  message: 'Check out this knowledge tree: https://graft.pub/tree/7f3a.../cinema/directors/kubrick',
  url: 'https://graft.pub/tree/7f3a.../cinema/directors/kubrick'  // iOS
})
```

---

## 10. Security Considerations

### 10.1 URL Validation

```
EVERY graft:// URL is validated before resolution:
  - Pubkey must be valid hex, 16 or 64 chars
  - Tree ID must match [a-z0-9-]+
  - Node path segments must be URL-safe
  - Content hashes must be prefixed with algorithm
  - No path traversal (../)
  - No embedded scripts or HTML in params
  - Total URL length < 2048 chars
```

### 10.2 Phishing Resistance

```
RISK: Attacker creates graft://user/<similar-looking-pubkey> to impersonate.

MITIGATIONS:
  - Explorer shows full pubkey (expandable), not just short address
  - Following a user stores their full pubkey; subsequent visits show "Followed ✓"
  - Visual fingerprint (identicon/avatar derived from pubkey) makes impersonation obvious
  - Cross-link references are cryptographically signed — can't forge a cross-link
    FROM another user
  - Pet names: users can assign local nicknames to known pubkeys
```

### 10.3 Malicious Content

```
RISK: graft:// link leads to tree containing harmful content.

MITIGATIONS:
  - Content is user-generated, same as any website
  - Extension can implement block/report locally
  - Community-maintained blocklists (themselves published as Graft trees!)
  - Content is rendered in sandboxed extension page, not main browser context
  - No script execution from snip content (HTML snips are sanitized)
```

### 10.4 Gateway Trust Model

```
The web gateway (graft.pub) is a CONVENIENCE, not a trust anchor.

  - Gateway could lie about content (MITM). But so could any website.
  - Gateway resolves via its own DHT node — same content the extension would get.
  - Users with the extension never touch the gateway — they go direct to DHT.
  - Gateway is replaceable: anyone can run one. Multiple gateways can coexist.
  - Gateway is optional: Graft works without it. It's for onboarding only.
```

---

## 11. Implementation Priority

```
PHASE 0 (MVP — extension only):
  ✅ URL parser (shared/graft-url.ts)
  ✅ Omnibox integration (chrome.omnibox)
  ✅ Content script link interceptor
  ✅ Explorer hash-based routing
  ✅ Resolution pipeline (cache → DHT → download → render)
  ✅ Copy link (smart format)

PHASE 1 (shareability):
  ☐ Web gateway (graft.pub) — static site + DHT node
  ☐ Smart link sharing (web URL with extension detection)
  ☐ QR code generation

PHASE 2 (native integration):
  ☐ Native companion app (OS protocol handler)
  ☐ Platform installers (brew/winget/apt)
  ☐ Mobile deep linking (Universal Links / App Links)
  ☐ Share sheet integration

PHASE 3 (discoverability):
  ☐ Explorer address bar with autocomplete
  ☐ Explore/search URL resolution via DHT topic channels
  ☐ Short address resolution with disambiguation UI
```

---

## 12. Spec Cross-References

```
SPEC-001 §2      Identity / pubkey format → URL pubkey encoding
SPEC-001 §6      Content addressing → snip hash URLs
SPEC-003 §4      BEP 46 resolve flow → URL-to-DHT resolution
SPEC-003 §7      Discovery layers → explore/search URL resolution
SPEC-004 §3      Manifest / permissions → omnibox, webNavigation
SPEC-004 §4      Service worker → URL interception handler
SPEC-004 §6      Content scripts → link interceptor injection
SPEC-004 §8      Side panel → explorer integration
SPEC-005 §8      Mobile deep linking → iOS/Android handlers
SPEC-006 §5      Browse & organize flows → explorer navigation
SPEC-006 §6      Follow a user → user URL resolution
```

---

*End of SPEC-008. This spec makes Graft addressable — every piece of knowledge in the graph has a URL, and that URL works everywhere.*
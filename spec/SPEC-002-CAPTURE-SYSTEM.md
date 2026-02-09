# SPEC-002: Capture System

> How content gets from the web into your knowledge graph.
> Covers: triggers, capture engines, content extraction, LLM categorization, and save flow.
> References: SPEC-001 (Data Model) for types.

**Status:** DRAFT
**Version:** 0.1
**Last Updated:** 2026-02-04

---

## 1. Design Principles

1. **Faster than bookmarking.** The fastest snip path (highlight → hotkey → Enter) must complete in < 2 seconds wall clock time. Anything slower and people will just bookmark instead.
2. **Zero-thought default.** LLM pre-fills tree placement, tags, and title. The user's default action is "confirm," not "figure out where this goes."
3. **Everything is snipable.** If you can see it in a browser, you can snip it. Text, images, video, audio, social posts, PDFs, code, arbitrary screen regions.
4. **Content is preserved, not just linked.** Every snip downloads and stores the actual content. Links rot. Your snips don't.
5. **Extensible.** New capture engines (for new sites/content types) plug in without changing core architecture.

---

## 2. Capture Triggers

### 2.1 Extension Triggers (Desktop)

| Trigger                    | Action                                  | Context              |
|----------------------------|-----------------------------------------|----------------------|
| `Cmd+Shift+S` (Mac)       | Snip current selection or enter snip mode | Any page            |
| `Ctrl+Shift+S` (Win/Linux)| Same                                     | Any page            |
| Right-click → "Snip to Tree" | Snip clicked element or selection     | Any page            |
| Toolbar button (click)     | Enter snip mode                         | Any page            |
| Toolbar button (long press)| Quick snip full page                    | Any page            |
| Floating action button     | Snip current selection                  | Appears on text select |
| Drag to side panel         | Snip dragged element to specific tree   | Side panel open     |

### 2.2 Mobile Triggers

| Trigger                    | Action                                  | Platform            |
|----------------------------|-----------------------------------------|----------------------|
| Share sheet → "Knowledge Tree" | Snip shared content                 | iOS & Android       |
| In-app browser → select text → "Snip" | Snip selection               | iOS & Android       |
| In-app browser → long-press image → "Snip" | Snip image             | iOS & Android       |
| Quick tile / widget        | Open camera for visual snip (OCR)       | Android             |
| Shortcut action            | Open share sheet pre-targeted            | iOS                 |
| Files app "Open with"      | Snip file (PDF, image, etc.)            | iOS & Android       |

### 2.3 Desktop App Triggers (Future)

| Trigger                    | Action                                  |
|----------------------------|-----------------------------------------|
| Global hotkey (configurable) | Screen region capture                  |
| Drag file to menubar icon  | Snip file                               |
| Clipboard watcher          | Auto-detect snipable content in clipboard|

---

## 3. Snip Mode

When no text is selected and the user activates the snipper (hotkey, toolbar button, or right-click), the extension enters **Snip Mode**.

### 3.1 Visual Behavior

```
1. Page dims slightly (overlay with 0.1 opacity black)
2. Cursor changes to crosshair
3. As mouse moves, the element under cursor gets highlighted:
   - Blue outline (2px solid #3B82F6)
   - Semi-transparent blue fill (rgba(59, 130, 246, 0.08))
   - Element "name" shown in small tooltip: "article", "img", "video", etc.
4. Highlighting is smart:
   - Prefers semantic elements: <article>, <blockquote>, <figure>, <pre>
   - Falls back to visual blocks: divs with substantial content
   - Never highlights tiny elements (< 20px either dimension)
   - Groups related elements: image + caption together
5. ESC or clicking outside any element exits snip mode
```

### 3.2 Snip Mode Actions

| User Action              | Result                                        |
|--------------------------|-----------------------------------------------|
| Click on element         | Capture that element (text, image, video, etc.)|
| Click + drag (rectangle) | Region capture (screenshot + OCR)              |
| Click on `<a>` link      | Capture linked page (fetch + extract)          |
| Click on `<video>`       | Capture video metadata + thumbnail             |
| Click on `<audio>`       | Capture audio metadata                         |
| Click on `<img>`         | Capture full-resolution image                  |
| Click on `<pre>/<code>`  | Capture code block with language detection     |
| Tab key                  | Cycle through snipable elements                |
| ESC                      | Exit snip mode                                 |

### 3.3 Smart Element Detection

The content script identifies snipable elements using this priority:

```typescript
interface SnipTarget {
  element: HTMLElement
  type: ContentType
  priority: number          // Higher = more likely what user wants
  bounds: DOMRect
}

function findSnipTargets(): SnipTarget[] {
  const targets: SnipTarget[] = []
  
  // Priority 1: Semantic content elements
  for (const el of document.querySelectorAll('article, [role="article"]')) {
    targets.push({ element: el, type: 'text', priority: 100, bounds: el.getBoundingClientRect() })
  }
  
  // Priority 2: Media elements
  for (const el of document.querySelectorAll('video, audio')) {
    targets.push({ element: el, type: el.tagName === 'VIDEO' ? 'video' : 'audio', priority: 90, bounds: ... })
  }
  
  // Priority 3: Images (not tiny icons)
  for (const el of document.querySelectorAll('img')) {
    if (el.naturalWidth > 100 && el.naturalHeight > 100) {
      targets.push({ element: el, type: 'image', priority: 80, bounds: ... })
    }
  }
  
  // Priority 4: Code blocks
  for (const el of document.querySelectorAll('pre, code')) {
    if (el.textContent.length > 50) {
      targets.push({ element: el, type: 'code', priority: 70, bounds: ... })
    }
  }
  
  // Priority 5: Social embeds (iframes, tweet embeds, etc.)
  for (const el of document.querySelectorAll('[data-tweet-id], .reddit-embed, .instagram-media')) {
    targets.push({ element: el, type: 'social', priority: 85, bounds: ... })
  }
  
  // Priority 6: Generic content blocks
  for (const el of document.querySelectorAll('section, blockquote, figure, .post, .entry')) {
    targets.push({ element: el, type: 'text', priority: 50, bounds: ... })
  }
  
  return targets.sort((a, b) => b.priority - a.priority)
}
```

On hover, the system picks the most specific (smallest) high-priority target that contains the cursor position.

---

## 4. Capture Engines

Each content type has a dedicated capture engine. Engines are modular — new ones can be added for specific sites.

### 4.1 Engine Interface

```typescript
interface CaptureEngine {
  name: string
  version: number
  
  // Which URLs/elements this engine handles
  matchesUrl?: (url: string) => boolean
  matchesElement?: (el: HTMLElement) => boolean
  
  // Priority: higher number = tried first. Site-specific > generic.
  priority: number
  
  // Execute the capture. Returns files + metadata.
  capture(input: CaptureInput): Promise<CaptureOutput>
}

interface CaptureInput {
  // One of these will be present depending on trigger
  selection?: Selection              // Text selection
  element?: HTMLElement              // Clicked/hovered element
  region?: { x: number, y: number, w: number, h: number }  // Screen region
  url?: string                       // URL to fetch (for share sheet)
  file?: File                        // Dragged/shared file
  
  // Always available
  pageContext: {
    url: string
    title: string
    domain: string
    viewport: { width: number, height: number }
  }
}

interface CaptureOutput {
  contentType: ContentType           // From SPEC-001 §5.4
  title: string                      // Suggested snip title
  files: CaptureFile[]               // Content files to store
  
  // For "view in context"
  anchor?: {
    selector: string
    textBefore: string
    textAfter: string
    scrollY?: number
  }
  
  // Raw data for LLM analysis
  textContent?: string               // Plain text extraction
  metadata?: Record<string, unknown> // Additional structured data
}

interface CaptureFile {
  filename: string
  mimeType: string
  data: Blob | ArrayBuffer | string
  role: FileRole                     // From SPEC-001 §5.5
}
```

### 4.2 Engine Registry

```typescript
// Engines registered in priority order
const engineRegistry: CaptureEngine[] = [
  // Site-specific engines (highest priority)
  new YouTubeEngine(),        // priority: 200
  new TwitterEngine(),        // priority: 200
  new RedditEngine(),         // priority: 200
  new GitHubEngine(),         // priority: 200
  new ArxivEngine(),          // priority: 200
  new WikipediaEngine(),      // priority: 200
  
  // Content-type engines (medium priority)
  new ImageEngine(),          // priority: 100
  new VideoEngine(),          // priority: 100
  new AudioEngine(),          // priority: 100
  new CodeBlockEngine(),      // priority: 100
  new PdfEngine(),            // priority: 100
  
  // Generic engines (fallback)
  new SelectionEngine(),      // priority: 50  — handles text selection
  new ReadabilityEngine(),    // priority: 40  — full-page article extraction
  new RegionCaptureEngine(),  // priority: 30  — screenshot + OCR
  new GenericElementEngine(), // priority: 10  — fallback for anything
]

// Resolution: for a given input, find the best engine
function resolveEngine(input: CaptureInput): CaptureEngine {
  return engineRegistry.find(engine => {
    if (input.pageContext.url && engine.matchesUrl?.(input.pageContext.url)) return true
    if (input.element && engine.matchesElement?.(input.element)) return true
    return false
  }) || fallbackEngine
}
```

### 4.3 Core Capture Engines

#### 4.3.1 SelectionEngine (text selection)

Triggered when user has text selected.

```
Input:   window.getSelection()
Outputs:
  - content.html    (selected HTML with inline styles preserved)
  - clean.txt       (plain text extraction)
  - screenshot.webp (visible viewport screenshot, cropped to selection area)
  - meta.json       (source URL, page title, author, selection position)

Processing:
  1. Clone selection range contents
  2. Resolve relative URLs in captured HTML (images, links)
  3. Inline critical styles (so HTML renders correctly standalone)
  4. Extract clean text via innerText
  5. Request viewport screenshot from service worker
  6. Crop screenshot to selection bounding rect
  7. Extract page metadata (og:tags, article:author, etc.)
```

#### 4.3.2 ImageEngine

Triggered when user clicks an image in snip mode.

```
Input:   <img> element
Outputs:
  - image.{webp|jpg|png}  (full resolution, fetched from src/srcset)
  - thumb.webp             (resized to max 400px wide)
  - meta.json              (alt text, natural dimensions, source URL, caption)

Processing:
  1. Determine best source URL (srcset largest, or data-src, or src)
  2. Fetch full resolution image
  3. Generate thumbnail (canvas resize)
  4. Look for caption: <figcaption>, title attr, aria-label, nearby text
  5. Record alt text and dimensions
```

#### 4.3.3 YouTubeEngine

Site-specific engine for youtube.com.

```
Input:   Page URL matching youtube.com/watch, or <video> element on YouTube
Outputs:
  - thumb.webp             (video thumbnail, high quality)
  - transcript.txt         (if auto-captions or manual captions available)
  - subtitles.vtt          (VTT subtitle file if available)
  - meta.json              (title, channel, duration, view count, publish date, description)
  - video.mp4              (OPTIONAL, only if user opts in — downloaded in background)

Processing:
  1. Extract video ID from URL
  2. Scrape page for structured data (ld+json) or use ytInitialPlayerResponse
  3. Fetch thumbnail: https://img.youtube.com/vi/{id}/maxresdefault.jpg
  4. Extract captions track URL from player config
  5. Fetch and convert captions to VTT + plain text
  6. If full download opted in: queue to background download service
     (uses yt-dlp WASM or companion desktop app)
```

#### 4.3.4 TwitterEngine

Site-specific engine for twitter.com / x.com.

```
Input:   Element within a tweet, or URL containing /status/
Outputs:
  - post.json              (structured tweet data: author, text, metrics, thread)
  - screenshot.webp        (visual capture of the tweet as rendered)
  - media/                 (images and video thumbnails from the tweet)
  - meta.json              (URL, timestamp, engagement metrics)

Processing:
  1. Find nearest ancestor article[data-testid="tweet"]
  2. Extract text from [data-testid="tweetText"]
  3. Extract author from user name element
  4. Extract timestamp, likes, retweets from tweet metadata
  5. Download embedded images (from img[src*="pbs.twimg.com"])
  6. Screenshot the tweet element
  7. If it's a reply, extract parent tweet for context
```

#### 4.3.5 CodeBlockEngine

For `<pre>` and `<code>` elements.

```
Input:   <pre> or <code> element
Outputs:
  - code.{ext}             (code text, extension based on detected language)
  - meta.json              (language, source URL, context)
  - screenshot.webp        (syntax-highlighted visual capture)

Processing:
  1. Extract text content
  2. Detect language from:
     a. class="language-*" or class="lang-*" on element
     b. Parent element attributes
     c. LLM detection (fallback)
  3. Map language to file extension
  4. Extract surrounding context (what is this code about)
  5. Screenshot the code block with syntax highlighting visible
```

#### 4.3.6 PdfEngine

For PDFs viewed in the browser.

```
Input:   Current page is a PDF (detected by content-type or URL ending in .pdf)
Outputs:
  - document.pdf           (full PDF file)
  - clean.txt              (extracted text, best effort)
  - thumb.webp             (screenshot of first page)
  - meta.json              (title, author, page count, file size)

Processing:
  1. Fetch the PDF blob from current URL
  2. If text selection exists in PDF viewer, capture that specifically
  3. Use pdf.js to extract text from all pages
  4. Render first page to canvas for thumbnail
  5. Extract PDF metadata (title, author, subject, keywords)
```

#### 4.3.7 RegionCaptureEngine

For arbitrary screen region capture.

```
Input:   User drags a rectangle in snip mode
Outputs:
  - capture.webp           (screenshot of selected region)
  - ocr.txt                (OCR text extraction)
  - meta.json              (source URL, region coordinates, page title)

Processing:
  1. Service worker calls chrome.tabs.captureVisibleTab()
  2. Crop to user-selected rectangle (accounting for devicePixelRatio)
  3. Run Tesseract.js OCR in offscreen document
  4. Return both image and text
```

#### 4.3.8 ReadabilityEngine

Full-page article extraction (like Instapaper/Pocket).

```
Input:   No specific selection — user wants to capture the whole article
Outputs:
  - content.html           (cleaned article HTML via Readability.js)
  - clean.txt              (plain text)
  - screenshot.webp        (full page or above-fold screenshot)
  - media/                 (article images, downloaded)
  - meta.json              (title, author, publish date, site name, word count)

Processing:
  1. Clone the document
  2. Run Mozilla Readability on the clone
  3. Download all images referenced in the cleaned article
  4. Rewrite image URLs to local paths
  5. Extract metadata from og: tags, JSON-LD, meta tags
```

### 4.4 Adding Custom Engines

Users or the community can add engines for new sites:

```typescript
// Example: Hacker News engine
const hackerNewsEngine: CaptureEngine = {
  name: 'hackernews',
  version: 1,
  priority: 200,
  
  matchesUrl: (url) => url.includes('news.ycombinator.com'),
  
  async capture(input) {
    const item = input.element?.closest('.athing')
    if (!item) return fallbackCapture(input)
    
    const title = item.querySelector('.titleline a')?.textContent
    const link = item.querySelector('.titleline a')?.href
    const score = item.nextElementSibling?.querySelector('.score')?.textContent
    const comments = item.nextElementSibling?.querySelector('a[href*="item"]')?.textContent
    
    return {
      contentType: 'social',
      title: title || 'HN Post',
      files: [
        { filename: 'post.json', mimeType: 'application/json', role: 'primary',
          data: JSON.stringify({ title, link, score, comments, hnUrl: input.pageContext.url }) },
        { filename: 'screenshot.webp', mimeType: 'image/webp', role: 'screenshot',
          data: await screenshotElement(item) }
      ],
      textContent: `${title}\n${link}\n${score}, ${comments}`,
    }
  }
}

// Register it
engineRegistry.push(hackerNewsEngine)
```

---

## 5. LLM Categorization Pipeline

The LLM runs on every snip to pre-fill categorization. This is what makes the UX feel magical — the user highlights text, and the system already knows where it goes.

### 5.1 Pipeline Flow

```
Snip captured
    │
    ▼
[1] Build context payload
    - Snip text content (first 2000 chars)
    - Source URL and domain
    - Page title
    - Content type
    │
    ▼
[2] Fetch user's tree structure
    - All tree names + top 2 levels of branches
    - Recent snips (last 10) with their placements
    - Existing tags (unique list)
    │
    ▼
[3] Call LLM
    - System prompt: categorization instructions
    - User context: tree structure
    - Snip content: what was captured
    - Expected output: structured JSON
    │
    ▼
[4] Parse response
    - Suggested tree + path
    - Generated title
    - Entities, tags, summary
    - Potential cross-links
    │
    ▼
[5] Pre-fill the save dialog
    │
    ▼
[6] User confirms or overrides
```

### 5.2 LLM Prompt Structure

```
System: You are a knowledge organization assistant. Given a user's existing 
knowledge tree structure and a new snippet of content, suggest where it 
should be placed.

Respond ONLY with JSON matching this schema:
{
  "tree": "<existing tree name, or NEW:<suggested name>>",
  "path": ["<branch>", "<sub-branch>"],  // can suggest new branches
  "title": "<concise title for this snip>",
  "summary": "<one sentence summary>",
  "entities": [{"name": "...", "type": "person|org|place|concept|work|event"}],
  "tags": ["tag1", "tag2"],
  "crossLinks": [
    {
      "targetTree": "<tree name>",
      "targetBranch": "<branch name>",
      "reason": "<why these are related>"
    }
  ]
}

User's trees:
{trees_summary}

Recent snips:
{recent_snips}

New content to categorize:
Source: {url}
Type: {content_type}
Content: {text_content}
```

### 5.3 LLM Execution Modes

```
MODE 1: Local model (default)
  - Ollama with 7-8B model (Llama 3.1, Mistral, Phi-3)
  - Extension communicates with local Ollama API (localhost:11434)
  - Latency: 1-5 seconds
  - Privacy: perfect, nothing leaves device
  - Quality: good for categorization, decent for cross-links

MODE 2: Browser-local model (WebLLM)
  - Small model running in WebGPU (if available)
  - ~2-4B parameter model
  - Latency: 2-10 seconds
  - Privacy: perfect
  - Quality: adequate for basic categorization

MODE 3: API model (opt-in)
  - User provides their own API key (Claude, OpenAI, etc.)
  - Latency: 0.5-2 seconds
  - Privacy: content sent to API provider
  - Quality: best, especially for cross-link discovery

MODE 4: No LLM (manual mode)
  - User manually selects tree + branch
  - No auto-categorization
  - For users who don't want/have LLM access
  - System still auto-extracts: title from page, domain, basic metadata

Configured in extension settings. Can be changed anytime.
```

### 5.4 Incremental Learning

The LLM improves over time by learning from user corrections:

```
1. LLM suggests: Cinema > Nolan > Interviews
2. User changes to: Cinema > Nolan > Techniques
3. System records the correction:
   {
     content_type: 'text',
     domain: 'vanityfair.com',
     suggested: { tree: 'Cinema', path: ['Nolan', 'Interviews'] },
     actual:    { tree: 'Cinema', path: ['Nolan', 'Techniques'] },
     keywords: ['practical effects', 'ship', 'built']
   }
4. Next time similar content appears, corrections are included in the LLM prompt
   as few-shot examples: "Previously, content about practical effects was placed
   under Techniques, not Interviews."
```

Corrections stored locally in IndexedDB. The 20 most recent corrections are included as context in each LLM call.

---

## 6. Save Flow

### 6.1 The Save Dialog

After capture and LLM categorization, the user sees the save dialog.

**Micro-popup variant** (for quick snips, appears inline on the page):

```
┌──────────────────────────────────────────────┐
│ 📎 Snip                                 ✕   │
├──────────────────────────────────────────────┤
│                                              │
│ ┌──────────────────────────────────────────┐ │
│ │ "Nolan insisted on building a full-      │ │
│ │  scale ship for the Dunkirk scenes..."   │ │
│ │  ── vanityfair.com                       │ │
│ └──────────────────────────────────────────┘ │
│                                              │
│ 🤖 🎬 Cinema > Nolan > Techniques           │
│    [✓ Accept]  [✎ Edit]                      │
│                                              │
│ ┌──────────────────────────────────────────┐ │
│ │ Add a note... (optional)                 │ │
│ └──────────────────────────────────────────┘ │
│                                              │
│ Tags: practical-effects · filmmaking  [+]    │
│                                              │
│ 🔗 Possible link: Engineering > Prototyping  │
│    [Link it]  [Skip]                         │
│                                              │
│                           ⏎ Save   │ ▾ More │
└──────────────────────────────────────────────┘
```

**Full dialog** (accessible via "▾ More" or from side panel):

```
┌──────────────────────────────────────────────────────┐
│ 📎 Save Snip                                    ✕   │
├──────────────────────────────────────────────────────┤
│                                                      │
│ Title:                                               │
│ ┌──────────────────────────────────────────────────┐ │
│ │ Nolan's Dunkirk ship was real                    │ │
│ └──────────────────────────────────────────────────┘ │
│                                                      │
│ Preview:                                             │
│ ┌──────────────────────────────────────────────────┐ │
│ │ [rendered preview of captured content]            │ │
│ │ text / image / video thumbnail / etc.            │ │
│ └──────────────────────────────────────────────────┘ │
│                                                      │
│ Tree:     [🎬 Cinema                           ▾ ]  │
│ Branch:   [Directors > Nolan > Techniques      ▾ ]  │
│           [+ New branch]                             │
│                                                      │
│ Note:                                                │
│ ┌──────────────────────────────────────────────────┐ │
│ │ Example of his commitment to practical effects   │ │
│ └──────────────────────────────────────────────────┘ │
│                                                      │
│ Tags: [practical-effects ✕] [filmmaking ✕] [+ Add]  │
│                                                      │
│ Cross-links:                                         │
│ ├ 🔗 Engineering > Prototyping (0.87)     [✓] [✕]  │
│ └ 🔗 Reading > "On Building" (0.62)       [✓] [✕]  │
│                                                      │
│ Options:                                             │
│ ☑ Download full media (video/audio)                  │
│ ☐ Make this snip public immediately                  │
│                                                      │
│                            [Cancel]    [⏎ Save]      │
└──────────────────────────────────────────────────────┘
```

### 6.2 Keyboard Navigation

The save dialog is fully keyboard-navigable:

```
⏎  Enter          Save with current settings (anywhere in dialog)
⇥  Tab             Next field
⇧⇥ Shift+Tab       Previous field
↑↓ Arrow keys      Navigate tree/branch dropdowns
/                  Quick search within tree selector
Esc                Close without saving (with "unsaved" warning if content modified)
⌘⏎ Cmd+Enter      Save and close immediately (no animation)
```

### 6.3 Tree Selector UX

The tree/branch selector is a fuzzy-searchable dropdown:

```
1. Click the tree field → dropdown opens
2. Start typing → fuzzy filter:
   - Typing "cin" shows "🎬 Cinema"
   - Typing "nol" shows "Cinema > Directors > Christopher Nolan"
   - Typing "new" shows "[+ Create new tree]"
3. Arrow keys to navigate, Enter to select
4. If selecting a branch, a second dropdown shows children
5. Can type a full path with ">": "Cinema > Nolan > Techniques"
6. Non-existent branches are auto-created:
   "Cinema > Nolan > Philosophy" → creates "Philosophy" branch under Nolan
```

### 6.4 Auto-Save Option

Power users can enable "auto-save" in settings:

```
When enabled:
  - Highlight text → hotkey → snip saved immediately with LLM suggestion
  - No dialog appears
  - Small toast notification: "📎 Saved to Cinema > Nolan > Techniques"
  - Toast has [Undo] and [Edit] buttons (visible for 5 seconds)
  - Undo removes the snip entirely
  - Edit opens the full save dialog retroactively
```

### 6.5 Save Pipeline

What happens when the user clicks Save:

```
[1] Validate inputs
    - Title not empty
    - Tree selected (or new tree name provided)
    
[2] Write to local DB (IndexedDB via Dexie)
    - Create Node record
    - Store all content files as blobs
    - Update parent node's children array
    - Record in snip-log (for undo)
    - STATUS: snip available locally immediately
    
[3] Async: Process content (non-blocking)
    - Generate thumbnail if not already done
    - Run OCR if region capture
    - Download full media if opted in (background fetch)
    
[4] Async: Update torrent (debounced, non-blocking)
    - Wait for debounce period (default: 60 seconds)
    - Batch all pending changes
    - Re-package tree as torrent
    - Sign new infohash with ed25519 key
    - Publish to DHT
    - Begin seeding updated torrent
    
[5] Async: Cross-link notifications (future)
    - If cross-link created to another user's tree,
      optionally notify them via DHT message
```

---

## 7. Mobile Capture

### 7.1 iOS Share Extension

```
App structure:
  KnowledgeTree.app          (main app)
  KnowledgeTreeShare.appex   (share extension)
  
Shared container:
  App Group: group.com.knowledgetree.shared
  Contains: SQLite DB, content files, keypair reference

Share extension receives:
  - URL (most common): fetch page, run Readability
  - Text: store as note-type snip
  - Image: store directly
  - File (PDF, etc.): store directly
  - Multiple items: create one snip per item

The share extension has a SMALL memory budget (~120MB on iOS).
LLM cannot run here. Instead:
  1. Share extension saves raw content to shared container
  2. Marks it as "pending categorization"
  3. Dismisses quickly (< 1 second)
  4. Main app processes pending snips next time it launches
     (or via background app refresh)
  5. Notification: "📎 3 snips categorized and saved"
```

### 7.2 Android Intent Filter

```xml
<intent-filter>
  <action android:name="android.intent.action.SEND" />
  <category android:name="android.intent.category.DEFAULT" />
  <data android:mimeType="text/*" />
  <data android:mimeType="image/*" />
  <data android:mimeType="application/pdf" />
  <data android:mimeType="*/*" />
</intent-filter>
```

Android has more generous memory limits for share targets. Can run a small LLM directly in the share UI for instant categorization.

### 7.3 Mobile Full Capture UI

When the user opens the full app and browses to a page in the in-app browser:

```
┌──────────────────────────────────┐
│ ← 🔒 vanityfair.com        ⋯   │
├──────────────────────────────────┤
│                                  │
│    [Article content displayed    │
│     in the in-app browser]       │
│                                  │
│    User long-presses text:       │
│    ┌─────────────────────────┐   │
│    │ [standard iOS/Android    │   │
│    │  selection handles]      │   │
│    │                          │   │
│    │  Copy  |  📎 Snip  |  ⋯│   │
│    └─────────────────────────┘   │
│                                  │
├──────────────────────────────────┤
│ 🌳  📎  🔍  ⚙                  │
│ Tree  Snip Search Settings       │
└──────────────────────────────────┘
```

The in-app browser adds a "📎 Snip" action to the text selection menu (iOS: UIMenuController, Android: ActionMode).

---

## 8. Content Preservation

### 8.1 Principle

The captured content must be readable even if:
- The original site goes offline
- The site redesigns and URLs change
- The content is deleted by the author
- The site goes behind a paywall

### 8.2 What Gets Preserved

| Content Type | Preserved Data                              | Survives site death? |
|--------------|---------------------------------------------|----------------------|
| Text         | Full HTML + clean text + screenshot          | ✓ Fully readable     |
| Image        | Full resolution image                       | ✓ Fully viewable     |
| Video        | Metadata + thumbnail + transcript always    | Partial (no video)   |
|              | + Full video if opted in                    | ✓ Fully watchable    |
| Audio        | Metadata + transcript always                | Partial (no audio)   |
|              | + Full audio if opted in                    | ✓ Fully listenable   |
| PDF          | Full PDF file                               | ✓ Fully readable     |
| Code         | Code text + metadata                        | ✓ Fully readable     |
| Social       | Full post content + media + screenshot      | ✓ Fully readable     |
| Region       | Screenshot image + OCR text                 | ✓ Fully viewable     |

### 8.3 HTML Preservation

Captured HTML is self-contained:

```
1. All relative URLs resolved to absolute
2. Critical CSS inlined (computed styles for selected elements)
3. Images either:
   a. Downloaded and stored alongside (preferred)
   b. Converted to data: URIs (for small images)
   c. Left as absolute URLs (fallback, may break)
4. External fonts referenced by URL (may break, acceptable)
5. JavaScript stripped (security + size)
6. Wrapped in a minimal HTML document with charset and viewport meta
```

### 8.4 "View in Context" Feature

When viewing a snip, users can attempt to see it in its original context:

```
1. Open original URL in a new tab
2. Wait for page to load
3. Content script attempts to find the snip location using:
   a. CSS selector from anchor.selector
   b. Fuzzy text match using anchor.textBefore + anchor.textAfter
   c. Scroll position fallback using anchor.scrollY
4. If found: scroll to location, highlight the text
5. If not found: show message "Content may have moved or been removed.
   Here's your preserved copy." and display the snip content.
```

---

## 9. Background Processing

### 9.1 Large Media Downloads

Video and audio downloads happen in the background:

```
Queue structure (IndexedDB):
  {
    id: 'dl_abc123',
    snipId: 'n_xyz789',
    url: 'https://youtube.com/watch?v=...',
    type: 'video',
    status: 'queued' | 'downloading' | 'processing' | 'complete' | 'failed',
    progress: 0.0 - 1.0,
    attempts: 0,
    maxAttempts: 3,
    created: timestamp,
    fileSize?: number,        // Known after headers received
    downloadedBytes?: number
  }

Processing:
  - Offscreen document manages download queue
  - One download at a time (to be polite to networks)
  - Retries on failure with exponential backoff
  - User can cancel from side panel
  - Desktop app can handle downloads more reliably (no extension limitations)
```

### 9.2 OCR Processing

For region captures, OCR runs in the offscreen document:

```
- Tesseract.js loaded in offscreen document
- Processes one image at a time
- Result stored back in the snip's files (ocr.txt)
- Language detection is automatic (Tesseract supports 100+ languages)
```

### 9.3 LLM Processing Queue

If the LLM is slow (local model) or unavailable (offline):

```
1. Snip saved immediately with status: "uncategorized"
2. Placed in LLM processing queue
3. When LLM is available, process queue in order
4. User can always manually categorize without waiting for LLM
5. Toast notification when LLM catches up: "📎 3 snips categorized"
```

---

## 10. Error Handling

### 10.1 Capture Failures

| Failure                          | Handling                                        |
|----------------------------------|-------------------------------------------------|
| CORS blocks image download       | Fall back to screenshot of the image element     |
| Site blocks screenshot API       | Store text/HTML only, mark screenshot as failed  |
| PDF too large (>50MB)            | Store first 50 pages + warn user                 |
| Video download fails             | Keep metadata + thumbnail, retry later           |
| LLM timeout                      | Save as uncategorized, queue for later            |
| IndexedDB write fails            | Retry 3x, then alert user with option to copy text|
| Out of storage                   | Alert user, suggest clearing old/large snips     |

### 10.2 Graceful Degradation

The system should always capture SOMETHING, even if the ideal capture fails:

```
Best case:   Full content + LLM analysis + cross-links + perfect tree placement
Good case:   Full content + basic auto-categorization
Okay case:   Content + manual categorization (LLM unavailable)
Worst case:  Screenshot + OCR + manual categorization (all engines fail)
Absolute minimum: URL + page title + timestamp (if nothing else works)
```

---

*End of SPEC-002. Next: SPEC-003 (P2P Network Layer) — WebTorrent, BEP 46, DHT operations, torrent packaging, discovery.*

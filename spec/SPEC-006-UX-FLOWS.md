# SPEC-006: UX Flows & Wireframes

> Every user-facing interaction mapped end-to-end.
> Covers: first run, snipping, browsing, organizing, following, discovery, settings.
> References: SPEC-002 (Capture), SPEC-004 (Extension), SPEC-005 (Mobile).

**Status:** DRAFT
**Version:** 0.1
**Last Updated:** 2026-02-04

---

## 1. Design Principles

1. **The happy path has one step.** Every flow has a "just press Enter" path where the system's suggestion is correct.
2. **Progressive disclosure.** Simple by default, powerful on demand. The quick snip popup hides advanced options behind "▾ More."
3. **No dead ends.** Every screen has a clear next action. Empty states show helpful prompts, not blank space.
4. **Keyboard-first, mouse-friendly.** Power users never touch the mouse. Casual users never need the keyboard.
5. **Respect the host page.** Extension UI overlays are minimal, non-blocking, and dismissable. Never hijack scrolling, focus, or navigation.

---

## 2. Flow: First Run (Extension)

### 2.1 Install → First Snip

```
[User installs extension from Chrome Web Store]
        │
        ▼
STEP 1: WELCOME POPUP (auto-opens once)
┌──────────────────────────────────────┐
│ 🌲 Welcome to Knowledge Tree        │
├──────────────────────────────────────┤
│                                      │
│ Capture anything from the web,       │
│ organize it into trees, and share    │
│ on a decentralized network.          │
│                                      │
│ ┌──────────────────────────────────┐ │
│ │ 🔑 Create Your Identity          │ │
│ │                                  │ │
│ │ Your identity is a keypair.      │ │
│ │ No account. No server. No email. │ │
│ │                                  │ │
│ │ ○ Generate new (recommended)     │ │
│ │ ○ Import from recovery phrase    │ │
│ │ ○ Import from QR / file          │ │
│ └──────────────────────────────────┘ │
│                                      │
│                          [Continue →] │
└──────────────────────────────────────┘
        │
        ▼ (if "Generate new")
STEP 2: BACKUP RECOVERY PHRASE
┌──────────────────────────────────────┐
│ 🔐 Your Recovery Phrase              │
├──────────────────────────────────────┤
│                                      │
│ Write these 12 words down.           │
│ This is the ONLY way to recover      │
│ your identity if you lose access.    │
│                                      │
│ ┌──────────────────────────────────┐ │
│ │  1. abandon    2. ability        │ │
│ │  3. able       4. about          │ │
│ │  5. above      6. absent         │ │
│ │  7. absorb     8. abstract       │ │
│ │  9. absurd    10. abuse          │ │
│ │ 11. access    12. accident       │ │
│ └──────────────────────────────────┘ │
│                                      │
│ [📋 Copy]  [⬇ Download as file]     │
│                                      │
│ ☐ I have saved my recovery phrase    │
│                                      │
│                          [Continue →] │
└──────────────────────────────────────┘
        │
        ▼
STEP 3: VERIFY (3 random words)
┌──────────────────────────────────────┐
│ ✓ Verify Your Phrase                 │
├──────────────────────────────────────┤
│                                      │
│ Enter word #3: [able_______]  ✓      │
│ Enter word #7: [absorb_____]  ✓      │
│ Enter word #11: [__________]         │
│                                      │
│                          [Verify →]   │
└──────────────────────────────────────┘
        │
        ▼
STEP 4: CREATE FIRST TREE
┌──────────────────────────────────────┐
│ 🌳 Create Your First Tree            │
├──────────────────────────────────────┤
│                                      │
│ Trees organize your knowledge.       │
│ Start with one — you can add more    │
│ anytime.                             │
│                                      │
│ Name: [My Research___________]       │
│                                      │
│ Icon: 📚 (click to change)           │
│  🎬🔧📚🧠🎮🎵💼🌍🔬📝            │
│                                      │
│ Visibility:                          │
│ ● Private (only you)                 │
│ ○ Public (anyone can browse)         │
│                                      │
│                     [Create Tree →]   │
└──────────────────────────────────────┘
        │
        ▼
STEP 5: TUTORIAL PROMPT
┌──────────────────────────────────────┐
│ ✨ You're ready!                     │
├──────────────────────────────────────┤
│                                      │
│ Try your first snip:                 │
│                                      │
│ 1. Select any text on a page         │
│ 2. Press Cmd+Shift+S                 │
│    (or click the 📎 button)          │
│ 3. Press Enter to save               │
│                                      │
│ Your side panel is here → [icon]     │
│                                      │
│ [Try it now]  [Open side panel]      │
│               [Skip]                 │
└──────────────────────────────────────┘
```

### 2.2 Timing

```
Total first-run time target: < 90 seconds
  Step 1 (welcome):      5-10s  (read + click)
  Step 2 (backup):       30-60s (write down words)
  Step 3 (verify):       10-15s
  Step 4 (first tree):   10-15s
  Step 5 (tutorial):     5s (read + dismiss)
```

---

## 3. Flow: Snip Text (The Core Loop)

### 3.1 Fastest Path (Power User)

```
TIME: < 1.5 seconds total

[User selects text on any page]
        │
        ▼ instantly
[Cmd+Shift+S]
        │
        ▼ ~200ms
[LLM suggestion appears in micro-popup]
        │
        ▼ instantly
[Enter]
        │
        ▼
[Toast: "📎 Saved to Cinema > Nolan > Techniques"]
[Toast visible for 3s with Undo button]

No mouse interaction. No dialog navigation. Select → hotkey → Enter.
```

### 3.2 Normal Path (Most Users)

```
[User selects text on any page]
        │
        ▼ instantly
[Floating 📎 button appears near selection]
        │
        ▼ click
[Micro-popup appears below/beside selection]

┌──────────────────────────────────┐
│ 📎 Snip                    ✕    │
├──────────────────────────────────┤
│ "Nolan insisted on building     │
│  a full-scale ship..."          │
│  ── vanityfair.com              │
│                                  │
│ 🤖 Suggested:                   │
│ 🎬 Cinema > Nolan > Techniques  │
│    [Accept]  [Change ▾]         │
│                                  │
│ Note: ___________________       │
│        [⏎ Save]                 │
└──────────────────────────────────┘

        │
        ▼ (user clicks Accept or presses Enter)
[Popup closes with brief check animation ✓]
[Toast: "📎 Saved to Cinema > Nolan > Techniques"]
```

### 3.3 Edit Path (LLM Suggestion Wrong)

```
[User clicks "Change ▾" in micro-popup]
        │
        ▼
[Dropdown expands inline]

┌──────────────────────────────────┐
│ 📎 Snip                    ✕    │
├──────────────────────────────────┤
│ "Nolan insisted on building     │
│  a full-scale ship..."          │
│  ── vanityfair.com              │
│                                  │
│ Save to:                         │
│ ┌──────────────────────────────┐ │
│ │ 🔍 Type to search...        │ │
│ │                              │ │
│ │ Recent:                      │ │
│ │   🎬 Cinema > Nolan > Tech  │ │
│ │   🎬 Cinema > Nolan > Films │ │
│ │   🔧 Engineering > Design   │ │
│ │                              │ │
│ │ All trees:                   │ │
│ │   🎬 Cinema                  │ │
│ │   🔧 Engineering             │ │
│ │   📚 Reading List            │ │
│ │   ─────────────────          │ │
│ │   [+ New tree]               │ │
│ └──────────────────────────────┘ │
│                                  │
│ Note: ___________________       │
│        [⏎ Save]                 │
└──────────────────────────────────┘

[User types "eng" → filters to "🔧 Engineering"]
[User selects "Engineering > Prototyping"]
[Presses Enter → saved]
[Correction recorded for LLM learning]
```

### 3.4 Auto-Save Path (Opt-in Setting)

```
[User selects text]
        │
        ▼
[Cmd+Shift+S]
        │
        ▼ instantly (no popup)
[Toast slides in from bottom-right corner]

┌──────────────────────────────────────┐
│ 📎 Saved to Cinema > Nolan > Tech   │
│                                      │
│ [Undo]  [Edit]              3s ━━━━ │
└──────────────────────────────────────┘

[Toast auto-dismisses after 3 seconds]
[Undo removes the snip entirely]
[Edit opens the full save dialog retroactively]
```

---

## 4. Flow: Snip Image

```
TRIGGER A: Right-click image → "📎 Snip image"
TRIGGER B: Enter snip mode → click on image

[Image clicked/right-clicked]
        │
        ▼ ~500ms (fetch full resolution)
[Micro-popup with image preview]

┌──────────────────────────────────┐
│ 📎 Snip Image               ✕   │
├──────────────────────────────────┤
│ ┌──────────────────────────────┐ │
│ │ [thumbnail preview]          │ │
│ │                              │ │
│ │ 1920 × 1080 · 2.4 MB        │ │
│ └──────────────────────────────┘ │
│                                  │
│ Alt: "Nolan on the set of..."    │
│                                  │
│ 🤖 🎬 Cinema > Nolan > Photos   │
│    [Accept]  [Change ▾]         │
│                                  │
│ Note: ___________________       │
│        [⏎ Save]                 │
└──────────────────────────────────┘
```

---

## 5. Flow: Snip Mode (No Selection)

```
[User presses Cmd+Shift+S with nothing selected]
        │
        ▼
[Page enters Snip Mode]

┌─────────────────────────────────────────────┐
│ (page content with slight dim overlay)       │
│                                              │
│  ┌─────────────────────────┐                 │
│  │  ARTICLE ELEMENT        │ ← blue outline  │
│  │  highlighted on hover   │   follows cursor │
│  └─────────────────────────┘                 │
│                                              │
│  [img] ← hover shows blue outline too        │
│                                              │
│  ┌──────────────────────┐                    │
│  │ <video> element       │                   │
│  └──────────────────────┘                    │
│                                              │
│ ┌──────────────────────────────────────────┐ │
│ │ 📎 Snip Mode · Click any element · ESC  │ │
│ │ to exit · Drag to capture region         │ │
│ └──────────────────────────────────────────┘ │
│ (floating instruction bar, bottom of page)   │
└─────────────────────────────────────────────┘

[User clicks an element → captured with appropriate engine]
[User drags a rectangle → region capture (screenshot + OCR)]
[User presses ESC → exits snip mode]
[User presses Tab → cycles through snipable elements]
```

---

## 6. Flow: Snip from Side Panel

```
[Side panel is open. User drags content from page to side panel]

┌─────────────┬────────────────────────┐
│ Side Panel  │   Web Page             │
│             │                        │
│ MY TREES    │   [User selects text   │
│ ▼ Cinema    │    and drags toward    │
│   ▼ Nolan   │    side panel ───────→]│
│     Tech ← │ ← DROP ZONE lights up  │
│     Films   │                        │
│   ▶ Lynch   │                        │
│             │                        │
│ ▶ Engin.   │                        │
│             │                        │
└─────────────┴────────────────────────┘

[When dragging over side panel:]
  - Tree branches become drop zones
  - Highlight the target branch in blue
  - Show "+ Drop to save here"
  
[On drop:]
  - Content captured immediately
  - Saved to the exact branch dropped on
  - Brief success animation on the branch
  - No dialog (user already chose the location)
  - LLM still runs (adds tags, entities, cross-links) but async
```

---

## 7. Flow: Browse & Organize Trees

### 7.1 Tree Navigation (Side Panel)

```
EXPAND/COLLAPSE:
  Click tree name → toggle children
  Click "▶" arrow → toggle children

NODE ACTIONS:
  Single click branch → expand + show contents in main area
  Single click snip → inline preview
  Double click snip → full detail view (opens in side panel)
  Right-click any node → context menu

CONTEXT MENU:
┌──────────────────────────┐
│ ✏️ Rename                │
│ 📁 Move to...            │
│ 📋 Duplicate             │
│ 🔗 Copy link             │
│ ────────────────────     │
│ 🔗 Add cross-link...     │
│ 🏷 Add tags...           │
│ ────────────────────     │
│ 👁 Make public / private │
│ 🗑 Delete                │
└──────────────────────────┘
```

### 7.2 Drag-and-Drop Reorganization

```
MOVE NODE (within tree):
  Drag node → drop on different branch → node moves
  Drop between nodes → reorder within same parent
  Visual indicators:
    - Horizontal line = "insert here" (between nodes)
    - Branch highlight = "move inside" (into branch)
    - Blue ghost follows cursor during drag

MOVE NODE (between trees):
  Drag node → drop on different tree → move with all children
  Confirmation: "Move 'Nolan' and 7 children to Engineering?"

CREATE CROSS-LINK (not move):
  Hold Alt/Option + drag → creates cross-link instead of moving
  Visual: dashed line connector instead of solid move indicator
  
REORDER:
  Drag within same parent → reorder siblings
  Position indicator shows between items
```

### 7.3 Search

```
[User types in search bar]

┌─────────────────────────────────────┐
│ 🔍 [practical effects______]       │
├─────────────────────────────────────┤
│                                     │
│ SNIPS                               │
│ ┌─────────────────────────────────┐ │
│ │ "Nolan's ship was real"         │ │
│ │ Cinema > Nolan > Techniques     │ │
│ │ vanityfair.com · 2 days ago     │ │
│ │ ...insisted on "practical       │ │
│ │ effects" over CGI...            │ │
│ └─────────────────────────────────┘ │
│ ┌─────────────────────────────────┐ │
│ │ "Miniatures in Mad Max Fury Rd" │ │
│ │ Cinema > Miller > Production    │ │
│ │ bbc.com · 1 week ago            │ │
│ └─────────────────────────────────┘ │
│                                     │
│ BRANCHES                            │
│ ├ Cinema > Nolan > Techniques       │
│ └ Cinema > Miller > Production      │
│                                     │
│ TAGS                                │
│ └ #practical-effects (3 snips)      │
│                                     │
│ CROSS-LINKS                         │
│ └ Cinema/Techniques ↔ Eng/Proto     │
│                                     │
└─────────────────────────────────────┘

Search indexes:
  - Snip titles
  - Snip clean text content
  - Notes
  - Tags
  - Entity names
  - Branch names
  - Source URLs / domains

All local (IndexedDB full-text search via Dexie or Lunr.js).
No network requests for search.
```

---

## 8. Flow: Follow a User

### 8.1 Follow via Link/QR

```
[User receives a Knowledge Tree link]
  knowledgetree://a3f8c9d2e1b4a7f6...

[Pastes into extension's "Follow" field, or clicks link]
        │
        ▼
[Extension resolves from DHT]
[Loading: "Resolving identity..."]
        │
        ▼
┌──────────────────────────────────────┐
│ 👤 Follow User                       │
├──────────────────────────────────────┤
│                                      │
│ 👤 Alice                             │
│ 🔑 a3f8c9d2...f1 (verified ✓)       │
│                                      │
│ "Film nerd. Systems thinker."        │
│                                      │
│ Public trees:                        │
│ ┌──────────────────────────────────┐ │
│ │ ☑ 🎬 Film Theory         (33)   │ │
│ │ ☑ 📚 Book Notes          (21)   │ │
│ │ ☐ 🎮 Game Design         (8)    │ │
│ └──────────────────────────────────┘ │
│ (check = follow this tree)           │
│                                      │
│ Seed score: ⭐ 1,247                 │
│ Seeding 12 trees · 4.7 GB           │
│                                      │
│                     [Follow Selected] │
└──────────────────────────────────────┘
        │
        ▼
[Trees download in background]
[Appear under "FOLLOWING" in side panel]
[Check for updates every 15 minutes]
```

### 8.2 Follow via Cross-Link Discovery

```
[User viewing their own Cinema tree]
[Sees cross-link: "↔ Alice/Film Theory/Montage"]
[Clicks the cross-link]
        │
        ▼
[Extension resolves Alice's tree from DHT]
        │
        ▼
┌──────────────────────────────────────┐
│ ← Cross-link                        │
├──────────────────────────────────────┤
│                                      │
│ 🔗 Your Cinema/Techniques           │
│   ↔ Alice's Film Theory/Montage     │
│                                      │
│ ── Alice's node ──                   │
│ ┌──────────────────────────────────┐ │
│ │ "Soviet montage theory and its   │ │
│ │  influence on modern editing"    │ │
│ │                                  │ │
│ │ [Read full snip]                 │ │
│ └──────────────────────────────────┘ │
│                                      │
│ 👤 Alice · Film Theory (33 snips)    │
│                                      │
│ [Follow Alice] [Browse Tree] [Back]  │
└──────────────────────────────────────┘
```

---

## 9. Flow: Discovery

### 9.1 Topic Explorer

```
[User opens Discover tab in side panel]

┌──────────────────────────────────────┐
│ 🔍 Discover                         │
├──────────────────────────────────────┤
│                                      │
│ 🔍 Search topics... [cinema______]  │
│                                      │
│ TRENDING TOPICS (from followed       │
│ users' cross-links)                  │
│ ┌──────────────────────────────────┐ │
│ │ 🎬 cinema         12 trees      │ │
│ │ 🤖 machine-learning 8 trees     │ │
│ │ 📐 systems-design   5 trees     │ │
│ │ 🧠 neuroscience     4 trees     │ │
│ └──────────────────────────────────┘ │
│                                      │
│ YOUR TOPICS (from your trees' tags)  │
│ ┌──────────────────────────────────┐ │
│ │ film · directors · practical...  │ │
│ │ engineering · prototyping · ...  │ │
│ └──────────────────────────────────┘ │
│                                      │
│ RECENT DISCOVERIES                   │
│ (trees found via cross-link hops)    │
│ ├ 👤 Carol · Cinematography (15)    │
│ │   via Alice > Film Theory          │
│ └ 👤 Dave · Production Design (9)   │
│     via Bob > Set Design             │
│                                      │
└──────────────────────────────────────┘

[User clicks "cinema" topic]
        │
        ▼
[Scans DHT for topic announcements]
[Aggregates from followed users' cross-links]
        │
        ▼
┌──────────────────────────────────────┐
│ ← 🎬 Cinema                         │
├──────────────────────────────────────┤
│                                      │
│ 12 trees found                       │
│ Sort: [Seed score ▾] [Size] [Recent] │
│                                      │
│ ┌──────────────────────────────────┐ │
│ │ 👤 Alice                         │ │
│ │ Film Theory · 33 snips           │ │
│ │ ⭐ 1,247 · "Montage, auteur..." │ │
│ │ [Browse] [Follow]                │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ 👤 Eve                           │ │
│ │ Classic Cinema · 87 snips        │ │
│ │ ⭐ 943 · "Pre-code, noir..."    │ │
│ │ [Browse] [Follow]                │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ 👤 Frank                         │ │
│ │ Film Reviews · 156 snips         │ │
│ │ ⭐ 512                           │ │
│ │ [Browse] [Follow]                │ │
│ └──────────────────────────────────┘ │
│                                      │
│ ... 9 more                           │
└──────────────────────────────────────┘
```

---

## 10. Flow: Settings & Identity Management

### 10.1 Settings Panel

```
[User clicks ⚙ in side panel header]

┌──────────────────────────────────────┐
│ ← Settings                           │
├──────────────────────────────────────┤
│                                      │
│ IDENTITY                             │
│ ┌──────────────────────────────────┐ │
│ │ 🔑 a3f8c9d2...e3b5a9f1          │ │
│ │ Display name: Marco              │ │
│ │ [Edit Profile] [Export Key]      │ │
│ │ [View Recovery Phrase]           │ │
│ └──────────────────────────────────┘ │
│                                      │
│ CAPTURE                              │
│ Keyboard shortcut: Cmd+Shift+S  [✏] │
│ Auto-save mode:    ○ Off  ● On      │
│ Show FAB on select:○ Off  ● On      │
│ Default visibility: ● Private ○ Pub │
│                                      │
│ LLM                                  │
│ Mode: [Local (Ollama) ▾]            │
│ Status: ✅ Connected (llama-3.1-8b) │
│ [Configure Ollama]                   │
│                                      │
│ NETWORK                              │
│ Trackers: 3 connected               │
│ DHT: ✅ Reachable                    │
│ Peers: 12 total                      │
│ Upload limit: [1 MB/s______]        │
│ [Manage Trackers]                    │
│                                      │
│ STORAGE                              │
│ Used: 247 MB / 4.8 GB               │
│ ├ My trees:   180 MB                 │
│ ├ Cache:       52 MB                 │
│ └ Downloads:   15 MB                 │
│ [Clear Cache] [Manage Storage]       │
│                                      │
│ SEEDING                              │
│ Seed score: ⭐ 847                   │
│ Seeding: 3 trees (180 MB)           │
│ [View Seed Status]                   │
│                                      │
│ ABOUT                                │
│ Version 0.1.0                        │
│ [Feedback] [GitHub] [Docs]           │
└──────────────────────────────────────┘
```

### 10.2 Export / Import Identity

```
EXPORT:
┌──────────────────────────────────────┐
│ ← Export Identity                    │
├──────────────────────────────────────┤
│                                      │
│ ⚠️ Your secret key is being exported.│
│ Anyone with this key IS you.         │
│                                      │
│ Export as:                            │
│ ○ 📷 QR Code (scan from mobile)     │
│ ○ 📄 Encrypted file                 │
│ ○ 📝 Recovery phrase (12 words)     │
│                                      │
│ [If QR selected:]                    │
│ ┌──────────────────────────────────┐ │
│ │         ██████████████           │ │
│ │         █ QR CODE    █           │ │
│ │         █ (encrypted █           │ │
│ │         █  with PIN) █           │ │
│ │         ██████████████           │ │
│ └──────────────────────────────────┘ │
│                                      │
│ Enter PIN to encrypt: [____]         │
│ (you'll need this PIN when scanning) │
│                                      │
│                         [Generate]   │
└──────────────────────────────────────┘
```

---

## 11. Flow: Create Cross-Link

### 11.1 Manual Cross-Link

```
[User viewing a snip about Nolan's practical effects]
[Clicks "🔗 Add cross-link" from context menu or snip detail]
        │
        ▼
┌──────────────────────────────────────┐
│ 🔗 Create Cross-Link                │
├──────────────────────────────────────┤
│                                      │
│ From:                                │
│ 🎬 Cinema > Nolan > Techniques      │
│ "Nolan's ship was real"              │
│                                      │
│ Link to:                             │
│ ┌──────────────────────────────────┐ │
│ │ 🔍 Search your trees...          │ │
│ │                                  │ │
│ │ 🤖 Suggestions:                  │ │
│ │ ├ 🔧 Eng > Prototyping (0.87)  │ │
│ │ ├ 📚 Reading > "On Build" (0.6)│ │
│ │ └ 🎬 Cinema > Miller > Prod    │ │
│ │                                  │ │
│ │ Or browse:                       │ │
│ │ ▶ 🎬 Cinema                     │ │
│ │ ▶ 🔧 Engineering                │ │
│ │ ▶ 📚 Reading List               │ │
│ │ ▶ 👤 Alice's trees              │ │
│ │ ▶ 👤 Bob's trees                │ │
│ └──────────────────────────────────┘ │
│                                      │
│ Label: [similar technique___]        │
│ ☑ Bidirectional                      │
│                                      │
│                    [Cancel] [Create]  │
└──────────────────────────────────────┘

[User selects "Engineering > Prototyping"]
[Clicks Create]
[Cross-link appears in both snip views]
[Both trees marked for torrent republish]
```

### 11.2 LLM-Suggested Cross-Link (from snip save)

```
During save flow, LLM suggests cross-links:

┌──────────────────────────────────────┐
│ 🔗 Suggested links:                 │
│                                      │
│ ┌──────────────────────────────────┐ │
│ │ ↔ 🔧 Engineering > Prototyping  │ │
│ │ "Both discuss physical vs        │ │
│ │  digital fabrication"            │ │
│ │ Confidence: 87%                  │ │
│ │                    [✓ Add] [✕]  │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ ↔ 📚 Reading > "On Building"    │ │
│ │ "Related: hands-on construction  │ │
│ │  philosophy"                     │ │
│ │ Confidence: 62%                  │ │
│ │                    [✓ Add] [✕]  │ │
│ └──────────────────────────────────┘ │
└──────────────────────────────────────┘

[User clicks "✓ Add" on the first one]
[Cross-link created automatically when snip saves]
```

---

## 12. Flow: View Followed User's Tree

```
[User clicks "Alice" under FOLLOWING in side panel]
        │
        ▼ (cached locally, instant if recently synced)
┌──────────────────────────────────────┐
│ ← 👤 Alice                          │
│ 🔑 b4c9d2e1... · ⭐ 1,247           │
│ "Film nerd. Systems thinker."        │
├──────────────────────────────────────┤
│                                      │
│ PUBLIC TREES                         │
│ ▼ 🎬 Film Theory              (33)  │
│   ├─ Montage Theory             (7)  │
│   ├─ Auteur Theory              (5)  │
│   ├─ Genre Studies             (12)  │
│   └─ Modern Cinema              (9)  │
│                                      │
│ ▶ 📚 Book Notes               (21)  │
│ ▶ 🎮 Game Design               (8)  │
│                                      │
│ ── Cross-links to your trees ──     │
│ 🔗 Alice/Montage ↔ Your/Cinema/Edit │
│ 🔗 Alice/Auteur ↔ Your/Cinema/Dir   │
│                                      │
│ [🚫 Unfollow]  [🔗 Copy Link]       │
└──────────────────────────────────────┘

[Click any snip in Alice's tree → read-only preview]
[Can create cross-links FROM your trees TO Alice's nodes]
[Cannot edit Alice's tree (read-only)]
```

---

## 13. Empty States

Every screen has a helpful empty state:

```
EMPTY: No trees yet
┌──────────────────────────────────────┐
│ 🌲 No trees yet                     │
│                                      │
│ Create your first tree to start      │
│ organizing your knowledge.           │
│                                      │
│ [+ Create Tree]                      │
└──────────────────────────────────────┘

EMPTY: Tree has no snips
┌──────────────────────────────────────┐
│ 🎬 Cinema                           │
│                                      │
│ This tree is empty.                  │
│                                      │
│ Select text on any page and press    │
│ Cmd+Shift+S to add your first snip. │
│                                      │
│ Or [+ Add branch] to start           │
│ organizing.                          │
└──────────────────────────────────────┘

EMPTY: Not following anyone
┌──────────────────────────────────────┐
│ 👥 Not following anyone yet          │
│                                      │
│ Follow other Knowledge Tree users    │
│ to discover and connect knowledge.   │
│                                      │
│ [🔍 Discover topics]                │
│ [📷 Scan QR code]                   │
│ [📋 Paste address]                  │
└──────────────────────────────────────┘

EMPTY: Search no results
┌──────────────────────────────────────┐
│ 🔍 No results for "quantum wombat"  │
│                                      │
│ Try different keywords or            │
│ [🌐 Search web for "quantum wombat"]│
└──────────────────────────────────────┘

EMPTY: Discovery no results
┌──────────────────────────────────────┐
│ 🔍 No trees found for "rare topic"  │
│                                      │
│ Be the first! Create a tree about   │
│ this topic and announce it.          │
│                                      │
│ [+ Create tree: "Rare Topic"]        │
└──────────────────────────────────────┘
```

---

## 14. Transitions & Microinteractions

### 14.1 Save Confirmation

```
On successful save:
  1. Micro-popup border flashes green (200ms)
  2. Content area shows ✓ checkmark (300ms)
  3. Popup slides down and fades out (200ms)
  4. Toast slides in from bottom-right (200ms)
  5. Toast auto-dismisses after 3s (slide out 200ms)
  
Total animation time: < 1 second
User can immediately continue browsing.
```

### 14.2 Tree Update Indicator

```
When a followed user's tree updates:
  1. Subtle pulse animation on the tree name in side panel
  2. Small badge showing number of new snips
  3. "✨ Updated 5 min ago" text below tree name
  4. Clears after user opens the tree
```

### 14.3 Drag and Drop Feedback

```
During drag:
  - Dragged item becomes semi-transparent (opacity 0.6)
  - Ghost element follows cursor
  - Valid drop targets highlight with blue border
  - Invalid targets show red border briefly on hover
  
On drop:
  - Item animates to new position (250ms ease-out)
  - Subtle "thunk" haptic on mobile
  - Previous position shows brief gap that closes (200ms)
```

### 14.4 Loading States

```
PRINCIPLE: Show content immediately, enhance progressively.

Resolving a user from DHT:
  [Skeleton UI with address visible]
  → [Name fills in]
  → [Tree list fills in]
  → [Snip counts fill in]
  
Downloading a tree:
  [Tree structure loads first (tree.json is small)]
  → [Snip titles visible immediately]
  → [Thumbnails load progressively]
  → [Full content available on demand]

LLM categorization:
  [Save dialog appears immediately with content preview]
  → [Spinner on suggestion field: "Thinking..."]
  → [Suggestion appears (500ms-5s depending on LLM)]
  → [User can save before suggestion arrives (manual mode)]
```

---

## 15. Accessibility

```
KEYBOARD:
  - All interactive elements focusable via Tab
  - All actions have keyboard equivalents
  - Focus trapping in modals/dialogs
  - Arrow keys for tree navigation
  - Escape to close any overlay

SCREEN READER:
  - All images have alt text
  - Semantic HTML (nav, main, aside, article)
  - ARIA labels on all buttons
  - Live regions for toasts/notifications
  - Role="tree" and role="treeitem" for tree views

COLOR:
  - Never rely on color alone for information
  - All colors meet WCAG AA contrast (4.5:1 text, 3:1 large text)
  - Respects prefers-color-scheme (dark/light)
  - Respects prefers-reduced-motion

ZOOM:
  - All UI scales correctly at 200% zoom
  - No horizontal scrolling at standard zoom
  - Touch targets ≥ 44px on mobile
```

---

*End of SPEC-006. Next: SPEC-007 (Implementation Plan) — phases, priorities, what to build first, what to skip for MVP.*

# VibeAudio v4 — UI & Frontend Prototype Maker Brief

> **How to Use This Doc:** Hand this file directly to your **UI Designer, Stitch, Figma designer, or Frontend Prototype Agent**. It contains the **exact locked visual tokens**, **navigation map**, **every screen, sheet, modal, widget, and control**, **state requirements**, and **UX guardrails** needed to build a complete interactive prototype for **VibeAudio v4**.
>
> **Companion Engineering Spec:** [VibeAudio-v4-Master-Product-And-Tech-Stack-Blueprint.md](../product/VibeAudio-v4-Master-Product-And-Tech-Stack-Blueprint.md)

---

## 1. Visual Identity & Design System Lock (DO NOT DEVIATE)

VibeAudio uses **Atelier Editorial × Optical Liquid Glass** (live tokens in [tokens.css](../../apps/web/src/design-system/tokens.css)) — warm, literary, calm, and ultra-premium. **Never look like a utility Android app or cluttered SaaS dashboard.**

### Color Tokens
| Token | Light ("Warm Paper") | Dark ("Warm Charcoal") | Optional AMOLED Mode (`data-theme="amoled"`) |
| --- | --- | --- | --- |
| `--canvas` | `#efeae0` *(zero pure `#FFF`)* | `#12100f` *(zero pure `#000`)* | `#050505` *(true OLED saver, optional blur-off)* |
| `--surface-elevated` | `#f8f4ec` | `#1c1917` | `#0e0d0c` |
| `--surface-sunken` | `#e4ddd0` | `#26221f` | `#161412` |
| `--ink-primary` | `#1c1814` | `#f5efe6` | `#f5efe6` |
| `--ink-secondary` | `#5b5248` | `#aba197` | `#9e958b` |
| `--accent` | `#c24e19` *(Terracotta)* | `#e89b54` *(Warm Amber)* | `#e89b54` |
| `--success` / `--warning` / `--danger` | `#2b7a4b` / `#b86b11` / `#b83227` | `#63c987` / `#f0a84b` / `#f26e65` | Same as Dark |

### Signature Surfaces & Typography
- **Display Font:** `Newsreader Variable` (serif, `-0.025em` tracking) — book titles, greetings, editorial quote cards.
- **UI Font:** `Inter Variable` — controls, sheets, lists, settings.
- **Numeric Font:** `JetBrains Mono Variable` (`tabular-nums`) — timestamps, playback speed (`1.35×`), dB meters, saved space, MB sizes.
- **3D Hardcover Jackets:** Book covers use spine crease, subtle diagonal lamination sheen, and stacked paper edge shadow (NOT flat rounded squares!).
- **Optical Liquid Glass:** Floating tab bar, mini-player dock, and bottom sheets use translucent frosted glass (`blur(28px) saturate(200%)`), subtle hairline specular rim, and soft ambient shadow.
- **Aurora Mesh Backdrop:** Subtle slow-drifting cover-art-derived color blobs behind `Now Playing` (respects `prefers-reduced-motion`).
- **Hard Anti-Patterns:** **NO** pure `#FFFFFF` / `#000000`, **NO** neon cyberpunk gradients, **NO** 3-row toolbar button soup (like Smart AudioBook Player!), **NO** tiny touch targets (`>= 44×44 px` everywhere).

---

## 2. Information Architecture & Navigation Map

```mermaid
flowchart LR
    Tabs["Floating Liquid Glass Tab Bar\n(Home | Library | Stats | Settings)"]
    Tabs --> Home["01 Home Sanctuary"]
    Tabs --> Lib["02 Library\n(New / Started / Finished + Folder View)"]
    Tabs --> Stats["13 Stats & Insights"]
    Tabs --> Set["14 Settings Hub"]

    Home --> NP["03 Now Playing (Hero Player)"]
    Lib --> NP
    Lib --> BookDet["11 Book Details & Metadata Editor"]
    NP --> Drive["12 Drive Mode (Car UI)"]

    NP --> S1["04 Audio Lab Sheet"]
    NP --> S2["05 Sleep & Gestures Sheet"]
    NP --> S3["06 Bookmarks & Quotes Sheet"]
    NP --> S4["07 Live Subtitles & AI Companion Sheet"]
    NP --> S5["08 Characters Glossary Sheet"]
    NP --> S6["09 Playback History Rescue Drawer"]
    NP --> S7["10 Chapters, Files & Docs Sheet"]

    S3 --> Clip["Audio Clip + Quote Card Studio"]
    S4 --> Models["AI Model Pack Manager (HI/EN/Hinglish)"]
    S7 --> PM["Physical Book Page Match Modal"]
    Set --> Opus["MP3 -> Opus Converter Screen"]
    Set --> Sync["Sources & Sync Manager (ABS/OPDS/WebDAV)"]
    Set --> Auto["Headset, Tasker & Widgets Config"]
```

**Persistent Global Chrome (on Home / Library / Stats / Settings):**
- **Floating Mini-Player Dock** sitting above the floating bottom tab bar (cover thumb, title, chapter or remaining time tap-toggle, circular progress ring, Play/Pause, Rewind-15s). Tap opens **Now Playing** with smooth shared-element expansion; swipe down from Now Playing collapses back.

---

## 3. Complete Screen-by-Screen & Sheet-by-Sheet Prototype Spec

*(15 distinct surfaces — design every mobile viewport at `390×844` first, plus responsive tablet/web breakpoint notes where relevant.)*

### 01 — Home Sanctuary
- **Purpose:** Calm editorial entry point — resume in 1 tap.
- **Elements:**
  1. Time-aware serif greeting (*"Good evening"*) + subtle streak pill (`14d streak · 6h 20m saved`).
  2. **Continue Listening Hero Card:** Large 3D hardcover jacket, book title (`Newsreader`), narrator & current chapter, remaining time (**tap toggles Chapter vs. Book left**), slim progress rule, subtle **Smart Auto-Rewind badge** when paused long (e.g., *"Auto-rewinds 18s on play"*), primary terracotta Play/Pause button + quick Bookmark icon.
  3. **Started Books Rail:** Horizontal scrollable shelf of in-progress books (quick switch between 2–4 books — replaces SABP's hidden drawer!).
  4. **Up Next Queue Strip:** Ordered queue preview with drag-reorder hint & *"Manage Queue"* link.
  5. **On-Device / Source Shortcut:** Compact row showing active roots (*Local · 18 books*, *Audiobookshelf · Connected*).
- **Empty State:** Warm invitation to pick an Audiobooks folder or connect Audiobookshelf/OPDS.

### 02 — Library
- **Purpose:** Effortless browsing for small or 500-book libraries.
- **Controls & Views:**
  - **Search Bar** (searches title, author, narrator, series, tags) + **Filter/Sort button** (*Path, Title, Recently Played, Length, Date Added, Narrator, Series*).
  - **3-State Segmented Tabs:** `New` · `Started` · `Finished` (plus `All` chip).
  - **View Toggle:** Flat Grid (3D jackets) ↔ **Series Stacked View** ↔ **Folder Hierarchy View** (for nested `Author/Series/Book` trees).
  - **Source Chips:** `All`, `Local`, `ABS`, `OPDS`.
  - **Quick Edge Scroll** alphabet/timeline scrubber on right margin for large libraries.
  - **Long-Press / Context Menu on Book:** *Add to Queue*, *Mark New / Started / Finished*, *Merge Folders (`CD1/CD2/CD3`)*, *Book Details & Edit Metadata*, *Convert to Opus*, *Delete Book*.
  - **Health Badges (subtle, non-noisy):** Small rename-proof lock icon (*"Synced"*), downloaded icon, or loose-`.m4b` helper banner if files sit directly in root folder.

### 03 — Now Playing (Hero Player) — *Clean! Max 6 Bottom Icons*
- **Background:** Slow animated **Aurora Mesh** derived from cover art + subtle paper grain.
- **Top Bar (minimal, 4 items max):** Collapse chevron · Active Book / Series pill (tap → Book Details) · **Lock Controls toggle** *(when locked, hides seek controls & shows gentle Unlock pill)* · Overflow `⋯` (*History Rescue*, *Drive Mode*, *Cast*, *Flip Gesture Active*, *Book Details*).
- **Hero Stage (Swipeable / Toggleable!):**
  - Default: **3D Hardcover Jacket** with gentle elevation halo when playing.
  - **Subtitle Mode Toggle (floating subtle pill on cover corner):** Expands a **clean 2–4 line live `.srt` subtitle glass band** right below/over the lower jacket edge (Hindi Devanagari / English / Hinglish Roman, tap line to seek, language chip `EN`/`HI`/`HI-EN`).
  - **Meta Block:** Book Title (`Newsreader`), Chapter Name (tap → Chapters sheet), Narrator & subtle active DSP pills ONLY when enabled (e.g., `1.5× · Boost · Denoise` — tap pill → opens Audio Lab).
- **Scrubber:** **Interactive Waveform Scrubber** (amplitude bars + **amber bookmark pins** + **subtle chapter ticks**). Below it: `Elapsed` on left · **`Remaining` on right (tap toggles: Chapter Left / Book Left / % / Total)**.
- **Primary Transport:**
  - `Prev Chapter` (long-press → File List) · **`Rewind Small` (e.g., `-15s`, long-press → Big `-60s`)** · **Big Terracotta `Play/Pause`** · **`FF Small` (e.g., `+30s`, long-press → Big `+120s`)** · `Next Chapter` (long-press → File List).
- **Bottom Action Dock (exact 6 clean icon buttons, progressive disclosure!):**
  1. `Speed` *(displays `1.5×`)* → opens Audio Lab (Speed tab)
  2. `Audio Lab` *(waveform/EQ icon)* → EQ / Voice Boost / Denoise / Pitch
  3. `Sleep` *(moon + countdown badge when active)* → Sleep & Gestures Sheet
  4. `Subtitles / AI` *(sparkle-caption icon)* → Live Subtitles & Spoiler-Free AI
  5. `Bookmark` *(tap = quick bookmark + toast w/ Undo; long-press = edit w/ inline player)*
  6. `More` *(grid/list icon)* → Chapters, Characters, Quotes, Docs, History
- **Inline Transient Feedback:** Subtle toast banners (*"Rewound 18s after 42m pause"*, *"Sleep timer reset by shake"*, *"Buttons locked — hold to unlock"*).

### 04 — Audio Lab Sheet (Liquid Glass Half/Full Sheet)
*Tabbed cleanly into 3 compact tabs: **`Pacing`** · **`Voice & EQ`** · **`Book Rules`***
- **Tab 1 — Pacing:**
  - Large mono speed readout (`1.45×`), fine slider (`0.5×–3.0×`), `-` / `+` steppers, **One-Tap Speed Toggle pill** (*"Switch `1.0×` ↔ `1.45×`"*), quick chips (`1.0×`, `1.25×`, `1.5×`, `1.75×`, `2.0×`).
  - **Smart Speed (Natural Pause Compression)** toggle + 3 levels (*Off · Subtle · Balanced · Snappy*) with live *"~12 min saved on this book"* estimate!
  - **Independent Pitch** slider (`-5` to `+5` semitones, long-press resets to `0`).
- **Tab 2 — Voice & EQ:**
  - **Voice Boost 2** toggle + gentle/strong level (compressor + limiter badge: *"Anti-clipping active"*).
  - **Neural Noise Reduction** segmented control: `Off` · `Light (RNNoise/GTCRN)` · `Studio (DeepFilterNet3)` — subtle description *"Cleans hiss on old recordings"*.
  - **5-Band Equalizer** (`60 Hz`, `230 Hz`, `910 Hz`, `4 kHz`, `14 kHz`, `±15 dB`) with vertical tactile faders + **Preset chips** (`Flat`, `Warm Voice`, `Night Soft`, `Podcast Crisp`, `+ Save`).
  - **Volume Boost (`0 to +15 dB`)** slider + **Mono downmix** toggle + **L/R Balance** slider.
  - **Bluetooth Safety:** *"Prevent BT Word Clipping"* toggle (*keeps Bluetooth speakers awake*).
- **Tab 3 — Book Rules:**
  - **Skip Intro (`0–180s`)** & **Skip Outro (`0–180s`)** per-book steppers.
  - **Repeat Mode:** `Off` · `Current File` (`2×, 3×, 4×, 5×, ∞`) · `Entire Book` (`2×, 3×, 4×, 5×, ∞`).
  - **End-of-Book Action:** Radio list (*Show Library · Switch to Queue Next · Auto-Play Next · Auto-Play Next keeping EQ/Speed/Volume*).
  - **Per-Book vs. Global Toggle:** *"Apply only to this book"* indicator.

### 05 — Sleep Timer & Gestures Sheet
- **Quick Timer Grid:** `5m` · `10m` · `15m` · `20m` · `30m` · `45m` · `60m` · `90m` · **`End of Chapter`**.
- **Active Countdown Ring** (when running) with `+5m`, `Reset`, `Cancel`, and *"Fadeout chime on"* toggle.
- **Shake-to-Reset:** Toggle + Sensitivity slider (*Gentle → Firm*) + Window (*During fadeout only* / *Always while timer active*).
- **Sleep Schedule:** Time range toggle (*e.g., Auto-arm `22:30 – 06:00`*) + **"Turn off in Android Auto"** switch.
- **Accelerometer Controls:**
  - **Flip Face-Down to Pause / Face-Up to Resume** toggle.
  - **Tilt Left / Tilt Right** dropdowns (*None · Rewind 15s · Forward 30s · Add Bookmark*).

### 06 — Bookmarks, Clips & Quote Cards Sheet
- **Top Actions:** Search bar · Sort (*Timeline / Recent*) · Toggle filenames · **`+ Add Bookmark`**.
- **Bookmark Card:** Amber timestamp pill, title, optional note/transcript quote preview, **Play**, **Export Clip**, **Share Quote Card**, **Edit**.
- **Add / Edit Bookmark Modal (CRITICAL SABP Gem!):**
  - Title + Note fields.
  - **Embedded Inline Mini-Player:** Displays exact `file / chapter`, live timestamp, and **`-5s` · `Play/Pause` · `+5s`** buttons so user nails the exact second without closing the dialog!
- **Audio Clip & Quote Card Studio (Sub-Modal):**
  - Toggle tabs: **`Audio Clip`** (drag `15–60s` waveform range → export `.m4a` / `.opus` + Share) · **`Quote Card`** (live preview of gorgeous editorial card using book's cover palette, `Newsreader` quote text, cover thumb, author/chapter, aspect `1:1` / `9:16` Story, toggle VibeAudio watermark → Save/Share PNG).

### 07 — Live Subtitles & Spoiler-Free AI Companion Sheet
*2 top segmented tabs: **`Live Transcript`** · **`Ask Book (No Spoilers)`***
- **Tab 1 — Live Transcript:**
  - Top strip: Language/Model badge (`EN+HI · Whisper Base` or `HI · IndicConformer` or `Hinglish · Swift`), status pill (`Live +22s buffered` or `Cached .srt · 0% CPU`), Search button, *"Import .srt"* / *"Pre-gen full chapter"* overflow.
  - Synchronized scrolling cue list with active line highlighted in terracotta/amber accent; tap any line to seek playback immediately, long-press to **Turn into Bookmark / Quote Card**.
  - **Empty/First-Time State:** Clean card inviting user to download an on-demand model pack (links directly to **AI Model Pack Manager** modal!).
- **Tab 2 — Ask Book (Spoiler-Free AI Companion):**
  - Prominent calm privacy/safety pill: ***"Only reading up to 03:42:10 — zero spoilers!"***
  - 3 Quick-Action Chips: **`Who is this character?`** · **`Recap last 30 min`** · **`Find a quote`**.
  - Chat/Result feed showing grounded answers with **clickable timestamp citation pills** (e.g., `Ch. 4 · 01:12:08 ▶`) that jump straight to that moment!
- **AI Model Pack Manager Modal (clean download cards):**
  - Shows storage used + Poco F5 tip (*"CPU INT8 recommended · charges paused <20%"*):
    - **English + Hindi Balanced** — `Whisper Base (152 MB)` / `Whisper Small (357 MB)`
    - **Pure Hindi (Devanagari)** — `IndicConformer (188 MB)` *(Recommended for Hindi books)*
    - **Hinglish (Roman Script)** — `Swift (81 MB · Fast)` / `Apex (595 MB · High Accuracy)`
    - **Overnight Hindi Heavy** — `Large-v3 Vaani (848 MB)` *(Charging only)*
    - **Studio Denoiser** — `DeepFilterNet3 (8.2 MB)`
  - Each card: size, license badge, language pills, Download / Progress bar / Delete / Active check.

### 08 — Characters Glossary Sheet
- Searchable list of character cards (`Name` in serif, role/description notes, optional *"First heard at Ch. 2"* timestamp link).
- **`+ Add Character`** + **`Import from Series / Finished Book`** button (crucial for multi-book fantasy/sci-fi!).

### 09 — Playback History Rescue Drawer
- Vertical reverse-chronological timeline of the last **50 events** (*Play, Pause, Auto-Rewind, Seek, Chapter Jump, Bookmark, Sleep Stop*).
- Each row shows action icon, `timestamp ago`, file/chapter name, exact position (`02:14:08`), and **one-tap `Jump Here`** rescue button.

### 10 — Chapters, Files & Companion Docs Sheet
- Tabs: **`Chapters`** · **`Files`** · **`Docs`**.
- **Chapters:** Source badge (`M4B`, `ID3`, `OverDrive`, `Libby`, `CUE`), current chapter highlighted, duration & remaining time per chapter, tap to jump.
- **Files:** Toggle **`Show ID3 Titles / Raw Filenames`**, checkmark finished files, **`Delete Finished Files`** modal containing safety checkbox **`Delete bookmarked files`** (unchecked by default!).
- **Docs:** Companion `.pdf` / `.epub` / `info.txt` launcher (*"Resume page 48"*) + **`Physical Book Page Match`** button → opens clean modal: enter `Page #` + `Total Pages` (or camera ISBN icon) → computes & previews jump timestamp!

### 11 — Book Details & Metadata Editor Sheet
- Large 3D jacket + title, author, **narrator**, **series + `#` badge**, total duration, format/bitrate pill.
- **`Enrich Metadata`** button (pulls from *Audnexus → Hardcover → OpenLibrary* with side-by-side preview before applying!).
- **`Edit Tags & Cover`** mode (inline fields + *Pick Local Cover* / *Search Web Cover*).
- `info.txt` expandable synopsis, Queue / State toggles (`New` · `Started` · `Finished`), Per-book reset/export XML (`bookmarks.sabp.xml`, `characters.sabp.xml`).

### 12 — Drive Mode (Simplified Car UI)
- High-contrast large typography, zero clutter, portrait/landscape responsive.
- Giant `Play/Pause` + `Rewind 15s` + `Forward 30s` + oversized **Chapter / Book Time Left** readout + single-tap **`Add Bookmark`** button + subtle *"Screen stays on while charging"* indicator (with AMOLED warning).

### 13 — Stats & Insights Screen
- **Hero Metrics Row:** `Total Hours Listened` · **`Time Saved (Speed + Smart Speed)`** · `Current Streak`.
- **Listening Heatmap** (GitHub-style tactile warm amber/terracotta grid).
- **Monthly Bar Chart** (clean editorial bars) + **Books Finished / Started** breakdown.
- Sortable per-book stats list (tap for book detail chart) + **Local-Only Privacy Badge** (*"Stored locally — never leaves your device"*).

### 14 — Settings Hub (Clean Grouped Rows, Zero Clutter)
1. **Playback & Controls:** Auto-rewind max (`Off–30s`), Small/Big seek increments, Button Lock behavior, Progress format (`Time / Left / % / Files / Hidden`), Back button action, End-of-book default.
2. **Audio & Bluetooth:** Default Speed/EQ/Voice Boost/Denoise, Prevent BT Word Clipping, Decoder/Engine status, Pause on messages/calls, Auto-play on wired headset.
3. **Subtitles & AI Models:** Opens **AI Model Pack Manager**, default subtitle language, Lookahead buffer (`15s / 30s / 60s`), Auto-cache `.srt`, Battery threshold.
4. **Sensors & Sleep:** Shake force & window, Flip-to-pause, Tilt L/R actions, Sleep Schedule, Fadeout/Reset chime volumes, Auto-off in Android Auto.
5. **Library & Storage Tools:** Root folders, `.nomedia` hide toggle, **MP3 → Opus 32 kbps Converter** screen (folder checkboxes, battery guard slider `20–80%`, `Keep .mp3 extension` toggle, embedded cover option, **`Total Space Saved` banner**, Pause/Resume progress), **USB Drive Incremental Backup**, Import/Export SABP XML.
6. **Integrations & Hardware:** **Sources & Sync** (*Audiobookshelf, OPDS, WebDAV/R2*), **Google Cast** (toggle DSP-preserving WAV stream), **Android Auto** display format, **Wired Multi-Press (`2×/3×/4×`) & BT Button Swap**, **Tasker / Automation Intents** (copyable list of 13 actions!), **Home-Screen Widget preview**.
7. **Appearance:** Theme (`Warm Paper Light` · `Warm Charcoal Dark` · `AMOLED Black` · `System`), Disable blur toggle (OLED battery saver), Player cover layout preset (*Classic Centered* / *Compact Split* / *Editorial Full-Bleed*), `Lock Portrait` (lying on side), Language.

### 15 — Home-Screen Widgets & Lock-Screen Notification
- **Micro (`1×1`):** Cover/accent circle + Play/Pause toggle.
- **Small (`4×1`):** Cover thumb, book title, remaining time, Rewind + Play/Pause + Close.
- **Large (`4×2` resizable):** Full jacket, book + chapter, progress bar, `Rew Big / Small / Play-Pause / FF Small / FF Big`, Bookmark + Sleep badge.
- **Notification:** Media3 rich notification with cover art, customizable lines (*Author + Title* vs *Title + Chapter*, *Book vs Chapter left*), Rewind / Play-Pause / Forward / Bookmark.

---

## 4. Mandatory Prototype States & UX Guardrails

Design **every** key flow with these states so engineering builds zero guesswork:
1. **Empty States:** Fresh install (no books), no bookmarks yet, no `.srt` / AI model downloaded, no characters yet, empty playback history.
2. **Loading / Progress States:** Library scanning banner, AI model pack downloading (`MB / MB`), lookahead subtitle buffering, MP3→Opus batch conversion (`file X of Y` + battery paused state), Audnexus metadata fetching.
3. **Safety / Destructive Confirmations:** Delete finished files (*unchecked "Delete bookmarked files"*), MP3→Opus irreversible warning + backup confirmation, Reset statistics.
4. **Offline & Error States:** No internet (Cloud/Audnexus/Model download gracefully disabled while local player stays 100% happy), corrupt/missing file indicator, battery-saver restriction prompt.
5. **Accessibility:** Minimum `44×44 px` touch targets, high-contrast ink tokens (`>= 4.5:1`), `prefers-reduced-motion`, clear screen-reader labels for transport, lock, sleep, and subtitle buttons.

---

## 5. Interactive Prototype Checklist (Acceptance Criteria for UI Maker)
- [ ] Uses exact **VibeAudio v3** tokens (`#efeae0` / `#f8f4ec` / `#c24e19` light; `#12100f` / `#1c1917` / `#e89b54` dark; optional `#050505` AMOLED).
- [ ] All **15 surfaces** designed cleanly with progressive disclosure (**max 6 icons in Now Playing bottom dock** — zero toolbar clutter!).
- [ ] Clickable prototype covers full core flows: `Home → Now Playing → Audio Lab / Sleep / Subtitles+AI / Bookmark Inline Player / History Rescue / Chapters+Page Match / Quote Card Studio / Settings → Model Manager & Opus Converter`.
- [ ] Live `.srt` Hindi (Devanagari), English, and Hinglish (Roman) subtitle samples rendered properly (`Newsreader` + `Inter` + fallback Devanagari font metrics!).
- [ ] Both Light and Dark themes verified for contrast and visual cohesion.

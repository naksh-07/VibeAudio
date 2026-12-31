# VibeAudio v4 — Features & End-User Guide

> **Authoritative Feature Reference** — Every screen, toggle, shortcut, and native service documented here is verified directly from [`apps/web/src/features/`](../../apps/web/src/features/), [`apps/web/src/stores/useVibeStore.ts`](../../apps/web/src/stores/useVibeStore.ts), [`packages/core/`](../../packages/core/), and [`apps/android/`](../../apps/android/).

---

## 1. App Shell, Navigation & Themes

VibeAudio v4 uses a **4-tab floating navigation shell** ([`FloatingTabBar.tsx`](../../apps/web/src/components/FloatingTabBar.tsx)) paired with a persistent floating **Mini Player Dock** ([`MiniPlayerDock.tsx`](../../apps/web/src/components/MiniPlayerDock.tsx)) and full-screen modal overlays managed by [`App.tsx`](../../apps/web/src/App.tsx).

### Primary Navigation & Back-Button Hierarchy

| Surface | Entrypoint | Purpose |
| --- | --- | --- |
| **Listen** | Tab 1 (`listen`) | Home sanctuary: Continue Listening hero, Local Library rail, Picked Up, Up Next Queue, Curated Cloud Shelf |
| **Library** | Tab 2 (`library`) | Source switching (`On Phone` / `All` / `Cloud`), search, lifecycle filters, Grid/List/Folder layouts, SAF mount |
| **Notes** | Tab 3 (`notes`) | Margin Vault: global search, Quote Card / Page Match / History / Subtitles shortcuts, Bookmarks & Characters |
| **You** | Tab 4 (`you`) | Listening stats, 35-day heatmap, themes, SAF storage controls, Power Tools, Cloud Sync & JSON backup |
| **Mini Player Dock** | Persistent bar above tabs | Live progress hairline, 3D cover thumbnail, animated waveform bars, readout subtitle, Rewind & Play/Pause |

**Back / Escape Hierarchy (`App.tsx`):** Pressing Android Back or `Escape` closes overlays strictly from top to bottom:
`ImmersionReaderView` → `DriveModeView` → `PlayerSheets` → `NowPlayingView` → non-`listen` tab → exit app.

### Atelier Editorial Themes & Display Controls ([`tokens.css`](../../apps/web/src/design-system/tokens.css))

| Theme | Canvas | Elevated Surface | Accent | Notes |
| --- | --- | --- | --- | --- |
| **Auto (`system`)** | Follows OS | Follows OS | Adaptive | Automatically resolves to `Paper` or `Charcoal` |
| **Paper (`light`)** | `#efeae0` | `#f8f4ec` | `#96370d` | Warm editorial paper with subtle grain overlay |
| **Charcoal (`dark`)** | `#12100f` | `#1c1917` | `#e89b54` | Warm low-glare dark mode with amber accent |
| **AMOLED (`amoled`)** | `#050505` | `#0e0d0c` | `#f0a45c` | True black canvas, grain disabled, aurora dimmed |

- **Ambient Glow & Shadows (`blurEnabled`):** Disable in **You → Appearance** (`[data-blur='off']`) to hide aurora blobs and card shadows for maximum OLED battery efficiency.
- **Lock Portrait Orientation (`lockPortrait`):** Enabled by default (`true`) in [`MainActivity.java`](../../apps/android/app/src/main/java/com/vibeaudio/app/MainActivity.java) to prevent accidental screen rotation while listening in bed.

---

## 2. Listen (Home) — [`HomeView.tsx`](../../apps/web/src/features/HomeView.tsx)

- **Header Quick Actions:** Date stamp, **Search Library** button (jumps to `Library` tab), and **Cycle Theme** button (toggles Light / Dark / AMOLED).
- **Streak & Time-Saved Pills:** Automatically shown when `uniqueDays > 0` (`Xd streak`) or `totalSavedMs >= 60,000` (`Xh Xm saved` via speed and Skip Silence).
- **Continue Listening Hero Card:**
  - Local-first selection priority: active book → most recent started local book → first local book → most recent started cloud book → first cloud book.
  - Shows 3D Hardcover Jacket with silk bookmark ribbon, source badge (`On Phone` or `Cloud`), short chapter label, progress bar, tap-to-cycle readout pill, inline `Auto-rewound Xs` badge when triggered, **Continue / Begin** CTA, **Quick Bookmark** button, and **Subtitles & AI Companion** (`Sparkles`) button.
- **On This Phone (`Local Library`):** Horizontal scroll rail of SAF-mounted or imported books, or a one-tap **Mount Audiobooks folder** prompt when empty.
- **Picked Up:** Horizontal rail of up to 12 `started` books (deduplicated from the Hero card).
- **Up Next Queue:** Ordered queue cards with **Move Up**, **Move Down**, and **Remove** controls.
- **Cloud Library (`Curated Shelf`):** 3-column grid preview of up to 6 cloud catalog books with offline retry state.

---

## 3. Library — [`LibraryView.tsx`](../../apps/web/src/features/LibraryView.tsx)

### Sources, Filtering, Sorting & Layouts

| Control | Options |
| --- | --- |
| **Source Tabs** | `On Phone` (default), `All`, `Cloud` |
| **Search** | Filters live by **title**, **author**, **narrator**, **series**, and **genre** |
| **Status Tabs** | `All`, `New`, `Started`, `Finished` (`98%` of final chapter marks `finished` automatically, or set manually) |
| **Sort Modes** | `Recent`, `Date Added`, `Title`, `Author`, `Length` (chapter count) |
| **Layouts** | Cycle between **Grid** (3-column 3D hardcover jackets), **List** (detailed rows + status pill), and **Folder** (grouped by mounted SAF root or series) |

### Local File Importing & Android SAF ([`SafLibraryPlugin.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/SafLibraryPlugin.kt))

- **Android Native (SAF):** Tapping **Add Local Folder** opens `ACTION_OPEN_DOCUMENT_TREE` with persistable read/write permissions. Scans audio in-place with **zero duplicate storage**.
  - Supported extensions: `.m4b`, `.m4a`, `.mp3`, `.ogg`, `.oga`, `.opus`, `.flac`, `.wav`, `.mka`, `.aac`, `.wma`, `.wv`, `.3gp`, `.amr`, `.awb`, `.aiff`, `.mp2`, `.m4v`, `.mkv`, `.webm`.
  - Automatically merges multi-disc subfolders matching `CD1`, `Disc 2`, `Disk 03`, `Part 1`, etc.
  - Extracts cover images (`cover.*`, `folder.*`, `front.*`), embedded chapters (`M4B`, `ID3`), and companion sidecars (`.srt`, `.pdf`, `.epub`, `info.txt`, `.cue`, `openbook.json`, `*.sabp.xml`).
  - **Rename-Proof Fingerprinting:** SHA-256 of the first 64 KB + file size + duration keeps progress intact across folder/file renames.
- **Web Browser Fallback:** Direct multi-file picker for `.m4b`, `.m4a`, `.mp3`, `.ogg`, `.opus`, `.flac`, `.wav`, `.mka`, and cover images stored in Dexie `localBlobs`.
- **Book Context Menu (`⋮`):** **Book Details & Tags**, **Add to Up Next Queue**, and manual status overrides (`New` / `Started` / `Finished`).

---

## 4. Now Playing & Precision Scrubber — [`NowPlayingView.tsx`](../../apps/web/src/features/NowPlayingView.tsx)

- **Gesture & Chrome:** Swipe down on the header/handle to minimize back to the Mini Player Dock. Features a dynamic **Aurora Backdrop** derived from the active book cover (`cover-palette.ts`).
- **Header Controls:** Minimize (`ChevronDown`), tap status badge (`On Phone · Offline` / `Now Listening`) or `⋯` for Book Details, and **Seek Lock** (`Lock` / `Unlock`) which disables all scrub, skip, chapter, and mark controls to prevent pocket taps while keeping Play/Pause active.
- **Cover Stage:**
  - Interactive 3D Hardcover Jacket (`HardcoverJacket.tsx`) with subtle play/pause scale spring.
  - **Read** corner pill launches the **Immersion Ebook Reader** (`ImmersionReaderView.tsx`).
  - **Live Subtitle Glass Band:** When toggled, displays the active `.srt` / AI cue in real time (tap to open the full transcript).
  - **Auto-Rewind Undo Pill:** Appears after a pause-triggered rewind (`Rewound Xs after pause · Undo`).
- **Bilingual Audio Switch (`EN` / `हि`):** Appears automatically as a subtle ceramic pill in the player header (beside `⋯`) plus inside `Tools ▲`, `Chapters`, and `Book Details` (`HI + EN Audio` badge) whenever a book provides both `chaptersHi` and `chaptersEn`, preserving chapter/timestamp alignment and keeping separate subtitle tracks per audio language when toggling.
- **48-Tick Precision Ruler Scrubber ([`RulerScrubber.tsx`](../../apps/web/src/components/RulerScrubber.tsx)):**
  - Drag horizontally to scrub; drag **down/up** while holding to engage precision gears: **Normal (`1×`)**, **Fine (`0.25×` at >38px vertical offset)**, and **Micro (`0.1×` at >90px vertical offset)** with tactile haptics.
  - Renders per-book **Skip Intro / Skip Outro** warning tint zones and **amber bookmark pins** along the track.
  - Keyboard accessible (`ArrowLeft`/`ArrowRight` ±10s, `Shift+Arrow` ±30s, `Home`/`End`).
- **5 Progress Readout Modes (tap time readout pill to cycle):**

| Mode | Example Display |
| --- | --- |
| `chapter_left` | `12:45 left · 1.5×` *(speed omitted in `NowPlayingView` where the `Tools` handle displays live speed)* |
| `book_left` | `04:18:10 book left · 1.5×` |
| `percent` | `42% done · 1.5×` |
| `elapsed_total` | `08:15 / 21:00 · 1.5×` |
| `files` | `File 3 of 18 · 1.5×` |

- **Transport Deck:** Previous Chapter, Rewind (**tap** `-skipBackSec` / **hold 480ms** `-skipBigBackSec`), Play/Pause with radial halo, Forward (**tap** `+skipForwardSec` / **hold 480ms** `+skipBigForwardSec`), Next Chapter.
- **4-Pill Ceramic Utility Strip:** `Sleep` (shows remaining minutes or `End Ch`) · `CC` (**1-Tap Smart Auto-CC**; shows subtitle language) · `Ask` · `Mark` (**tap** for instant bookmark / **hold 480ms** to open Bookmark & Quote editor).
- **Tools Handle & Tray (`1× · Tools ▲`):** Opens `PlayerToolsTray` grouping `Studio` (`EQ · Voice Boost`), `Chapters` (`Files · Offline · Match`), `Read Ebook` (`Live ebook sync`), `Drive Mode` (`Big buttons · Awake`), `History`, `EN / हिंदी` audio switch, `Lock Seek`, and `Book Details`.

---

## 5. Audio Studio — [`AudioStudioSheet.tsx`](../../apps/web/src/features/sheets/AudioStudioSheet.tsx)

Backed natively by [`AudioDspManager.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/AudioDspManager.kt) and [`VibeAudioProcessor.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/VibeAudioProcessor.kt) inside Media3's PCM 16-bit audio sink.

### Tab 1 — Voice

| Control | Range / Options | Implementation |
| --- | --- | --- |
| **Speed Ruler** | `0.5×` – `3.0×` + one-tap **Alt Speed** swap | Media3 `PlaybackParameters` |
| **Independent Voice Pitch** | `-6` to `+6` semitones (`1 st` step) | `semitonesToPitchRatio()` (`2^(st/12)`) |
| **Volume Boost** | `0` to `+15 dB` | Android `LoudnessEnhancer` + `DynamicsProcessing` brickwall safety limiter |
| **Voice Boost 2** | On / Off (default On) | `DynamicsProcessing` broadband speech MBC (`3.2:1` compression, `-1.5 dB` limiter) |
| **Smart Speed / Skip Silence** | `off` · `gentle` · `normal` · `fast` (`aggressive`) | Proportional pause compression + time-saved tracking |

### Tab 2 — 5-Band EQ & Spatial/Denoise

- **5-Band Speech Equalizer (`60 Hz`, `230 Hz`, `910 Hz`, `4 kHz`, `14 kHz`, `±15 dB`):** Interactive spline curve + vertical sliders.
  - Built-in presets (`playback.ts`): `Flat` `[0,0,0,0,0]`, `Voice Clarity` `[-2, 1.5, 4, 2.5, -1]`, `Crisp Narrator` `[-3, 0, 3.5, 4.5, 1.5]`, `Night Soft` `[-4, 1, 2, -1.5, -4]`, `Warm Bass` `[3.5, 2.5, 1.5, 0, -1]`, plus **Save Current** custom presets.
- **Neural Noise Reduction (`sherpa-onnx`):**
  - `Off` · `GTCRN · 0.5M` (`light`) · `DPDFNet · 8.4M` (`studio`), with automatic CPU budget watchdog bypass and exponential backoff if a track exceeds real-time frame time.
- **Mono Downmix:** Sums `(L + R) / 2` for single-earbud listening.
- **Left / Right Balance:** Continuous `-1.0` (Full Left) to `+1.0` (Full Right).
- **Prevent BT Word Clipping:** Procedural `-72 dBFS` XorShift32 pink-noise keepalive injected only when a Bluetooth A2DP/SCO/BLE output device is active, preventing headsets from sleeping between spoken words.

### Tab 3 — Book Rules & Resilience

- **Dynamic Auto-Rewind:** Toggleable pause-scaled rewind ladder (`<15s`: `0s`, `15s–2m`: `3s`, `2m–30m`: `10s`, `>30m`: configurable `5s–60s`, default `30s`).
- **Configurable Seek Increments:** Tap Rewind/Forward (`5, 10, 15, 30, 45, 60s`) and Hold Rewind/Forward (`30, 60, 120, 180, 300s`).
- **Per-Book Controls (when a book is loaded):**
  - **Skip Intro / Skip Outro:** `0–180s` (`5s` step) enforced natively by `Media3AudioService`.
  - **Repeat Mode:** `Off`, `File`, or `Book` with repeat count `2×`, `3×`, `4×`, `5×`, or `∞`.
  - **Show Raw Filenames:** Override ID3 chapter titles with clean filenames.
  - **End-of-Book Action:** `Show Library`, `Switch to Queue Next`, `Auto-Play Queue Next`, or `Auto-Play Next (Keep EQ/Speed/Vol)`.

---

## 6. Sleep Timer & Motion Gestures — [`SleepGesturesSheet.tsx`](../../apps/web/src/features/sheets/SleepGesturesSheet.tsx)

Runs inside native `Media3AudioService` so timers survive screen-off and Android/HyperOS Doze mode:

- **Sleep Arc Dial:** Presets for `5, 10, 15, 20, 30, 45, 60, 75, 90` minutes, **End of Chapter**, **+5m Extend**, and **Cancel**.
- **15s Fadeout + 60s Grace Window:** Plays an optional procedural chime (`Fadeout & Reset Chimes`), smoothly ramps volume down over the final 15 seconds, then holds a 60-second grace window where shaking restarts the timer (`15m`).
- **Bedtime Sleep Schedule:** Configure `Start` (default `22:30`) and `End` (default `06:30`) to auto-arm a 30-minute timer when resuming playback inside the window.
- **Disable Sleep in Android Auto:** Safety toggle that prevents or cancels sleep timers while connected to Android Auto.
- **Motion Sensors (Android Native):**
  - **Shake to Reset Timer:** Cycle `Off` / `fadeout` (only during 15s fadeout & 60s grace) / `always`; adjustable force threshold `1.6g – 3.5g` (default `2.25g`).
  - **Flip Face-Down to Pause:** Automatically pauses when placed face-down and resumes when turned face-up.
  - **Tilt Left / Tilt Right Actions:** Independently map left and right tilts to `None`, `Rewind`, `Forward`, or `Bookmark`.

---

## 7. Drive Mode — [`DriveModeView.tsx`](../../apps/web/src/features/DriveModeView.tsx)

High-contrast, low-distraction dark/AMOLED surface (`Drive Mode · Screen Awake`) designed for car mounts:

- Keeps screen awake while open (`setKeepScreenOn`), displays book title, short chapter label, and a large tap-to-cycle readout pill.
- Oversized touch targets: central **Play/Pause** (`98–136px`), **`-skipBackSec` / `+skipForwardSec`**, **Bookmark** (`Drive mark`), **Undo** (restores last jump from `historyStack`), and **Exit Drive Mode**.

---

## 8. Immersion Ebook Reader — [`ImmersionReaderView.tsx`](../../apps/web/src/features/ImmersionReaderView.tsx)

Read along live with synchronized audiobooks across English and Hindi editions:

- **Supported Formats ([`ebook-loader.ts`](../../apps/web/src/adapters/ebook-loader.ts)):**
  - **`.epub`:** Parsed via `jszip` (with 50 MB archive / 500-entry / 40 MB uncompressed zip-bomb safety caps) including full-path **EPUB3 `.smil` Media Overlays**.
  - **`.pdf`:** Parsed offline via `pdfjs-dist` with bundled cmaps/fonts and automatic **Kruti Dev 010 → Unicode Devanagari** conversion ([`kruti-dev.ts`](../../packages/core/src/kruti-dev.ts)) for legacy Hindi PDFs.
  - **`.ebook.json` & `.sync.json`:** Instant pre-built book bundles and timestamp alignment sidecars, plus automatic discovery of staged offline bundles via `SafLibrary.listAppEbooks()`.
- **4-Tier Hybrid Sync ([`ebook-sync.ts`](../../packages/core/src/ebook-sync.ts)):**

| Badge | Tier | Alignment Source |
| --- | --- | --- |
| `Exact SMIL` | Tier 1 | Embedded EPUB3 `.smil` `<par>` audio `clipBegin`/`clipEnd` |
| `Exact Sync` | Tier 2 | Imported `.sync.json` forced-alignment sentence timestamps |
| `Live Match` | Tier 3 | Jaccard Unicode token matching against active `.srt` / live ASR cues |
| `Est. Sync` | Tier 4 | Chapter-relative proportional fallback |

- **Reader Controls:**
  - **`EN` / `हिंदी` Switch:** Appears when both English and Hindi ebook editions are loaded; switches reader text and automatically swaps the audiobook track if dual-language audio is present.
  - **`Aa` Popover:** Adjust font size (`15px – 28px`), toggle `Auto-Scroll On/Off`, or load `+ Book` / `+ Sync`.
  - **Tap-to-Seek:** Tapping any sentence seeks playback directly to that sentence.
  - **Jump to Audio:** Floating re-sync button appears automatically if you manually scroll away from the active sentence.
  - **Compact Bottom Audio Bar:** Live timecode, Rewind, Play/Pause, Forward, and **Bookmark current sentence** (auto-fills page/chapter and sentence excerpt).

---

## 9. Subtitles, On-Device AI & Model Manager

### Live Transcript, 1-Tap Auto-CC & Ask Book — [`SubtitlesAiSheet.tsx`](../../apps/web/src/features/sheets/SubtitlesAiSheet.tsx) & [`LiveCaptionBand.tsx`](../../apps/web/src/features/player/LiveCaptionBand.tsx)

- **1-Tap Smart Auto-CC (from `NowPlayingView` `CC` pill):**
  - Checks cached native `.srt` first for instant display.
  - Selects a ready language-aware on-device ASR pack (`indic-conformer-hi` for Hindi / `whisper-base-en-hi` for English), or displays a 1-tap speech pack download card right inside the player when no model is installed yet.
  - Automatically downloads the current **cloud chapter** if it is not yet cached locally, then streams live lookahead captions directly inside `LiveCaptionBand` with inline `[ −0.25s | 0s | +0.25s | ✓ ]` sync nudge controls and chapter-switch auto-resume.
- **Live Transcript (`.srt`) Tab:**
  - Import external `.srt` / `.vtt` subtitle files (up to 5 MB), or restore natively cached `.srt` tracks automatically.
  - **On-Device Lookahead ASR (`Generate +90s`):** Runs `sherpa-onnx` `v2.0.4` + Silero VAD locally on Android (`EN+HI`, `हिंदी`, `Small`, `Hinglish`), caching generated `.srt` files permanently on device. Includes a per-book **`Spoken Audio: हिंदी | EN | Auto`** language lock (prevents Whisper from auto-detecting Urdu/Cyrillic on Hindi audio), a cross-script hallucination filter, automatic `replaceExisting` when switching languages, and a 2-step **`Clear`** button to wipe cached cues cleanly.
  - **Chapter Batch (`15m · Charging`):** Enqueues a WorkManager job (`OvernightSrtWorker`) to pre-generate up to 15 minutes of chapter subtitles while charging.
  - Search subtitles across English, Devanagari Hindi, and Hinglish, tap any cue to seek, or tap **Save** to turn a cue into a quoted bookmark.
- **Ask Book (No Spoilers) Tab ([`RagIndexManager.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/ai/RagIndexManager.kt)):**
  - 100% offline SQLite WAL transcript index (`transcript_cues`).
  - **Hard Spoiler Guard:** Every query enforces `(chapter_index < maxChapterIndex OR (chapter_index = maxChapterIndex AND end_ms <= maxPositionMs))` so future chapters and unplayed timestamps can never leak. (Browser sessions enforce the equivalent `endMs <= positionMs` filter.)

### AI Model Pack Manager — [`ModelPacksSheet.tsx`](../../apps/web/src/features/sheets/ModelPacksSheet.tsx) & [`ModelPackCatalog.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/ai/ModelPackCatalog.kt)

Zero model weights are bundled in the APK. All 7 packs download on-demand into app-private storage with **SHA-256 verification** and resumable progress:

| Pack ID | Name | Script / Role | Size | Quant / License |
| --- | --- | --- | --- | --- |
| `gtcrn-denoise` | GTCRN Speech Denoiser (Light) | `denoise` | `0.5 MB` | ONNX · Apache-2.0 |
| `dpdfnet-denoise` | DPDFNet Speech Enhancer (Studio) | `denoise` | `8.4 MB` | ONNX · Apache-2.0 |
| `silero-vad` | Silero VAD (Speech Segments) | `vad` | `0.6 MB` | ONNX · MIT |
| `whisper-base-en-hi` | Whisper Base (EN + HI) | `en-hi` | `153.2 MB` | INT8 · MIT |
| `indic-conformer-hi` | IndicConformer Hindi (Devanagari) | `hi` | `188.0 MB` | INT8 · MIT |
| `whisper-small-en-hi` | Whisper Small (EN + HI) | `en-hi` | `358.1 MB` | INT8 · MIT *(charging recommended)* |
| `whisper-hinglish-int8` | Whisper Hinglish (Roman HI+EN) | `hinglish` | `1693.4 MB` | INT8 · Apache-2.0 *(charging & 6 GB+ RAM)* |

---

## 10. Notes, Bookmarks, Quote Cards, Clips, Characters & History

- **Margin Vault ([`NotesView.tsx`](../../apps/web/src/features/NotesView.tsx)):** Global search across all bookmark labels/notes/quotes and character glossaries, plus one-tap launchers for **Quote Card**, **Page Match**, **History**, and **Subtitles**.
- **Bookmarks, Quote Card PNG & Audio Clips ([`BookmarkQuoteSheet.tsx`](../../apps/web/src/features/sheets/BookmarkQuoteSheet.tsx)):**
  - **Bookmark Tab:** Embedded `-5s` / `Play` / `+5s` mini-player to fine-tune the exact timestamp, plus English/Hindi title and note fields.
  - **Quote Card Tab:** Live canvas PNG generator (`1:1` square or `9:16` story; `light`, `dark`, or `accent` themes; optional `VibeAudio` watermark).
  - **Audio Clip Tab:** Trims `15s`, `30s`, or `60s` clips directly from local/offline audio via `FFmpegKit` in **`M4A (AAC 96k)`** or **`Opus (64k)`** and opens the Android share sheet via `FileProvider`.
- **Characters Glossary ([`CharactersSheet.tsx`](../../apps/web/src/features/sheets/CharactersSheet.tsx)):** Add character names, role notes, jump to `First heard` timestamp, **import glossaries from other books in a series**, and export `characters.sabp.xml`.
- **History Rescue ([`HistoryRescueSheet.tsx`](../../apps/web/src/features/sheets/HistoryRescueSheet.tsx)):** Rolling 50-event ring buffer recording `play`, `pause`, `seek`, `chapter`, `auto_rewind`, `bookmark`, and `sleep` events with relative timestamps and one-tap **Jump** recovery.
- **Chapters, Files & Page Match ([`ChaptersDocsSheet.tsx`](../../apps/web/src/features/sheets/ChaptersDocsSheet.tsx)):** Chapter search, per-chapter offline download (`VibeDownloader`), finished-file cleanup with **unchecked `"Include bookmarked files"` safety guard**, Physical Book **Page Match** (`Current Page` / `Total Pages` → exact book timestamp), and Companion Docs / Reader launcher.
- **Book Details & Metadata ([`BookDetailsSheet.tsx`](../../apps/web/src/features/sheets/BookDetailsSheet.tsx)):** Manual status & queue controls, **OpenLibrary** metadata preview (`lookupOpenLibraryMetadata`), **iTunes Audiobook** 600×600 cover art search, tag editor + `info.txt` sidecar sync, and per-book `*.sabp.xml` import/export.

---

## 11. Stats & Preferences — [`StatsSettingsView.tsx`](../../apps/web/src/features/StatsSettingsView.tsx)

- **Hero Metrics:** Total **Listened**, **Time Saved** (speed + Skip Silence), and **Finished / Total** count.
- **Listening Cadence:** 7-day bar chart + interactive **35-day listening heatmap** (tap any day tile for exact minutes) + sync status badge (`Synced`, `Pending`, `Sync Error`, `Local Only`).
- **Appearance & Ergonomics:** Theme switcher (`Auto`, `Paper`, `Charcoal`, `AMOLED`), `Lock Portrait Orientation`, `Ambient Glow & Shadows`.
- **Local SAF Storage:** Mounted folder & local book counts, `Rescan` & `Add` buttons, `Auto-delete finished chapters`, Offline cache target (`1G` / `2G` / `4G` / `8G`), and **Create `.nomedia` in Root Folders** (hides audiobook covers/audio from Android Gallery).
- **Cloud Sync (Optional — `packages/sync-api`):** Pair any public HTTPS Cloudflare Worker URL + passkey to sync progress, bookmarks, characters, and listening sessions to Cloudflare D1 (`vibeaudio_v2_db`), or export/import full portable JSON backups (up to 10 MB; preserves per-book `asrPrefsMap` language locks while scrubbing server secrets).

---

## 12. Power Tools & Android Ecosystem

Accessed from **You → Power Hub** ([`PowerToolsSheet.tsx`](../../apps/web/src/features/sheets/PowerToolsSheet.tsx)), [`Media3AudioService.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/Media3AudioService.kt), and [`VibeAudioWidgets.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/widget/VibeAudioWidgets.kt).

### Media & Storage Tools

| Tool | Capabilities & Safety Guards |
| --- | --- |
| **MP3 → Opus Converter** ([`OpusBatchWorker.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/tools/OpusBatchWorker.kt)) | Batch converts SAF folders via `ffmpeg-kit-audio:8.1.7` (`24`, `32`, or `48 kbps`), optional `Keep original MP3s`, battery guard (`Pause < 20–50%` when unplugged), and strict duration delta (`≤ 3%`) + output probe before deleting originals |
| **USB / External Drive Backup** ([`UsbBackupWorker.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/tools/UsbBackupWorker.kt)) | Incremental SAF-to-SAF mirror into `VibeAudioBackup/` with nested-tree collision guard, `±2s` FAT32/exFAT timestamp tolerance, `.va_part` atomic writes, and scrubbed `vibeaudio-backup.json` |
| **In-App Audio Tag Editor** ([`AudioTagEditor.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/tools/AudioTagEditor.kt)) | Writes `title`, `author`, `narrator`, `series`, and `comment` directly to local files using `FFmpegKit` (`-c copy -map_chapters 0`) for `.m4b`/`.m4a`/`.opus`/`.ogg` and `jaudiotagger-android:2.3.14` for `.mp3`/`.flac` |
| **SABP XML Migration** | Import and export `bookmarks.sabp.xml` and `characters.sabp.xml` cleanly across Smart AudioBook Player and VibeAudio |

### Self-Hosted Servers & LAN Cast

- **Self-Hosted Servers:** Add and browse **Audiobookshelf** (libraries, track streaming, and progress push), **OPDS 1.2 / 2.0** feeds (streaming audio links), and **WebDAV** storage (directory browsing + pushing portable JSON backups & bookmarks XML). Supports optional **Allow local LAN HTTP**; credentials are stored locally and excluded from backups.
- **LAN / VLC Stream Server ([`LocalCastHttpServer.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/tools/LocalCastHttpServer.kt)):** Powered by `NanoHTTPD 2.3.1` with a cryptographically random session token, RFC 9110 `HTTP 206` byte-range streaming for VLC/TVs/browsers, RFC1918/loopback client guard, and automatic **30-minute idle shutdown**.

### Android Auto, Headset Multi-Press, Tasker & Home Widgets

- **Android Auto (`MediaLibraryService`):** Exposes a browsable library tree (`Started Books`, `New Books`, `Finished Books`), voice/text search (`MEDIA_PLAY_FROM_SEARCH`), playback resumption (`onPlaybackResumption`), and caller allowlist validation (`allowed_media_browser_callers.xml`).
- **Wired & Bluetooth Headset Multi-Press:** Independent actions for **Double Press (`2×`)**, **Triple Press (`3×`)**, and **Quadruple Press (`4×`)** (`420ms` debounce with wake-lock & tactile chime), plus **Swap BT Prev / Next Buttons** (`KEYCODE_MEDIA_NEXT` / `KEYCODE_MEDIA_PREVIOUS`).
- **14 Exported Tasker / MacroDroid Intents** (`com.vibeaudio.app/.Media3AudioService`):
  - `ACTION_PLAY_PAUSE`, `ACTION_PLAY`, `ACTION_PAUSE`, `ACTION_REW_SMALL`, `ACTION_REW_BIG`, `ACTION_FWD_SMALL`, `ACTION_FWD_BIG`, `ACTION_PREV_CHAPTER`, `ACTION_NEXT_CHAPTER`, `ACTION_ADD_BOOKMARK`, `ACTION_SLEEP_ON`, `ACTION_SLEEP_OFF`, `ACTION_TOGGLE_SPEED`, `ACTION_EXIT` *(Note: `ACTION_EXIT` fails closed unless a `tasker_token` is configured)*.
- **3 Android Home-Screen Widgets (`VibeAudioWidgets.kt`):**

| Widget | Label | Min Size | Controls & Display |
| --- | --- | --- | --- |
| `VibeAudioWidgetCompact` | `VibeAudio Compact` | `180dp × 60dp` | Cover thumbnail, title, remaining/chapter text, Play/Pause |
| `VibeAudioWidgetWide` | `VibeAudio Player` | `280dp × 84dp` | Cover thumbnail, title, author · chapter, time left, progress bar, Rewind, Play/Pause, Forward |
| `VibeAudioWidgetMicro` | `VibeAudio Micro` | `56dp × 56dp` (`1×1`) | Circular progress arc (`#E89B54`) + Play/Pause toggle |

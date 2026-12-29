# VibeAudio v4 — Final Master UI/UX & Frontend Audit

> **Target:** `com.vibeaudio.app` (`v4.0.2`, commit `200d94a`, branch `feat/v4-prototype`)
> **Audit Inputs:** Live Poco F5 screenshots (**Paper Light**, **Charcoal Dark**, **HyperOS 3 Media Notification**, **Dynamic Island**) + 2 exhaustive read-only subagent audits (`Design System & Typography` + `Buttons, Icons & All 18 Screens`)
> **Mode:** Report-first — **zero app source edits made**.

---

## 1. Executive Visual Scorecard

| Dimension | Grade | Key Verdict |
| --- | --- | --- |
| **Visual Mood & Craft** | **A-** | Warm editorial Paper & Charcoal Dark aesthetic is *gorgeous*; HyperOS 3 notification & Dynamic Island look native & premium. |
| **Color Palette & WCAG AA Contrast** | **C+** | **2 severe Dark/AMOLED hardcoded failures (`1.90:1`, `2.11:1`)** + **13 AA text contrast failures** (`--warning`, `--accent` on soft, Dark/AMOLED `--ink-tertiary`). |
| **Lighting, Glass & Shadows** | **C+** | Solid `--glass-chrome` eliminated leaks, **but** left dead GPU `backdrop-filter` + dead `[data-blur='off']`, missing AMOLED sheen override, double card rim in AMOLED, and abrupt 142px opaque bottom slab. |
| **Typography & Devanagari** | **C** | `Newsreader Variable` lacks real italics & `opsz` (faux-oblique!); **54 `< 11px` tokens**; Devanagari lacks `700` bold, uses Serif inside Sans `--font-ui`, and risks matra clipping at `leading-[1.06–1.16]`. |
| **Icons & Semantic Clarity** | **B-** | Consistent Lucide aesthetic, **but** `Sparkles` (3×), `RotateCcw` (2×), `Download` (2×), `Bookmark` (5×) are overloaded; missing `shrink-0`; **local books hardcode `M4B` badge even for `.mp3`/`.opus`/`.flac`**. |
| **Margins, Padding & Touch Targets** | **C** | `HomeView` hero buttons can overflow at `360dp`; `LibraryView` grid `⋮` is `28×28px`; **20+ buttons/sliders `< 44px`**; horizontal padding & corner radius drift across views; raw native `<select>` arrows. |
| **Functional Button Integrity** | **C** | **6 P0 functional/layout bugs:** cue `Save` pins wrong time, inline `-5s/+5s` bookmark trim doesn't save `positionMs`, `End-of-Book Action` ignores `"Show Library"`/`preserve_dsp`, `HomeView` hero row narrow overflow, `LibraryView` `28px` `⋮`, and orphaned offline `downloadChapter`/`deleteOfflineBook`. |
| **Accessibility** | **C-** | Zero `role="tablist"`/`aria-selected`/`aria-pressed` on segmented controls; missing `<label>`/`aria-label` on inputs/selects; `RulerScrubber` lacks `onKeyDown`; no focus trap/restore in sheets. |

---

## 2. Live Poco F5 Visual Highlights (Verified on `4b973050`)
- **Verified Great:** Paper Light & Charcoal Dark look genuinely flagship; **HyperOS 3 Media Notification** (`Rew / Pause / Fwd / 1:29:37` seekbar) and **Dynamic Island** (cover + live amber EQ bars) work natively; zero bottom/top chrome leaks in `v4.0.2`; `Audio Studio` 6-chip speed row & `PRESETS` header look ultra-clean; `Now Playing` `CC` pill & footer are crisp.
- **Live Visual Bugs Caught:**
  - `dark_04_library_folder.png`: *Philosophy of Hinduism* by Dr. B.R. Ambedkar grouped under **`Fiction`** (catalog data bug).
  - `dark_06_now_playing.png`: **`CHAPTER 1: CHAPTER ONE`** redundant chapter title from catalog.
  - `dark_07_studio_eq.png`: Unchecked `Mono Downmix` toggle track (`#26221F` on `#1C1917`) has almost zero visible contrast.
  - `dark_01_listen.png`: Toast `Theme: Warm Charcoal` cleanly centered; notice `1 FOLDER` vs `On Phone (0)` mismatch.

---

## 3. Exact Color Palette & WCAG AA Contrast Audit

### P0 Hardcoded Failures (Dark & AMOLED)
| Location | Pair | Light | Dark | AMOLED | Exact Fix |
| --- | --- | --- | --- | --- | --- |
| `HardcoverJacket.tsx:81` | `#FAF6EE` on `--success` | **6.23:1** | **1.90:1** (FAIL) | **1.90:1** (FAIL) | Add `--success-ink` (`#FAF6EE` / `#12100F` / `#0C0A08` → **9.25:1+**) |
| `StudioControls.tsx:32` | `#FAF6EE` on `--accent` (toggle thumb) | **5.72:1** | **2.11:1** (FAIL) | **1.92:1** (FAIL) | Use `checked ? 'bg-[var(--accent-ink)]' : 'bg-[var(--ink-primary)]'` (**8.13–9.57:1**) |

### P1 Token Contrast Fixes (`< 4.5:1` AA)
| Theme | Token | Current | Worst Failing Ratio | Recommended Fix |
| --- | --- | --- | --- | --- |
| **Light** | `--warning` | `#9e5a08` | **3.45:1** (`warning-soft` on sunken); **4.47:1** on canvas | **`#7d4505`** (**4.96:1+** everywhere) |
| **Light** | `--accent` | `#a93f10` | **3.95:1** (`accent-soft` on sunken); **4.39:1** on canvas | **`#96370d`** (**4.66–6.84:1**) |
| **Dark** | `--ink-tertiary` | `#91877d` | **3.64:1** (`accent-soft` on elevated); **4.48:1** on sunken | **`#a89d93`** (**4.82–5.25:1+**) |
| **AMOLED** | `--ink-tertiary` | `#968c82` | **4.30:1** (`accent-soft` on elevated) | **`#a1978d`** (**>= 4.5:1**) |
| **All** | Toggle OFF / `--rule-strong` | `1.11–1.64:1` | Unchecked switches & unplayed ticks faint | Add `border border-[var(--rule-strong)]` + raise `--rule-strong` alpha to `0.24–0.28` |

Also: stale `manifest.webmanifest` (`#151312`/`#E2924C`), `DriveModeView` ignores AMOLED `#050505`, dead tokens `--glass-rim-bottom`/`--surface-card`/`--accent-hover`.

---

## 4. Lighting, Gradients, Glass & Shadows
- Dead `backdrop-filter` + `[data-blur='off']` on opaque `--glass-chrome`/`--glass-sheet` (`tokens.css:15-16,75-76,121-122`).
- Missing `[data-theme='amoled'] .liquid-glass::after` override (inherits light `0.16` glare).
- AMOLED `.paper-card` double rim (`inset` shadow + `border`).
- Abrupt `142px` opaque bottom slab (`App.tsx:114-121`) — soften to multi-stop ease-out gradient.
- Permanent `will-change-transform` on `AuroraBackdrop` even when paused/AMOLED.
- `HardcoverJacket` spine crease too wide on `thumb`, overlaps `M4B` badge, ribbon leaves only `3px` above `BookCard` title.

---

## 5. Typography & Devanagari Rendering
- `Newsreader Variable` missing `opsz` + `italic` (`main.tsx:2`).
- `--font-ui` falls back to `Noto Serif Devanagari` (add `@fontsource/noto-sans-devanagari` + `700` bold, import `devanagari-*.css` only).
- Raise clamped Hindi title line-height from `1.06–1.16` → **`1.28–1.35`**.
- **54 `< 11px` tokens** (`9px`, `9.5px`, `10px`, `10.5px`) → standardize integer scale `11/12/13/14/15/16/20/26+`.
- Add `font-mono-num` on speed-swap pill (`StudioControls.tsx:321`).

---

## 6. Icons, Margins, Padding & Touch Targets
- Icon overloads: `Sparkles` (3×), `RotateCcw` (2×), `Download` (2×), `Bookmark` (5×); hardcoded `M4B` badge (`HardcoverJacket.tsx:74`); missing `shrink-0`.
- Padding drift (`px-5` vs `px-4`) & radius drift (`30/26/22/20/18/16/14/10`).
- 5 raw native `<select>`s need custom `<VibeSelect>` (`appearance-none` + `ChevronDown`).
- `StudioEqualizer` SVG curve dots misaligned with slider tracks (`viewBox="0 0 300 72"` at `h-[58px] w-full`).
- `SpeedRuler` `1px` thumb clearance; `AudioStudioSheet:75,246` missing `relative`; `MiniPlayerDock:54` missing `h-full`; `App:132-133` toast `whitespace-nowrap` & overlaps player utility strip.

---

## 7. P0 / P1 Button & Feature Bugs
- **P0:**
  1. `SubtitlesAiSheet.tsx:136`: Cue `Save` uses `s.positionMs` instead of `cue.startMs`.
  2. `BookmarkQuoteSheet.tsx:53,125,135,147`: Inline `-5s/+5s` trim doesn't save `positionMs`.
  3. `AudioStudioSheet.tsx:379-388`: `End-of-Book Action` ignores `"Show Library"` / `autoplay_preserve_dsp`.
  4. `HomeView.tsx:190-217`: Hero action row overflows at `360dp`.
  5. `LibraryView.tsx:265`: Grid `⋮` is `28×28px` and overlaps cover art.
  6. `BookDetailsSheet.tsx`: Zero UI buttons for offline `downloadChapter`/`deleteOfflineBook` or direct **Play**.
- **Top P1s:** `HomeView` quick bookmark / `0d streak` / duplicate hero / skeleton / auto-rewind expire; `LibraryView` `.srt` claim / context menu semantics / folder `onError` / tab unmount state loss; `NotesView` `!currentBook` dead-ends / silent slice truncation; `StatsSettingsView` missing `apiUrl` input / web `Add` fail / unenforced `cacheCapGb` / hardcoded `Local Only` / duplicate JSON backup / hover-only heatmap; `NowPlayingView` hold cleanup / hardcoded `CC · HI` / denoise badge / direct Quote button; `DriveModeView` `Undo` `< 20s` / `Escape` / `AnimatePresence`; `PlayerSheets` `useDragControls`; remaining Gradle/`Phase 2`/`Phase 3`/`FTS5` dev copy across `BookmarkQuoteSheet`, `ChaptersDocsSheet`, `ModelPacksSheet`, `PowerToolsSheet`, `SubtitlesAiSheet`, `AudioStudioSheet`.

---

## 8. Recommended `v4.0.3` Final Polish Order
1. Fix all 6 P0 functional/layout bugs.
2. Fix Dark/AMOLED WCAG contrast failures, toggle border, and dead blur/sheen/border.
3. Upgrade fonts (`Newsreader` italic/opsz + `Noto Sans Devanagari` + `700` + `11px` floor), icon taxonomy, dynamic format badge, `<VibeSelect>`, and `VibeToggle`.
4. Fix `>= 44px` hit areas, `StudioEqualizer` dot alignment, `RulerScrubber` keyboard, toast positioning, `PlayerSheets` `useDragControls`, tab state persistence, and scrub every remaining dev string.

# VibeAudio v4 — Master Product Feature & Tech Stack Blueprint

> **Document ID:** `BP-VIBE-004` | **Status:** Planning Spec (Ready for UI Prototyping & Implementation)
> **Goal:** Make **VibeAudio** strictly better than **Smart AudioBook Player (SABP)**, **Listen Audiobook Player**, **Voice**, **Overcast**, **Pocket Casts**, **Prologue**, **Audible**, and **Spotify Audiobooks** — uniting **Atelier Editorial × Optical Liquid Glass** craft with bulletproof offline audio DSP, live on-device **Hindi / English / Hinglish** subtitles (Poco F5), and spoiler-free AI features.
>
> **Companion Specs:**
> - **UI Prototype Maker Brief:** [VibeAudio-v4-UI-Prototype-Maker-Brief.md](../design/VibeAudio-v4-UI-Prototype-Maker-Brief.md) *(hand this to designer / Stitch / frontend agent)*
> - **Research Hub:** [docs/research/README.md](../research/README.md) ([SABP 6-Doc Spec](../research/sabp/README.md) · [Poco F5 Live ASR](../research/vibeaudio-libs-and-poco-f5-live-asr-research.md) · [Global 21-App Benchmark](../research/global-audiobook-apps-and-github-ecosystem-2026.md))

---

## 1. Current VibeAudio Baseline (What Already Exists)

Directly inspected in workspace:
- **Frontend (`apps/web`):** React `19`, TypeScript `5.7`, Vite `6`, Tailwind CSS `v4`, Framer Motion `11`, Zustand `5`, Dexie `4` (IndexedDB), Lucide icons, `mp4box`, `music-metadata`, Capacitor `6.2`.
  - Existing design tokens: [tokens.css](../../apps/web/src/design-system/tokens.css) (**Atelier Editorial × Optical Liquid Glass**: warm cream `#efeae0` canvas, `#f8f4ec` elevated paper, `#1c1814` ink, `#c24e19` terracotta accent; dark `#12100f` / `#1c1917` / `#e89b54` amber; `Newsreader Variable` + `Inter Variable` + `JetBrains Mono Variable`; 3D Hardcover Jackets; Aurora Mesh).
  - Existing views: `HomeView`, `LibraryView`, `NowPlayingView`, `DriveModeView`, `OnDeviceView`, `PlayerSheets`, `StatsSettingsView`.
- **Android Native (`apps/android`):** Kotlin, Java `17`, **Jetpack Media3 `1.4.1`** (`media3-exoplayer`, `media3-session`, `media3-common`), `documentfile:1.0.1`, `okhttp:4.12.0`, `kotlinx-coroutines-android:1.8.1`, `VibeAudioWidget`.
  - Existing classes: [Media3AudioService.kt](../../apps/android/app/src/main/java/com/vibeaudio/app/Media3AudioService.kt), [Media3AudioPlugin.kt](../../apps/android/app/src/main/java/com/vibeaudio/app/Media3AudioPlugin.kt), [AudioDspManager.kt](../../apps/android/app/src/main/java/com/vibeaudio/app/AudioDspManager.kt), [ShakeDetector.kt](../../apps/android/app/src/main/java/com/vibeaudio/app/ShakeDetector.kt), `SafLibraryPlugin.kt`, `VibeDownloaderPlugin.kt`.

---

## 2. Target System Architecture

```mermaid
flowchart TB
    subgraph UI["Presentation Layer (apps/web — React 19 + Liquid Glass UI)"]
        Views["Screens: Home, Library, Now Playing, Drive Mode, Stats, Settings"]
        Sheets["Sheets: Audio Lab, Sleep/Gestures, Bookmarks/Quotes, Subtitles/AI, Characters, History, Chapters/Docs, Book Details"]
        Store["Zustand Store + Dexie IndexedDB\n(Book states, queue, presets, history, RAG cache, SRT cache)"]
    end

    subgraph Bridge["Capacitor 6.2 Plugin Bridge"]
        M3Plugin["Media3AudioPlugin\n(playback, DSP, sensors, history, Tasker, Cast)"]
        AIPlugin["VibeAiPlugin (New)\n(Model manager, Lookahead ASR, Silero VAD, Local RAG)"]
        ToolPlugin["VibeToolsPlugin (New)\n(MP3->Opus, Audio Clip Export, Tag Editor, USB Backup)"]
        SafPlugin["SafLibraryPlugin\n(SAF folders, .nomedia, fingerprinting, sidecar XML/JSON)"]
    end

    subgraph Native["Android Native Core (apps/android — Kotlin / C++ JNI)"]
        M3Svc["Media3AudioService (Media3 1.8+)\n(MediaLibraryService for Android Auto + Scrubbing Mode)"]
        DSP["Audio Pipeline\n(DynamicsProcessing + Equalizer + Mono/Balance/Pitch + Anti-BT-Clipping + AudioProcessor)"]
        ASR["sherpa-onnx / whisper.cpp Runtime\n(Lookahead +15-30s -> .srt + Silero VAD + GTCRN/DeepFilterNet3)"]
        RAG["SQLite FTS5 + sqlite-vec (or ObjectBox)\n(Chunks <= currentPositionMs, Zero Spoilers)"]
        FFmpeg["dev.ffmpegkit-maintained:8.1.7\n(MP3->Opus 32k, 15-60s Clip Export)"]
        Cast["NanoHTTPD / media3-cast\n(DSP-preserving Cast & Local Stream)"]
        Widgets["Jetpack Glance Widgets\n(Micro / Small / Large)"]
    end

    subgraph External["Optional External / Sync Ecosystem"]
        Meta["Metadata Chain\n(Audnexus -> Hardcover GraphQL -> OpenLibrary)"]
        Sync["Sync Connectors\n(Audiobookshelf, OPDS, WebDAV/Syncthing, Cloudflare R2)"]
        Auto["Android Auto / Wear OS / Tasker Intents / Headset Multi-Press"]
    end

    UI <--> Bridge
    M3Plugin <--> M3Svc
    M3Svc --> DSP
    M3Svc --> Cast
    M3Svc <--> Auto
    AIPlugin <--> ASR
    AIPlugin <--> RAG
    ToolPlugin <--> FFmpeg
    SafPlugin <--> Store
    UI <--> Sync
    UI <--> Meta
    M3Svc --> Widgets
```

---

## 3. Master Feature → Exact Tech & Library Matrix ("Konsa Kiske Liye")

> **Golden Rule:** Keep **Jetpack Media3 (`ExoPlayer`)** as the core engine (do NOT rip SABP's closed-source APK or assets). Every single library below is **open-source / official Maven / HuggingFace verified**.

### Pillar 1 — Core Playback & Bulletproof Resilience
| Feature | Origin / Benchmark | Exact Tech / Library | Where It Lives | Phase |
| --- | --- | --- | --- | --- |
| Hardware-accelerated playback (23+ formats incl. MP3/M4B/Opus/FLAC/ALAC/OGG/WebM/WavPack) | SABP, Voice | **`androidx.media3:media3-exoplayer` (`1.8+`)** (+ `decoder-ffmpeg` if exotic codecs needed) | `Media3AudioService.kt` | P1 |
| Silky drag-scrubbing & instant metadata/duration probes | Media3 `1.8.0` | **`setScrubbingModeEnabled(true)`** + **`AutoCloseable MetadataRetriever`** | `Media3AudioService.kt` | P1 |
| **Dynamic Auto-Rewind** (2s–30s scaled by pause duration) | SABP, Voice, Tome | Pure Kotlin pause-timestamp calculator inside `Media3AudioService.kt` | Android Native | P1 |
| **Playback History Rescue Log** (last 50 play/pause/seek/chapter events) | SABP (`history.dat`) | Dexie ring buffer + Kotlin event emitter (`historyEvent`) | Native + Web Sheet | P1 |
| **Dual Seek Increments** (Small/Big + Long-Press very big jump) | SABP | Configurable increments in `Media3AudioPlugin` + React touch hold | Native + Web | P1 |
| **Button Lock Mode** (hides seek controls, Play/Pause only) | SABP | React UI state in `NowPlayingView.tsx` | Web UI | P1 |
| **Skip Intro / Outro** (per-book start/end trim) | SABP | `Media3AudioService` boundary guard + per-book Dexie field | Native + Web | P1 |
| **A-B / Repeat File & Repeat Book** (`2×–5×, ∞`) | SABP | Media3 `repeatMode` + loop counter in `Media3AudioService` | Native + Web | P1 |
| **End-of-Book Actions** (Queue next / Auto-start / Preserve EQ+Speed+Vol) | SABP | Queue state machine in `useVibeStore.ts` + `Media3AudioService` | Native + Web | P1 |
| **Call/Message Focus Hygiene & Watchdogs** (`forceStop`, `forceExit`, auto-play on headset connect) | SABP | Media3 AudioFocus + `BroadcastReceiver` (`ACTION_HEADSET_PLUG`, `BECOMING_NOISY`) + coroutine timer | Native | P1 |
| **File-Rename-Proof Progress Fingerprinting** | Tome | SHA-256 of first 64 KB + file duration + size (`SafLibraryPlugin.kt`) | Native + Dexie | P1 |

### Pillar 2 — Studio-Grade Audio DSP & Bluetooth Survival
| Feature | Origin / Benchmark | Exact Tech / Library | Where It Lives | Phase |
| --- | --- | --- | --- | --- |
| **Per-Book Speed + One-Tap Speed Toggle** (`0.5×–3.0×`, chips `1.0–2.0×`) | SABP | Media3 `PlaybackParameters` (+ optional **`breakfastquay/rubberband`** NDK `AudioProcessor` for studio `2×–3×` quality!) | Native + Web | P1 (P3 RubberBand) |
| **Independent Pitch Shift** | SABP, Listen AP | `PlaybackParameters(speed, pitch)` (already supported in Media3!) | `Media3AudioPlugin.kt` | P1 |
| **Overcast-Style *Smart Speed*** (proportional pause compression) | Overcast, Pocket Casts | Media3 `SilenceSkippingAudioProcessor` (P1) → **Silero VAD** adaptive pause compressor (P2) | Native `AudioProcessor` | P1/P2 |
| **Voice Boost 2** (dynamic compression + loudness leveling, zero clipping!) | Overcast, Pocket Casts | Android **`android.media.audiofx.DynamicsProcessing`** (API 28+ built-in!) + `LoudnessEnhancer` | `AudioDspManager.kt` | P1 |
| **5-Band EQ (`±15 dB`) + Load/Save Presets + Mono + L/R Balance** | SABP | `AudioDspManager.kt` (`Equalizer` + custom PCM `BaseAudioProcessor` for Mono/Balance) + Dexie presets | Native + Web | P1 |
| **Neural Speech Denoising** (beats SABP's RNNoise!) | SABP (`RNNoise`) upgraded | **`soniqo/DeepFilterNet3-ONNX` (8.2 MB, MIT)** or **`GTCRN` inside `k2-fsa/sherpa-onnx`** (fallback: `xiph/rnnoise` BSD-3) | Custom Media3 `BaseAudioProcessor` | P2 |
| **Prevent Bluetooth Word Clipping** | SABP (`background_noise.wav`) | Procedural ultra-low-level pink/white noise generator (no ripped assets!) mixed softly when BT output active | Native `AudioProcessor` | P1 |

### Pillar 3 — Sleep Timer, Sensors & Tactile Audio Cues
| Feature | Origin / Benchmark | Exact Tech / Library | Where It Lives | Phase |
| --- | --- | --- | --- | --- |
| **Sleep Timer Presets** (`5–90m` + End of Chapter + Custom) | SABP, Voice | Coroutine timer + chapter-end hook in `Media3AudioService.kt` | Native + Web | P1 |
| **Sleep Timer Schedule** (auto-arm by time of day) & **Android Auto Auto-Off** | SABP | `AlarmManager` / `WorkManager` + `CarConnection` API | Native | P2 |
| **Shake-to-Reset Sleep Timer** (configurable force & fadeout-only window) | SABP (`k6.smali`) | Upgrade existing **`ShakeDetector.kt`** with `sensitivityG` param & active window | `ShakeDetector.kt` | P1 |
| **Flip Face-Down to Pause / Tilt Left-Right Actions** | SABP (`i6.smali`) | New **`OrientationGestureDetector.kt`** (`Sensor.TYPE_ACCELEROMETER`, configurable L/R actions) | Native | P1 |
| **Tactile Audio Cues** (fadeout start, shake reset confirm, 2×/3×/4× headset chime) | SABP | Generate clean open `.ogg` / sine chimes via `ToneGenerator` or CC0 assets in `apps/android/app/src/main/res/raw/` | Native | P1 |

### Pillar 4 — Live Subtitles (Hindi / English / Hinglish) & Spoiler-Free AI
| Feature | Origin / Benchmark | Exact Tech / HuggingFace Model | Where It Lives | Phase |
| --- | --- | --- | --- | --- |
| **Unified On-Device AI Audio Runtime** | Research Pick | **`k2-fsa/sherpa-onnx`** (Android AAR — ASR + **Silero VAD** + **GTCRN** in 1 runtime!) + optional **`ggerganov/whisper.cpp`** for GGUF/GGML Hinglish | `VibeAiPlugin.kt` | P2 |
| **Lookahead Subtitle Engine (`+15–30s` ahead) + Permanent `.srt` Cache** | VibeAudio Innovation | Background `MediaExtractor`/`MediaCodec` PCM decode → Silero VAD chunks → ASR → cue ring buffer + write `<book>.srt` (0% CPU on re-listen!) | Native + Web | P2 |
| **Downloadable Model Pack — English + Hindi (Balanced)** | HF Verified | **`csukuangfj/sherpa-onnx-whisper-base`** (**152.4 MB** INT8) or **`small`** (**357.3 MB** INT8) | On-demand download | P2 |
| **Downloadable Model Pack — Pure Hindi (Devanagari)** | HF Verified | **`meetsync/indic-conformer-onnx-sherpa`** (**187.9 MB** INT8, MIT) or **`OpenVoiceOS.../ai4bharat-indicconformer-hi-onnx`** (**131.3 MB**) | On-demand download | P2 |
| **Downloadable Model Pack — Hinglish (Roman Script)** | HF Verified | **`strangelab/Whisper-Hindi2Hinglish-Swift-GGUF`** (**81.0 MB** Q8_0) · **`Hirecentive-D3l/...Swift-ONNX`** (**97.8 MB**) · **`voquill/...apex-ggml`** (**595.2 MB** Q5_1) | On-demand download | P2 |
| **Heavy Overnight Hindi `.srt` Pre-Generator (Charging only)** | HF Verified | **`JoaoZaokk/whisper-large-v3-vaani-hindi-ggml`** (**848.1 MB** Q4_0 / **1,031 MB** Q5_0) | Background Worker | P3 |
| **Poco F5 Execution Backend** | Hardware Verified | **CPU INT8 (`numThreads = 4`)** default (RTF `~0.05–0.35`); optional **Vulkan** / **Qualcomm QNN HTP v69** (`libQnnHtpV69Skel.so`) Phase 3 toggle | Native | P2/P3 |
| **External `.srt` Subtitle Import & Search** | SABP (`SubtitlesActivity`) | Pure TS/Kotlin `.srt` parser + synced overlay (`NowPlayingView` + full searchable sheet) | Web + Native | P1 |
| **Spoiler-Free AI Companion** (*"Who is this character?"*, *"Recap last 30 min"*, Semantic Quote Search) | Whisper + RAG | **Hybrid Search: SQLite `FTS5` + `asg017/sqlite-vec`** (or **`objectbox/objectbox-java`**) strictly filtered `chunkEndMs <= currentPositionMs` + optional LLM (local `llama.cpp` or user-supplied API key) | Native + Web Sheet | P2/P3 |
| **Auto Chapter Splitter for Untagged Books** | GitHub | Pattern from **`dxcore35/Whisper-Audiobook-Splitter`** (detect spoken *"Chapter N"* in transcript) | Optional Tool | P3 |

### Pillar 5 — Story, Study, Clips & Sharing Tools
| Feature | Origin / Benchmark | Exact Tech / Library | Where It Lives | Phase |
| --- | --- | --- | --- | --- |
| **Bookmarks w/ Inline Mini-Player** (`-5s / Play / +5s / timestamp`) + Voice/Text Notes | SABP (`dialog_bookmark_edit`) | Dexie + `Media3AudioPlugin` preview seek/play hook + `bookmarks.sabp.xml`-compatible export | Web Sheet + Native | P1 |
| **Characters Glossary + Series Import** | SABP (`CharactersActivity`) | Dexie table + XML/JSON import/export across Finished/Series books | Web Sheet | P1 |
| **Audio Clip Export (`15–60s` `.m4a` / `.opus`)** | Listen Audiobook Player | **`dev.ffmpegkit-maintained:ffmpeg-kit-full:8.1.7`** stream trim + Android share intent | `VibeToolsPlugin.kt` | P2 |
| **Branded Quote Share Card Generator** | Storytel | HTML5 Canvas renderer in `apps/web` (book cover palette + Newsreader serif quote + author/chapter + watermark toggle) → PNG share | Web UI | P2 |
| **Physical Book *Page Match*** | Spotify Audiobooks | Linear/proportional page→timestamp mapping modal (+ optional camera ISBN scan) | Web Modal | P3 |
| **Companion `.pdf` & `.epub` Toggle** (*Read & Listen*) | SABP (`.pdf`), Storytel, Audible | Remember `lastOpenedDoc`, embedded viewer or intent launcher; EPUB reader sync (future P3) | Web + SAF | P2/P3 |

### Pillar 6 — Library, Formats, Metadata & Transcoding
| Feature | Origin / Benchmark | Exact Tech / Library | Where It Lives | Phase |
| --- | --- | --- | --- | --- |
| **3-State Lifecycle (`New` / `Started` / `Finished`) + Book Queue + Started Drawer** | SABP | Zustand + Dexie + `LibraryView.tsx` | Web UI | P1 |
| **Flat vs. Folder View + Merge Multi-Disc Folders (`CD1/CD2/CD3`) + `.nomedia` + Quick Edge Scroll** | SABP | `SafLibraryPlugin.kt` + `LibraryView.tsx` | Native + Web | P1 |
| **Multi-Source Chapter Parsers** (`M4B`, `MP3` ID3, **OverDrive MediaMarkers**, **Libby `openbook.json`/`libby.txt`**, `.cue`, `OGG`/`Opus`) | SABP (`w3.smali`, `g7.smali`) | Extend `apps/web/src/domain/chapter-parser.ts` + **`taglib/taglib`** or **`jaudiotagger`** / **`mp3agic`** | Web + Native | P1/P2 |
| **Metadata Enrichment Chain** (Narrator, Series Order, High-Res Cover, Chapters, Description) | Audiobookshelf, Sirin | **`Audnexus API` → `Hardcover GraphQL API` → `OpenLibrary REST API`** (optional Cloudflare Worker edge cache!) | Web / Edge API | P2 |
| **In-App Metadata / Tag & Cover Editor** + Web Cover Search | Sirin, SABP | **`jaudiotagger`** (Java/Kotlin, zero NDK!) + custom editor sheet | Native + Web | P3 |
| **Built-in MP3 → 32 kbps Opus Converter** (keeps `.mp3` extension option, battery guard `20–80%`, `Saved Space` counter) | SABP (`e1`/`a6`) | **`dev.ffmpegkit-maintained:ffmpeg-kit-full:8.1.7`** (`-c:a libopus -b:a 32k -vbr on`) inside foreground `WorkManager` | `VibeToolsPlugin.kt` | P3 |
| **Safe Delete Finished Files** (unchecked *"Delete bookmarked files"* guard) | SABP | `SafLibraryPlugin.kt` + confirm sheet | Native + Web | P1 |

### Pillar 7 — Analytics, Privacy & Data Ownership
| Feature | Origin / Benchmark | Exact Tech / Library | Where It Lives | Phase |
| --- | --- | --- | --- | --- |
| **Listening Stats & *Time Saved*** (total hrs, minutes saved via speed + Smart Speed, monthly chart, streak heatmap) | Pocket Casts, AntennaPod, KOReader | Dexie session logs (local-first, never uploaded unless user enables sync) + SVG heatmap in `StatsSettingsView.tsx` | Web UI | P1 |
| **Portable Sidecar Export/Import** (`bookmarks`, `characters`, `stats`, `position`) | SABP (`*.sabp.xml`), KOReader | Open JSON + **SABP XML import/export compatibility** (switch seamlessly from SABP!) | `SafLibraryPlugin.kt` | P2 |
| **USB Drive / External Folder Incremental Backup** | SABP (`b.smali`) | `SafLibraryPlugin.kt` SAF tree diff + safety folder-name check | Native | P3 |

### Pillar 8 — Sync, Ecosystem, Car, Cast & Automation
| Feature | Origin / Benchmark | Exact Tech / Library | Where It Lives | Phase |
| --- | --- | --- | --- | --- |
| **Multi-Source Sync** (VibeAudio Cloud/R2 + **Audiobookshelf** + **OPDS** + **WebDAV/Syncthing**) | Absorb, Tome, KOReader | Modular connector adapters in `apps/web/src/adapters/` + WebSocket progress sync | Web + Edge | P3 |
| **Android Auto + Voice Search (`MEDIA_PLAY_FROM_SEARCH`)** | SABP, Voice, Absorb | Upgrade `Media3AudioService` → **`MediaLibraryService`** + `automotive_app_desc.xml` | Native | P2 |
| **Google Cast (DSP-Preserving!)** | SABP (`NanoHTTPD`) | **`androidx.media3:media3-cast`** (raw files) + optional **`org.nanohttpd:nanohttpd`** PCM WAV tap when EQ/Denoise/Speed active! | Native | P3 |
| **13+ Exported Tasker / MacroDroid Service Intents** | SABP | Exported intent actions on `Media3AudioService` (Play/Pause, Rew/FF Small/Big, Prev/Next, Bookmark, Sleep On/Off, Toggle Speed, Exit) | Native | P2 |
| **Wired (2×/3×/4×) & Bluetooth Headset Remapping + Wear OS fix** | SABP | `MediaSession.Callback` multi-click debouncer + confirmation chimes | Native | P2 |
| **3 Home-Screen Widgets** (Micro `1×1`, Small `4×1`, Large `4×2` w/ cover & progress) | SABP, Voice | Upgrade `VibeAudioWidget` using **`androidx.glance`** (Compose-declarative!) | Native | P2 |
| **Drive Mode & AMOLED Car Wake Lock** | Audible, SABP | Existing `DriveModeView.tsx` + `FLAG_KEEP_SCREEN_ON` when charging | Web + Native | P1 |

### Pillar 9 — Visual Craft & UI Ergonomics
| Feature | Origin / Benchmark | Exact Tech / Library | Where It Lives | Phase |
| --- | --- | --- | --- | --- |
| **Dynamic Cover-Art Palette + Aurora Mesh + 3D Hardcover Jackets** | Prologue, Tome, VibeAudio v3 | Existing `cover-palette.ts` + `HardcoverJacket.tsx` + `AuroraBackdrop.tsx` (`chrisbanes/haze` / `MaterialKolor` if native screens added) | Web UI | Existing |
| **`Chapter vs. Book` Time-Remaining Tap Toggle** | BookPlayer | Tap progress time readout on Now Playing / Mini Player / Drive Mode / Widgets | Web + Native | P1 |
| **Interactive Waveform Scrubber w/ Bookmark & Chapter Pins** | Prologue, `compose-audiowaveform` | `RulerScrubber.tsx` upgraded with amplitude peaks (from **`Amplituda`** or Web Audio decode) + pin markers | Native + Web | P2 |
| **Themes:** Warm Cream (Light), Warm Charcoal (Dark), **True AMOLED Black** (optional no-blur battery mode) | SABP + VibeAudio v3 | Add `[data-theme='amoled']` token block to [tokens.css](../../apps/web/src/design-system/tokens.css) | Web UI | P1 |
| **Progress Display Formats** (`Time`, `Left`, `%`, `Time + %`, `Files`, `Hidden`) | SABP | Formatter utility + Settings selector | Web UI | P1 |

---

## 4. Capacitor Bridge Contract Extensions (`Media3Audio` + `VibeAi` + `VibeTools`)

To keep `apps/web` clean and decoupled, all native features expose concise typed contracts:

| Plugin | New Methods | New Events |
| --- | --- | --- |
| **`Media3Audio`** *(extend existing [Media3AudioPlugin.kt](../../apps/android/app/src/main/java/com/vibeaudio/app/Media3AudioPlugin.kt))* | `setDspConfig({bands, boostDb, voiceBoost, mono, balance, pitch, denoiseMode, antiBtClip})`, `setAutoRewindConfig({enabled, maxSec})`, `setGestureConfig({shakeSensitivityG, shakeWindow, flipToPause, tiltLeftAction, tiltRightAction})`, `setSleepSchedule({enabled, startHHMM, endHHMM, offInAuto})`, `setSeekIncrements({smallBack, bigBack, smallFwd, bigFwd})`, `setHeadsetMap({doubleTap, tripleTap, quadTap, btSwap})`, `previewSeek({deltaMs})`, `setKeepScreenOnWhileCharging(bool)` | `historyEvent`, `gestureTriggered`, `sleepFadeoutStarted`, `sleepReset`, `autoRewindApplied`, `headsetMultiPress` |
| **`VibeAi`** *(new)* | `listModelPacks()`, `downloadModelPack(id)`, `deleteModelPack(id)`, `startLookaheadSubtitles({fileUri, lang, modelId, lookaheadSec})`, `stopLookaheadSubtitles()`, `generateFullSrt({fileUri, modelId})`, `indexTranscriptForRag(bookId, srtPath)`, `querySpoilerFreeRag({bookId, maxPositionMs, query, mode})` | `modelDownloadProgress`, `subtitleCueReady`, `srtGenerationProgress` |
| **`VibeTools`** *(new)* | `exportAudioClip({fileUri, startMs, endMs, format})`, `convertMp3ToOpus({folderUri, bitrateKbps, keepExtension, minBatteryPct})`, `editAudioTags({fileUri, tags, coverUri})`, `runUsbBackup({rootUri, targetUri})` | `conversionProgress`, `backupProgress` |
| **`SafLibrary`** *(extend existing)* | `fingerprintFile(uri)`, `createNoMedia(rootUri)`, `exportSabpXml(bookId)`, `importSabpXml(folderUri)`, `deleteFinishedFiles({uris, includeBookmarked})` | `scanProgress` |

---

## 5. Phased Implementation Roadmap

1. **Phase 1 — Beat SABP's Core Feel (1–2 Weeks):**
   - Bump Media3 `1.4.1 → 1.8+` (`ScrubbingMode`, `MetadataRetriever`), add `DynamicsProcessing` Voice Boost, Mono/Balance/Pitch, BT Anti-Clipping, Dynamic Auto-Rewind, History Rescue Log, Flip/Tilt sensors, Sleep Fadeout/Reset chimes, Skip Intro/Outro, Repeat File/Book, Bookmark inline mini-player, Characters Glossary + Series Import, Time-Saved Stats, `Chapter vs. Book` toggle, AMOLED theme, `.srt` reader, File fingerprinting.
2. **Phase 2 — AI Subtitles, Denoise & Shareability (2–3 Weeks):**
   - Integrate `k2-fsa/sherpa-onnx` (**Hindi/English/Hinglish lookahead live `.srt` + Silero VAD Smart Speed + GTCRN/DeepFilterNet3-ONNX**), Spoiler-Free Hybrid RAG (`FTS5` + `sqlite-vec` / `ObjectBox`), Audio Clip Export (`ffmpeg-kit-maintained:8.1.7`), Quote Share Cards, Audnexus/Hardcover/OpenLibrary metadata chain, Android Auto (`MediaLibraryService`), Tasker intents, Headset multi-press, Glance widgets.
3. **Phase 3 — Ecosystem & Power Tools (3–4 Weeks):**
   - Audiobookshelf / OPDS / WebDAV sync connectors, Physical Book *Page Match*, EPUB↔Audio toggle, in-app tag editor, MP3→32k Opus batch converter, USB backup, optional `Rubber Band` time-stretch & `NanoHTTPD` DSP-preserving Google Cast, optional Qualcomm **QNN HTP v69** NPU backend for Poco F5.

---

## 6. Explicit Decisions & Non-Negotiables
- **Zero ads, zero trackers, offline-first:** Core playback, `.srt`, bookmarks, characters, stats, and local AI work 100% offline.
- **No APK ripping:** All code, chimes, and libraries come from clean official open-source repositories.
- **Small base APK:** AI ASR models (**81 MB–848 MB**) are strictly **on-demand downloadable packs** managed inside Settings, never bundled inside the APK.
- **Progressive Disclosure UI:** Never copy SABP's cluttered 3-row toolbar! All power controls live elegantly inside Liquid Glass bottom sheets — see [VibeAudio-v4-UI-Prototype-Maker-Brief.md](../design/VibeAudio-v4-UI-Prototype-Maker-Brief.md).

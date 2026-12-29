# Global Audiobook Apps Benchmark & Latest GitHub Ecosystem (2025–2026)

> **Goal:** Benchmark every major audiobook, podcast, and reading app worldwide — plus the latest open-source GitHub libraries — to design **VibeAudio** as a player that **strictly surpasses Smart AudioBook Player (SABP)** in UX, audio DSP, metadata, AI capabilities, and sync while remaining fast, private, and offline-first.
>
> **Companion Docs:**
> - [SABP v11.7.8 Full 6-Doc Technical Spec](./sabp/README.md) *(ground-truth static teardown)*
> - [Engine Reuse & Poco F5 Live Hindi/English ASR Research](./vibeaudio-libs-and-poco-f5-live-asr-research.md) *(live HuggingFace model sizes & QNN/CPU benchmarks)*

---

## Executive Summary

Smart AudioBook Player (SABP) wins today because it combines **bulletproof local playback** with **tiny obsessive ergonomics** (auto-rewind, flip-to-pause, history rescue, RNNoise, Cast WAV tap, Tasker intents). Yet globally, **no single app combines all best-in-class ideas**:

- **Podcast royalty** (**Overcast**, **Pocket Casts**) have far better **speech mastering** (*Smart Speed* natural pause scaling + dynamic range *Voice Boost*).
- **iOS/modern indie darlings** (**Prologue**, **Tome**, **Sirin**, **BookPlayer**) crush SABP on **visual craft**, **dynamic cover-art theming**, **chapter-vs-book time toggles**, and **effortless library/server ergonomics**.
- **Commercial giants** (**Audible**, **Spotify**, **Storytel**, **Libby**) lead on **cross-format flows** (*Read & Listen* / Whispersync, *Page Match* ISBN scanning, stylized quote-share cards, minimalist borrowing).
- **Self-hosted ecosystems** (**Audiobookshelf** + **Absorb** / **Lissen** / **ShelfPlayer**, **KOReader**, **BookFusion**) crush local players on **cross-device sync, metadata enrichment (Audnexus/Hardcover/OpenLibrary), OPDS, and reading analytics**.
- **AI-era open source** (**`sherpa-onnx`**, **`whisper.cpp`**, **`DeepFilterNet3-ONNX`**, **`sqlite-vec` + `FTS5`**, **`ObjectBox`**) unlocks features **zero classic audiobook players ship offline**: **live Hindi/English/Hinglish subtitles**, **spoiler-free *"Who is this character?"***, **chapter recaps**, and **semantic quote search**.

By uniting **VibeAudio's existing modern UI + Media3 core** with the top **10 "Unfair Advantage" features** and the **latest 2025–2026 GitHub libraries**, VibeAudio can leapfrog every app in the table below.

---

## 1. Global Audiobook & Adjacent App Benchmark Matrix

> **Fact-Check Note on SABP v11.7.8:** Some older Reddit threads claim SABP lacks pitch control, skip silence, and Goodreads search. Our [direct static teardown of v11.7.8](./sabp/README.md) proves SABP **already includes all three** (`mPitch`, `mSkipSilence`, `SearchDescriptionActivity`). Listen Audiobook Player's genuine remaining edges over SABP v11.7.8 are **audio clip export/sharing**, **deeper theme/color customization**, and its **different UI layout**.

### A. Android Local & Hybrid Audiobook Players
| App | Backend / License | Standout Strengths (What to Steal) | Weaknesses vs. VibeAudio Goal |
| --- | --- | --- | --- |
| **Smart AudioBook Player (v11.7.8)** | Local folders, proprietary (free trial + one-time) | Native BASS + RNNoise, dynamic auto-rewind, history rescue log, flip/tilt gestures, sleep chimes, anti-BT-clipping noise, characters + series import, inline bookmark preview player, MP3→Opus 32k converter, NanoHTTPD DSP Cast, 13 Tasker intents, USB backup, 46 locales | Dated UI, no multi-device cloud sync, no ABS/OPDS, no waveform/quote share, no AI subtitles/RAG, no audio clip export |
| **Listen Audiobook Player** | Local folders, paid (upfront) | **Audio clip export & sharing**, granular UI/color customization, smooth narrator pitch/silence tuning | Dated UI, no cloud/ABS sync, no AI features, paid upfront with no trial |
| **Voice** (`PaulWoitaschek/Voice`) | Local + ABS, **Open Source (Kotlin/Compose/Media3)** | Clean Material 3 Compose UI, cover-art dynamic theming, smart rewind, skip silence, volume boost, Android Auto, modular Room + Media3 architecture | Lighter power-user feature set (no RNNoise, no MP3→Opus, no character glossary, no Tasker) |
| **Sirin** | Local + **built-in torrent/magnet client**, freemium | Modern UI, **in-app metadata/tag editor**, manual sorting, **series grouping**, auto cover/summary fetching | Closed-source, no cloud sync or AI features |
| **Tome** | Local + **Audiobookshelf** (Pro), indie offline-first | Dynamic cover-art palette theming, smart rewind, **progress resilient to renamed files/moved folders**, zero-account offline philosophy | Smaller power-user DSP/automation suite |

### B. Self-Hosted Server Clients (Audiobookshelf & Plex)
| App | Platform / Backend | Standout Strengths (What to Steal) |
| --- | --- | --- |
| **Audiobookshelf** (`advplyr`) | Server + Mobile (OSS) | WebSocket real-time progress sync, **multi-user libraries**, **Audnexus metadata/series/chapters**, podcast + ebook support, web dashboard |
| **Absorb** (`pounat/absorb`) | Android / ABS (OSS) | Top Reddit-rated ABS client: fast background downloads, **multi-server switching**, real-time WebSocket sync, Android Auto |
| **Lissen** (`GrakovNe/lissen-android`) | Android / ABS (OSS, F-Droid) | Ultra-clean, lightweight, fast distraction-free UI |
| **Chronicle** | Android / Plex | Brings M4B chapter markers & offline caching to Plex libraries |
| **Prologue** | iOS / Plex | Universally cited as the **#1 best-looking audiobook UI** — buttery animations, Apple Watch offline, seamless metadata polish |
| **ShelfPlayer** | iOS / ABS (OSS) | Native SwiftUI polish, CarPlay, strong chapter sync & metadata handling |

### C. iOS Local, Commercial Giants & Library Apps
| App | Category | Standout Strengths (What to Steal) |
| --- | --- | --- |
| **BookPlayer** (iOS) | Open-source local | **Toggle `time left in chapter` vs `time left in book`** right on main screen/CarPlay, effortless playlist grouping, Watch playback, iCloud Pro sync |
| **Audible** | Commercial retail | **"Read & Listen" (Whispersync for Voice)** seamless ebook↔audio handoff & word highlighting, clips w/ notes, Car Mode, listening level/badges, library sync filters |
| **Spotify Audiobooks** | Commercial streaming | **Page Match (scan physical book ISBN / enter page number → jumps audio to exact spot!)**, **natural-language conversational discovery** (*"Hindi noir thriller for a road trip"*) |
| **Storytel** | Commercial subscription | **Instant Audio ↔ Ebook toggle**, **branded quote/snippet share cards** for social media |
| **Libby** (OverDrive) | Public library | Zero-upsell minimalist player, **sample-before-borrow previews**, clean multi-card shelf & tag organization |

### D. Audio-DSP Royalty (Podcast Apps) & Reading Powerhouses
| App | Category | Standout Strengths (What to Steal) |
| --- | --- | --- |
| **Overcast** (iOS) | Podcast legend | **"Smart Speed"** (dynamically compresses pauses proportionally — *never* sounds clipped/choppy like binary silence cutting!), **Voice Boost** (multi-stage vocal compressor + EQ + loudness leveling) |
| **Pocket Casts** | Podcast cross-platform | Multi-level **Trim Silence**, **Volume Boost**, **Listening Stats ("Time Saved" via speed + trim!)**, Up Next queue polish |
| **AntennaPod** | Android OSS podcast | OPML/gPodder open sync, **time-saved stats**, rock-solid battery/background behavior |
| **KOReader** | OSS E-reader | **OPDS catalog client** (browse Calibre-web/Kavita/BookOrbit), **WebDAV/Dropbox AnnotationSync**, deep reading heatmaps/stats |
| **BookFusion** | Cloud e-reading | Cross-device **highlight/quote/note vault** with tags & review |

---

## 2. The 10 "Unfair Advantage" Features (Making VibeAudio Beat Every App Above)

These are features **even SABP v11.7.8 does NOT have** — combining the best of global apps + AI-era open source:

| # | Feature | Inspired By | Why It Beats SABP |
| --- | --- | --- | --- |
| **1** | **Live On-Device Subtitles (Hindi, English, Hinglish) + Auto `.srt` Cache** | Speechify + SABP `.srt` | Uses **lookahead PCM decoding (+15–30s)** + `sherpa-onnx` / `whisper.cpp` on Poco F5 to generate **live subtitles** AND save permanent `.srt` files (0% CPU on re-listen). |
| **2** | **Spoiler-Free AI Companion (*"Who is this character?"*, *"Recap last 30 min"*, Semantic Quote Search)** | Whisper + RAG + Audible X-Ray | Queries **only transcript chunks `<= currentPositionMs`** via hybrid **SQLite `FTS5` + `sqlite-vec` / `ObjectBox`** — answers character/plot questions with **zero spoilers**! |
| **3** | **Overcast-Style *Smart Speed* + *Voice Boost 2*** | Overcast + Pocket Casts | Proportional pause scaling (natural cadence) + Android **`DynamicsProcessing`** multi-band vocal compression/limiter (no clipping!). |
| **4** | **Modern Neural Denoising (`DeepFilterNet3-ONNX` 8.2 MB / `GTCRN`)** | SABP RNNoise (upgraded) | Replaces aging RNNoise with dramatically cleaner full-band speech enhancement for noisy/vintage recordings. |
| **5** | **Audio Clip Export + Branded Quote Share Cards** | Listen AP + Storytel | Select a 15–60s favorite passage → export `.m4a`/`.opus` clip OR generate a gorgeous cover-themed quote image card with transcript text! |
| **6** | **Smart Metadata Enrichment Chain (Audnexus → Hardcover → OpenLibrary)** | Audiobookshelf + Sirin | Automatic narrator, unabridged badge, **series order grouping**, high-res cover, and **chapter lookup** — plus manual in-app tag editing! |
| **7** | **Multi-Source Library & Sync (Local + Audiobookshelf + OPDS + WebDAV/R2)** | Tome + Absorb + KOReader | Play local folders offline OR sync seamlessly across phone/web via VibeAudio's Cloudflare backend, WebDAV/Syncthing, or an existing Audiobookshelf server. |
| **8** | **File-Rename-Proof Progress Fingerprinting** | Tome | Fingerprint audio files by header hash / duration + metadata so moving or renaming folders **never** loses progress or bookmarks! |
| **9** | **Physical Book *Page Match* + Audio↔Ebook Reader Toggle** | Spotify + Storytel + Audible | Enter physical page number or attach companion `.epub` (on top of `.pdf`/`.srt`) and jump between reading and listening seamlessly. |
| **10** | **Time-Saved Analytics & Interactive Waveform Scrubber** | Pocket Casts + Prologue + BookPlayer | Total hours, **minutes saved via speed + Smart Speed**, streak heatmap, dynamic cover-art colors, and **Chapter vs. Book time-remaining toggle**. |

*(Plus keep **all SABP survival essentials**: dynamic auto-rewind, playback history rescue log, flip-to-pause, shake-to-reset + fadeout audio chimes, anti-BT-clipping noise floor, wired multi-press remapping, inline bookmark mini-player, Tasker intents, Android Auto, widgets, and optional MP3→Opus converter.)*

---

## 3. Latest Open-Source GitHub Libraries Catalog (2025–2026)

### A. Playback, Core Engine & Low-Latency Audio (Android Native)
| Library (GitHub / Artifact) | Role | Why Choose It in 2025–2026 |
| --- | --- | --- |
| **`androidx/media` (Jetpack Media3 `1.5`–`1.8+`)** | Core engine, sessions, Cast, Transformer | **`1.8.0`** added dedicated **Scrubbing Mode** (`setScrubbingModeEnabled(true)` for silky drag-seeking!), **`AutoCloseable` `MetadataRetriever`** (duration/tags without starting playback!), **decoder pre-warming** (`1.6.0`), **`media3-ui-compose-material3`** (`1.8.0`), and `AudioEncoderSettings` in Transformer (`1.5.0`). |
| **`google/oboe`** | Ultra-low-latency C++ audio | Auto-selects AAudio / OpenSL ES with OEM bug workarounds (only needed for real-time mic/instrument paths, not basic playback). |
| **`breakfastquay/rubberband`** | Studio-grade time-stretch & pitch-shift | Noticeably cleaner vocal timbre at `2.0x–3.0x` than basic WSOLA/Sonic (`Media3` default) — compile via NDK/CMake into a custom `AudioProcessor`. |
| **`soundtouch`** | Lightweight tempo/pitch C++ lib | Smaller & simpler alternative to Rubber Band if APK size is tight. |
| **`android.media.audiofx.DynamicsProcessing`** | Built-in Android multi-band compressor/limiter | Zero-dependency native API (API 28+) for building **Overcast-grade Voice Boost** (AGC + limiter + multiband EQ). |

### B. AI, Speech Enhancement, Live Subtitles & Offline RAG
| Library (GitHub / HF) | Size / Runtime | Capabilities |
| --- | --- | --- |
| **`k2-fsa/sherpa-onnx`** | Single C++/ONNX AAR | **3-in-1 superpower:** Live ASR (IndicConformer, Whisper), **Silero VAD** (smart sentence chunking & Smart Speed!), and **GTCRN** speech denoising. Supports CPU INT8 & optional Qualcomm **QNN HTP v69** EP. |
| **`ggerganov/whisper.cpp`** | C++/GGML (+ Vulkan) | Best runtime for HuggingFace GGML/GGUF Hinglish models (`strangelab` 81 MB, `voquill` 595 MB, `JoaoZaokk` 848 MB). |
| **`soniqo/DeepFilterNet3-ONNX`** | **8.2 MB** ONNX (MIT) | Full-band neural denoiser beating RNNoise on complex background noise. |
| **`xiph/rnnoise`** | ~85 KB (BSD-3) | Ultra-tiny fallback denoiser if minimal CPU/RAM is needed. |
| **`linto-ai/whisper-timestamped`** | Word-level alignment | Best offline pipeline pattern for exact word/quote timestamps & Immersion Reading. |
| **`dxcore35/Whisper-Audiobook-Splitter`** | Chapter detection | Auto-detects spoken *"Chapter 1..."* boundaries in untagged single-file audiobooks! |
| **`asg017/sqlite-vec` + SQLite `FTS5`** | Single `.db` file (C ext) | **Hybrid offline RAG** (BM25 keyword + vector similarity via RRF) inside one SQLite file for spoiler-free character/plot Q&A! |
| **`objectbox/objectbox-java`** | Native Android ANN DB | Zero-CMake alternative to `sqlite-vec` with built-in HNSW vector search for Kotlin (`hissain/AndroidSemanticSearch` template). |

### C. Metadata, Tagging, Formats & Transcoding
| Library / API | License / Stack | Role |
| --- | --- | --- |
| **`taglib/taglib`** | C++ (NDK) | Fastest, deepest multi-format tag reader/writer (MP3, FLAC, M4B/MP4, Opus, WavPack, Ogg). |
| **`jaudiotagger`** | Pure Java/Kotlin | Avoids NDK when reading/editing embedded tags & cover art (good for Sirin-style tag editor). |
| **`mp3agic`** | MIT (Java) | Lightweight ID3v1/ID3v2 parser (same library SABP uses). |
| **`laxamentumtech/audnexus`** | Self-hosted / HTTP API | Enriches ASINs with **narrators, series order, runtime, release date & chapter markers**. |
| **`api.hardcover.app`** | Public GraphQL API | Modern community book tracker: ISBN/ASIN cross-refs, editions, reading lists, progress sync. |
| **`internetarchive/openlibrary`** | Public REST API | Open book descriptions, subjects, fallback covers. |
| **`dev.ffmpegkit-maintained:ffmpeg-kit-full:8.1.7`** | Drop-in FFmpegKit fork | **Post-2025 FFmpegKit retirement** replacement (Android SDK 35+ & 16 KB page support) for MP3→Opus conversion & audio clip export! |
| **`NanoHTTPD`** | BSD-3 (Java) | Tiny embedded HTTP server for DSP-preserving local Google Cast WAV streaming. |

### D. Audio UI, Visualizers, Dynamic Color & Widgets (Inspiration / Native Options)
| Library | Layer | Use Case |
| --- | --- | --- |
| **`lincollincol/Amplituda`** | Android (FFmpeg-based) | Pre-extracts amplitude arrays for hour-long audiobooks to drive visual scrubbers. |
| **`lincollincol/compose-audiowaveform`** | Jetpack Compose Canvas | Smooth gradient/interactive waveform scrubbing UI. |
| **`chrisbanes/haze`** | Compose / KMP | Hardware-accelerated frosted glass / blur behind floating mini-players. |
| **`jordond/MaterialKolor`** | Kotlin / KMP | Material You dynamic color palettes from book cover art. |
| **`androidx.glance`** | Jetpack Glance | Declarative home-screen widgets (Micro / Small / Large player widgets). |

---

## 4. VibeAudio Architecture Fit & Mapping

VibeAudio currently uses a **Capacitor + Web (`apps/web`) + Native Android Media3 (`apps/android`) + Hybrid Edge/Core Backend** architecture (see [VibeAudio Docs Index](../README.md)):

| Layer | What Plugs In Here |
| --- | --- |
| **Android Native (`apps/android` — Kotlin / Media3)** | Upgrade Media3 to **`1.8+`** (Scrubbing Mode, `MetadataRetriever`, pre-warming); add **Dynamic Auto-Rewind**, **Flip-to-Pause** (`OrientationGestureDetector`), **Sleep Fadeout Chimes**, **BT Anti-Clipping Noise**, **Headset Multi-Press**, **`DynamicsProcessing` Voice Boost**, **Tasker Intents**, **Android Auto (`MediaLibraryService`)**, **`sherpa-onnx`** (Live ASR + Silero VAD + GTCRN), and **`dev.ffmpegkit-maintained`** (MP3→Opus + Clip Export). |
| **Web / UI Layer (`apps/web`)** | **Chapter vs. Book time-remaining toggle**, **Dynamic Cover Palette** (already has `cover-palette.ts`!), **Live `.srt` Subtitle Overlay**, **Playback History Rescue Drawer**, **Character Glossary + Series Import**, **Bookmark Inline Mini-Player**, **Quote Share Card Generator** (HTML Canvas!), **Time-Saved Stats Heatmap**, and **Spoiler-Free AI Companion Sheet**. |
| **Optional Backend / External APIs** | **Audnexus + Hardcover + OpenLibrary** metadata enrichment chain (cached at edge via Cloudflare Worker to avoid client rate limits!), **Audiobookshelf / WebDAV / OPDS** connector, and optional cloud progress/bookmark sync. |

---

## 5. Phased Execution Priority ("Beat SABP First, Then Beat Everyone")

1. **Phase 1 — Beat SABP's Core Feel (1–2 Weeks):**
   - Media3 `1.8+` upgrade (Scrubbing Mode + `MetadataRetriever`)
   - Dynamic Auto-Rewind + Playback History Rescue Log + Bookmark inline `-5s/Play/+5s`
   - Sleep Fadeout/Reset chimes + Shake sensitivity slider + Flip-to-Pause
   - **Overcast-style Voice Boost** (`DynamicsProcessing`) + **BT Anti-Clipping toggle**
   - File-rename-proof progress fingerprinting + `Chapter vs. Book` time toggle
2. **Phase 2 — Signature AI & Study Superpowers (2–3 Weeks):**
   - **`sherpa-onnx` Live Subtitles** (Poco F5 lookahead `+15–30s` + permanent `.srt` cache) with downloadable packs: **English+Hindi (152 MB)**, **Pure Hindi IndicConformer (188 MB)**, **Hinglish Swift/Apex (81–595 MB)**
   - **Silero VAD** upgrade for natural **Smart Speed** + **GTCRN / DeepFilterNet3-ONNX** denoiser
   - **Characters Glossary** with Series Import + **Spoiler-Free Hybrid RAG (`FTS5` + `sqlite-vec` / `ObjectBox`)**
   - **Audio Clip Export + Branded Quote Share Card**
3. **Phase 3 — Ecosystem & World-Class Polish (3–4 Weeks):**
   - **Android Auto** (`MediaLibraryService`), **Tasker exported intents**, **Wired/BT multi-press remapping**
   - **Audnexus + Hardcover + OpenLibrary** metadata & chapter enrichment + in-app tag editor
   - **Audiobookshelf / OPDS / WebDAV** sync connectors + **Physical Book Page Match** + **EPUB/Audio toggle**
   - Optional **MP3 → 32 kbps Opus** converter (`ffmpeg-kit-maintained:8.1.7`) & **DSP-preserving Google Cast** (`NanoHTTPD`)

---

## Key References
- **Android Local & OSS Players:** `PaulWoitaschek/Voice`, `pounat/absorb`, `GrakovNe/lissen-android`, `advplyr/audiobookshelf-app`, Listen Audiobook Player, Sirin, Tome, Chronicle
- **iOS, Commercial & Podcast Benchmarks:** Prologue, ShelfPlayer, BookPlayer, Audible (*Read & Listen*), Spotify (*Page Match*), Storytel, Libby, Overcast (*Smart Speed* / *Voice Boost*), Pocket Casts, KOReader, BookFusion, AntennaPod
- **Android Audio & Media Stack:** `androidx/media` (Media3 1.5–1.8 release notes), `google/oboe`, `breakfastquay/rubberband`, `soundtouch`, `android.media.audiofx.DynamicsProcessing`, `dev.ffmpegkit-maintained:ffmpeg-kit-full:8.1.7`
- **AI, DSP & Local RAG:** `k2-fsa/sherpa-onnx`, `ggerganov/whisper.cpp`, `soniqo/DeepFilterNet3-ONNX`, `Xiaobin-Rong/gtcrn`, `xiph/rnnoise`, `linto-ai/whisper-timestamped`, `dxcore35/Whisper-Audiobook-Splitter`, `asg017/sqlite-vec`, `objectbox/objectbox-java`, `sqliteai/sqlite-rag`
- **Metadata & UI:** `taglib/taglib`, `jaudiotagger`, `laxamentumtech/audnexus`, `api.hardcover.app`, `internetarchive/openlibrary`, `lincollincol/Amplituda`, `lincollincol/compose-audiowaveform`, `chrisbanes/haze`, `jordond/MaterialKolor`, `androidx.glance`

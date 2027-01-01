# VibeAudio v4 Documentation Hub

> **Authoritative Entry Point for VibeAudio v4**  
> **Active Branch:** `main` *(synced with `feat/v4-final-reader`; legacy v1 tagged `legacy-v1`)* · **Target Device:** Poco F5 (`arm64-v8a`, Android 15 / API 35) · **App Version:** `4.2.13` (`versionCode 20015`)

Welcome to the **VibeAudio v4** engineering and user documentation hub. Everything in `docs/v4/` is verified directly against the implemented codebase across [`apps/web/`](../../apps/web/), [`apps/android/`](../../apps/android/), [`packages/core/`](../../packages/core/), and [`packages/sync-api/`](../../packages/sync-api/).

---

## 1. Quick Links — `docs/v4/` Suite

| Document | Status | Description |
| --- | --- | --- |
| [**README.md**](./README.md) | `[A]` Authoritative | VibeAudio v4 Documentation Hub, hardware/branch baseline & system map *(this file)* |
| [**FEATURES-AND-USER-GUIDE.md**](./FEATURES-AND-USER-GUIDE.md) | `[A]` Authoritative | Complete end-user guide & verified feature matrix across Web UI and Android Native |

---

## 2. Companion v4 Blueprints & Research (in `docs/`)

| Document | Category | Scope |
| --- | --- | --- |
| [**Master Documentation Index**](../README.md) | `[A]` | Top-level repository documentation taxonomy (`[A]` / `[S]` / `[H]`) |
| [**v4 Master Product & Tech Stack Blueprint**](../product/VibeAudio-v4-Master-Product-And-Tech-Stack-Blueprint.md) | `[A]` | `BP-VIBE-004` pillar-by-pillar product & OSS library blueprint |
| [**v4 UI Prototype Maker Brief**](../design/VibeAudio-v4-UI-Prototype-Maker-Brief.md) | `[A]` | Atelier Editorial × Liquid Glass 15-surface UI/UX specification |
| [**Research Hub**](../research/README.md) | `[S]` | Smart AudioBook Player v11.7.8 teardown, Poco F5 live ASR benchmarks & 21-app ecosystem audit |

---

## 3. System & Codebase Map

```mermaid
flowchart TB
    subgraph Web["apps/web (React 19 + Vite 6 + Tailwind v4)"]
        Views["Views: HomeView, LibraryView, NowPlayingView, DriveModeView, ImmersionReaderView, NotesView, StatsSettingsView"]
        Sheets["Sheets: AudioStudio, SleepGestures, SubtitlesAi, ModelPacks, BookmarkQuote, Characters, HistoryRescue, ChaptersDocs, BookDetails, PowerTools"]
        Store["useVibeStore.ts (Zustand 5) + local-db.ts (Dexie 4 IndexedDB)"]
    end

    subgraph Core["packages/core (@vibeaudio/core)"]
        Lib["types · catalog · playback · srt-parser · chapter-markers · kruti-dev · ebook-sync"]
    end

    subgraph Bridge["Capacitor 6.2 Native Plugins (MainActivity.java)"]
        Plugins["Media3Audio · SafLibrary · VibeDownloader · VibeAi · VibeTools"]
    end

    subgraph Android["apps/android (Kotlin / Java 17 · arm64-v8a · API 24–35)"]
        Media3["Media3AudioService (Media3 1.8.0 MediaLibraryService)\nDSP · AudioProcessor · Sleep/Sensors · Android Auto · 14 Tasker Intents"]
        AI["VibeAiPlugin (sherpa-onnx v2.0.4)\nOn-Demand Packs · Lookahead ASR · GTCRN/DPDFNet · SQLite Spoiler-Free RAG"]
        Tools["VibeToolsPlugin\nFFmpegKit 8.1.7 (Clips & Opus) · USB Backup · jaudiotagger · NanoHTTPD Cast"]
        Widgets["AppWidgets: VibeAudioWidgetCompact · VibeAudioWidgetWide · VibeAudioWidgetMicro"]
    end

    subgraph Cloud["packages/sync-api (Optional)"]
        Worker["Cloudflare Workers + Hono 4.7 + Zod + D1 (vibeaudio_v2_db)"]
    end

    Views --> Store
    Sheets --> Store
    Store --> Lib
    Store <--> Bridge
    Bridge <--> Android
    Media3 --> Widgets
    Store <-.->|"Optional HTTPS + Passkey"| Worker
```

---

## 4. Key Source Entrypoints

| Module | Key Files | Purpose |
| --- | --- | --- |
| **App Shell & State** | [`App.tsx`](../../apps/web/src/App.tsx) · [`useVibeStore.ts`](../../apps/web/src/stores/useVibeStore.ts) · [`local-db.ts`](../../apps/web/src/adapters/local-db.ts) | Routing, back-button/Escape hierarchy, Zustand store, Dexie IndexedDB schema |
| **Design Tokens** | [`tokens.css`](../../apps/web/src/design-system/tokens.css) | Paper Light, Charcoal Dark, and True AMOLED tokens + 3D hardcover CSS + Aurora mesh |
| **UI Views** | [`HomeView.tsx`](../../apps/web/src/features/HomeView.tsx) · [`LibraryView.tsx`](../../apps/web/src/features/LibraryView.tsx) · [`NowPlayingView.tsx`](../../apps/web/src/features/NowPlayingView.tsx) · [`DriveModeView.tsx`](../../apps/web/src/features/DriveModeView.tsx) · [`ImmersionReaderView.tsx`](../../apps/web/src/features/ImmersionReaderView.tsx) · [`NotesView.tsx`](../../apps/web/src/features/NotesView.tsx) · [`StatsSettingsView.tsx`](../../apps/web/src/features/StatsSettingsView.tsx) | All 4 primary tabs + Full Player + Drive Mode + Immersion Ebook Reader |
| **Shared Core** | [`packages/core/src/index.ts`](../../packages/core/src/index.ts) | Playback math, EQ presets, SRT/CUE/OverDrive/Libby/SABP XML, Kruti Dev 010, 4-tier ebook sync |
| **Native Playback & DSP** | [`Media3AudioService.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/Media3AudioService.kt) · [`AudioDspManager.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/AudioDspManager.kt) · [`VibeAudioProcessor.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/VibeAudioProcessor.kt) | ExoPlayer `1.8.0`, `DynamicsProcessing` Voice Boost 2, 5-band EQ, Mono/Balance, BT keepalive, Auto, Tasker |
| **Native AI & Tools** | [`VibeAiPlugin.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/ai/VibeAiPlugin.kt) · [`RagIndexManager.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/ai/RagIndexManager.kt) · [`VibeToolsPlugin.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/tools/VibeToolsPlugin.kt) · [`SafLibraryPlugin.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/SafLibraryPlugin.kt) | `sherpa-onnx` ASR/denoise, SQLite spoiler-free RAG, FFmpeg clips & Opus converter, USB backup, tag editor, LAN Cast, SAF |
| **Home Widgets** | [`VibeAudioWidgets.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/widget/VibeAudioWidgets.kt) | Compact, Wide, and Micro (`1×1`) Android home-screen widgets |
| **Cloud Sync API** | [`packages/sync-api/src/index.ts`](../../packages/sync-api/src/index.ts) | Optional Cloudflare Workers + D1 progress, bookmarks, characters & sessions sync |

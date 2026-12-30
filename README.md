# VibeAudio v4

**Offline-first audiobook sanctuary for Android & the modern web** — built with **Atelier Editorial** typography, **Jetpack Media3 `1.8.0`**, on-device **`sherpa-onnx`** speech AI (English, Hindi Devanagari, and Hinglish), **Immersion Ebook Sync**, and optional **Cloudflare D1** sync.

> **Active Branch / Target Hardware:** `feat/v4-final-reader` · Tuned for **Poco F5 (`arm64-v8a`, Android 15 / API 35)** (`minSdk 24`, `targetSdk 35`).

---

## Highlights

- **Local-First Android SAF Library** — Mount audiobook folders in-place (`m4b`, `m4a`, `mp3`, `opus`, `ogg`, `flac`, `wav`, `mka`, and more) with zero duplicate copies, rename-proof SHA-256 file fingerprinting, multi-disc merging, `.nomedia` creation, and multi-source chapter parsing (`M4B`, `ID3`, `OverDrive`, `Libby`, `.cue`).
- **Hardened Media3 `1.8.0` Audio Engine & DSP** — 5-band speech Equalizer (`60 / 230 / 910 / 4k / 14k Hz`, `±15 dB`), `DynamicsProcessing` Voice Boost 2 + brickwall limiter, up to `+15 dB` volume boost, independent pitch (`-6` to `+6` st), Mono downmix, L/R balance, Bluetooth anti-clipping keepalive (`-72 dBFS`), neural noise reduction (`GTCRN` / `DPDFNet`), dynamic auto-rewind, and scrubbing mode.
- **Immersion Ebook Reader & Dual Audio** — Read `.epub` (with EPUB3 `.smil` media overlays), `.pdf` (automatic legacy **Kruti Dev 010 → Unicode Devanagari** conversion), or `.ebook.json` synced sentence-by-sentence with audio, including one-tap `EN` / `हिंदी` language switching.
- **On-Device Subtitles & Spoiler-Free AI** — Downloadable `sherpa-onnx` `v2.0.4` INT8 model packs (Whisper Base/Small EN+HI, IndicConformer Hindi, Hinglish, Silero VAD, GTCRN/DPDFNet) with `+90s` lookahead `.srt` caching and offline SQLite **Ask Book** search strictly capped at your current chapter & timestamp.
- **Power Tools & Ecosystem** — MP3 → Opus (`24/32/48 kbps`) batch converter (`ffmpeg-kit-audio`), USB incremental SAF backup, in-app audio tag editor (`jaudiotagger` + FFmpeg), Audiobookshelf / OPDS / WebDAV connectors, tokenized LAN/VLC HTTP Range cast server (`NanoHTTPD`), SABP `*.sabp.xml` migration, Android Auto (`MediaLibraryService`), 14 Tasker intents, headset `2×/3×/4×` multi-press, and 3 home-screen widgets.

---

## Documentation Hub

| Document | Scope |
| --- | --- |
| [**VibeAudio v4 Docs Hub**](./docs/v4/README.md) | Authoritative v4 index, architecture summary, and repo map |
| [**Features & End-User Guide**](./docs/v4/FEATURES-AND-USER-GUIDE.md) | Complete verified feature matrix across `apps/web` and `apps/android` |
| [**Master Engineering Docs Index**](./docs/README.md) | Full `[A]` / `[S]` / `[H]` repository documentation map |
| [**v4 Tech Stack Blueprint**](./docs/product/VibeAudio-v4-Master-Product-And-Tech-Stack-Blueprint.md) | `BP-VIBE-004` product & library architecture spec |

---

## Monorepo Architecture

```text
VibeAudio/
├── apps/
│   ├── web/            # React 19 + TypeScript 5.7 + Vite 6 + Tailwind v4 + Zustand 5 + Dexie 4
│   └── android/        # Capacitor 6.2 + Kotlin/Java 17 + Media3 1.8.0 + sherpa-onnx + FFmpegKit
├── packages/
│   ├── core/           # @vibeaudio/core — shared domain types, playback math, SRT/CUE/SABP/KrutiDev/SMIL
│   └── sync-api/       # @vibeaudio/sync-api — Cloudflare Workers (Hono + Zod + D1) optional cloud sync
├── docs/
│   ├── v4/             # Authoritative VibeAudio v4 documentation suite
│   └── ...             # Architecture, design, QA, agent, and research docs
├── frontend/           # Legacy v1 zero-build Vanilla JS PWA (archived baseline)
├── backend/            # Legacy v1 AWS Lambda backend (archived baseline)
├── tests/              # Legacy v1 Node contract test suites
└── tools/              # Build & asset sync helpers (sync-android-assets.mjs, run-tests.mjs)
```

---

## Tech Stack (Code-Verified)

| Layer | Technologies |
| --- | --- |
| **Web / Hybrid UI (`apps/web`)** | React `19.0.0`, TypeScript `5.7.2`, Vite `6.0.5`, Tailwind CSS `4.0.0`, Framer Motion `11.15.0`, Zustand `5.0.2`, Dexie `4.0.11`, Lucide React `0.468.0`, `pdfjs-dist` `6.5.438`, `jszip` `3.10.2`, `music-metadata` `10.6.4` |
| **Design System** | Atelier Editorial tokens (`Paper Light`, `Warm Charcoal`, `AMOLED Black`), `Newsreader Variable`, `Inter Variable`, `JetBrains Mono Variable`, `Noto Serif Devanagari` |
| **Android Native (`apps/android`)** | Capacitor `6.2.0`, Jetpack Media3 `1.8.0` (`exoplayer`, `session`, `common`), `sherpa-onnx:v2.0.4`, `ffmpeg-kit-audio:8.1.7`, `jaudiotagger-android:2.3.14`, `nanohttpd:2.3.1`, `work-runtime-ktx:2.10.0`, `okhttp:4.12.0`, `documentfile:1.0.1` |
| **Shared Core (`packages/core`)** | Pure TypeScript modules: `types`, `catalog`, `playback`, `srt-parser`, `chapter-markers`, `kruti-dev`, `ebook-sync` |
| **Cloud Sync (`packages/sync-api`)** | Cloudflare Workers, Hono `4.7.0`, Zod `4.6.7`, Cloudflare D1 (`vibeaudio_v2_db`) |

---

## Getting Started

### Prerequisites

- **Node.js** `v18+` and **npm**
- For Android builds: **Android Studio / JDK 17** with Android SDK `35` (`arm64-v8a` target)
- For Cloud Sync deployment (optional): **Cloudflare Wrangler** (`wrangler` `^3.99.0`)

### Common Commands

```bash
# Install dependencies (root + workspaces)
npm install
npm --prefix apps/web install

# Run web dev server (Vite on http://localhost:5173)
npm run v2:dev

# Typecheck web app + Cloudflare sync-api worker
npm run v2:typecheck

# Run Vitest unit suites (apps/web + packages/core + packages/sync-api)
npm run v2:test

# Production build of apps/web
npm run v2:build

# Build web bundle and sync into Android assets/public
npm run v2:android:sync
```

> **Android Build Note:** After running `npm run v2:android:sync`, open `apps/android/` in Android Studio or run `./gradlew :app:assembleDebug :app:assembleRelease` inside `apps/android/`. Release builds ship **R8 minified + resource-shrunk** (`62.90 MB` vs `75.87 MB` debug APK for `arm64-v8a`, `com.vibeaudio.app`, `v4.2.0`) with optional env-driven signing (`VIBEAUDIO_KEYSTORE_*`). Automated Vitest + JUnit coverage currently stands at **73/73 tests (`15/15` suites)** across `packages/core`, `apps/web`, `packages/sync-api`, and `apps/android` (all `14` `arm64-v8a` `.so` libs verified **16 KB ELF page-aligned `0x4000`**). Optional cloud sync API URL is configured via `VITE_SYNC_API_URL` (see [`.env.example`](./.env.example)).

---

## Legacy v1 PWA (`frontend/` & `backend/`)

The original zero-build Vanilla HTML/CSS/ES-Module PWA (`frontend/`) and its AWS Lambda/DynamoDB backend (`backend/`) remain in the repository as the **v1 baseline**. Legacy Node contract suites live in `tests/` and can still be executed via:

```bash
npm test          # Node --test on tests/
npm run test:all  # Consolidated v1 test runner (tools/run-tests.mjs)
```

For all active v4 development, use `apps/web/`, `apps/android/`, `packages/core/`, and `packages/sync-api/`.

---

## License

Distributed under the **AGPL-3.0-only** license (`package.json`).

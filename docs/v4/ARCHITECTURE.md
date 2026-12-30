# VibeAudio v4 — System Architecture

> **Status**: Code-verified against repository source (root manifest `1.0.0`, web/core/sync-api workspace packages `2.0.0`, Worker `/health` `2.2.0`, design tokens `v4.0.3`, Android APK `4.2.0` / `versionCode 20002`).
>
> All paths, symbols, constants, versions, and database schemas in this document are verified directly from source files. Sensitive deployment identifiers (D1 database ID, owner account ID, Worker subdomain) are intentionally omitted or represented symbolically.

---

## 1. Monorepo Topology

VibeAudio uses a plain npm `--prefix` multi-package layout (no `pnpm-workspace.yaml` or Turborepo). Cross-package imports inside `apps/web` resolve `@vibeaudio/core` directly to TypeScript source via Vite alias (`apps/web/vite.config.ts`).

| Path | Package / Version | Stack & Role |
| :--- | :--- | :--- |
| `package.json` | `vibeaudio` (`1.0.0`, AGPL-3.0-only) | Root orchestration scripts (`v2:dev`, `v2:build`, `v2:test`, `v2:typecheck`, `v2:android:sync`, `test`, `test:all`). Retains legacy AWS SDK deps (`@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`, `dotenv`). |
| `apps/web` | `vibeaudio-web` (`2.0.0`, ESM) | Primary SPA/PWA & Capacitor WebView UI: React `^19.0.0`, Vite `^6.0.5`, TypeScript `^5.7.2`, Tailwind CSS v4 (`@tailwindcss/vite`), Zustand `^5.0.2`, Dexie `^4.0.11`, Framer Motion `^11.15.0`, Lucide React `^0.468.0`, Capacitor `^6.2.0` (`app`, `haptics`, `preferences`, `status-bar`), `jszip` `^3.10.2`, `music-metadata` `^10.6.4`, `pdfjs-dist` `^6.5.438`, Vitest `^2.1.8` + `happy-dom` `^21.0.4`. |
| `apps/android` | `com.vibeaudio.app` (`4.2.0`, `versionCode 20002`) | Native Android shell (Java/Kotlin 17, `arm64-v8a` only via `abiFilters` to avoid shipping unused x86/armv7 AI binaries, `pickFirsts` for `libc++_shared.so`). Registered in `MainActivity.java`: `Media3AudioPlugin`, `SafLibraryPlugin`, `VibeDownloaderPlugin`, `VibeAiPlugin`, `VibeToolsPlugin`. Core deps: `media3-{exoplayer,session,common}:1.8.0`, `documentfile:1.0.1`, `okhttp:4.12.0`, `kotlinx-coroutines-android:1.8.1`, `work-runtime-ktx:2.10.0`, `nanohttpd:2.3.1`, `jaudiotagger-android:2.3.14`, `ffmpeg-kit-audio:8.1.7`, `smart-exception-java:0.2.1`, `sherpa-onnx:v2.0.4`. |
| `packages/core` | `@vibeaudio/core` (`2.0.0`, ESM) | Zero-dependency pure TypeScript domain engine: `types.ts`, `catalog.ts`, `playback.ts`, `srt-parser.ts`, `chapter-markers.ts`, `kruti-dev.ts`, `ebook-sync.ts` (barrel-exported via `src/index.ts`). Tested under Node in Vitest (`environmentMatchGlobs`). |
| `packages/sync-api` | `@vibeaudio/sync-api` (`2.0.0`, ESM) | Cloudflare Worker sync & metadata proxy: Hono `^4.7.0`, Zod `^4.6.7`, Wrangler `^3.99.0`, `compatibility_date = "2026-12-01"`, `nodejs_compat`, D1 binding `DB` (`vibeaudio_v2_db`). `/health` reports `service: 'vibeaudio-sync-api'`, `version: '2.2.0'`. |
| `tools/` | Build & verification scripts | Verified entry points: `tools/sync-android-assets.mjs` (runs `npm --prefix apps/web run build` and copies `apps/web/dist` into `apps/android/app/src/main/assets/public`, preserving `cordova.js`, `cordova_plugins.js`, and `plugins`) and `tools/run-tests.mjs` (runs `tests/`, `tools/test-reliability.mjs`, and `tools/test-phase2-pwa.mjs`). |
| `frontend/` *(legacy v1)* | `vibeaudio-frontend` (private ESM) | Legacy v1 frontend manifest retained in repo (`frontend/package.json`). |
| `backend/` *(legacy v1)* | `backend` (`1.0.0`, CJS) | Legacy v1 AWS backend manifest (`backend/package.json`: `@aws-sdk/client-dynamodb`, `@aws-sdk/client-s3`, `@aws-sdk/lib-dynamodb`, `@aws-sdk/s3-request-presigner`, `dotenv`, `jose`). |

### Build & Packaging Highlights

- **Vite chunking** (`apps/web/vite.config.ts`): splits vendor bundles into `vendor-react` (`react`, `react-dom`), `vendor-motion` (`framer-motion`), `vendor-db` (`dexie`, `zustand`), and `vendor-icons` (`lucide-react`). Route/overlay views (`LibraryView`, `NotesView`, `StatsSettingsView`, `NowPlayingView`, `PlayerSheets`, `DriveModeView`, `ImmersionReaderView`) and heavy parsers (`jszip`, `pdfjs-dist`, `chapter-parser.ts`) are dynamically imported.
- **Capacitor config** (`apps/web/capacitor.config.ts`): `webDir: 'dist'`, `android.path: '../android'`, `androidScheme: 'https'`, `cleartext: false`, `allowMixedContent: false`, `StatusBar.overlaysWebView: true`.
- **WebView CSP** (`apps/web/index.html`): `worker-src 'self' blob:`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`. Private LAN HTTP (`192.168.*`, `10.*`, `172.16.*–172.31.*`, plus `127.0.0.1`/`localhost` for media/connect) is allowlisted solely for user-configured home servers and the local LAN Cast server.

---

## 2. High-Level System Architecture

```mermaid
flowchart TD
    subgraph UI["Web & Capacitor WebView (apps/web)"]
        React["React 19 UI + Lazy Views & Sheets"]
        Store["Zustand Store (useVibeStore.ts)"]
        Core["@vibeaudio/core (pure domain logic)"]
        WebEng["WebAudioEngine (HTMLAudio + Web Audio DSP)"]
        Parsers["Parsers (ebook-loader.ts, chapter-parser.ts)"]
        Dexie["Dexie IndexedDB (vibeaudio_v2_db v5)"]
        SyncCli["Sync Client (sync-client.ts)"]
        SrvCli["Server Clients (abs, opds, webdav)"]
    end

    subgraph Bridge["Capacitor 6 Bridge"]
        Cap["capacitor-native-adapter.ts"]
    end

    subgraph Native["Android Native Layer (apps/android)"]
        Media3["Media3AudioPlugin + Media3AudioService (ExoPlayer 1.8.0 + DSP + VibeAudioProcessor)"]
        SAF["SafLibraryPlugin (SAF in-place scan + SHA-256 fingerprint + Ebooks)"]
        DL["VibeDownloaderPlugin (OkHttp + safeDns + Cache Cap)"]
        AI["VibeAiPlugin (sherpa-onnx v2.0.4 + Silero VAD + GTCRN/DPDFNet)"]
        RagDB["SQLite WAL (vibe_rag.db, spoiler-free)"]
        Tools["VibeToolsPlugin (FFmpegKit 8.1.7 + OpusBatch + USB Backup + TagEditor + NanoHTTPD)"]
    end

    subgraph Edge["Cloudflare Edge (packages/sync-api)"]
        Worker["Hono + Zod Worker (Auth, LWW, /v1/proxy, Cache API)"]
        D1["Cloudflare D1 (vibeaudio_v2_db)"]
    end

    subgraph External["External & Remote Services"]
        Catalog["Public Catalog (vibeaudio-db.pages.dev)"]
        Meta["Audnexus + OpenLibrary APIs"]
        ABS["Audiobookshelf Server"]
        OPDS["OPDS 1.2 / 2.0 Feeds"]
        WebDAV["WebDAV Server"]
        HF["HuggingFace / k2-fsa Model Releases"]
    end

    React <--> Store
    Store --> Core
    Store <--> Dexie
    Store --> Parsers
    Store --> WebEng
    Store <--> SyncCli
    Store --> SrvCli
    Store <--> Cap

    Cap <--> Media3
    Cap <--> SAF
    Cap <--> DL
    Cap <--> AI
    Cap <--> Tools
    AI <--> RagDB

    SyncCli <-->|"HTTPS Bearer Passkey"| Worker
    Worker <--> D1
    Worker -->|"24h edge cache"| Meta
    Worker -->|"Allowlisted Range stream"| Catalog

    Store -->|"Catalog JSON"| Catalog
    SrvCli <-->|"Origin-checked URLs"| ABS
    SrvCli <-->|"Atom XML / OPDS2 JSON"| OPDS
    SrvCli <-->|"PROPFIND / PUT"| WebDAV
    AI -->|"On-demand SHA-256 packs"| HF
```

### Architectural Trade-offs

| Decision | Chosen Approach | Alternative Rejected | Rationale & Cost |
| :--- | :--- | :--- | :--- |
| Cross-platform runtime | Single React/TypeScript UI inside Capacitor 6 WebView + focused Kotlin plugins | Pure native Compose rewrite or React Native | Shares UI, parsers, and Dexie logic across PWA and Android while keeping ExoPlayer, DSP, SAF, FFmpeg, and ONNX strictly native. Cost: explicit bridge reconciliation (`loadedTrackKey`, `syncFromService()`). |
| Local persistence | Dexie IndexedDB (`vibeaudio_v2_db`) on Web/WebView + SQLite WAL (`vibe_rag.db`) for Android transcript search | Single native SQLite plugin for all state | Dexie works identically offline in desktop/mobile browsers and Android WebView with zero bridge serialization per list render. Cost: `idb-blob://` rehydration for browser imports and separate `vibe_rag.db` for large transcript queries. |
| AI transcript search | Plain indexed SQLite table (`transcript_cues` + `text_lower LIKE`) | SQLite FTS5 virtual table | Stock Android SQLite omits FTS5 on several OEM/HyperOS builds (`RagIndexManager.kt`). Cost: linear token scan per spoiler-guarded book instead of inverted index. |
| Sync conflict model | Per-field Last-Write-Wins (LWW) with monotonic tie-break + soft-delete tombstones (`deletedAt`) | CRDTs or central server lock | Zero server round-trips offline, simple D1 `ON CONFLICT` SQL enforcement, and deterministic deletion survival. Cost: depends on client UTC ISO clocks. |
| Chrome rendering | Opaque ceramic surfaces (`.liquid-glass`) with specular gradient overlays | CSS `backdrop-filter: blur()` everywhere | Eliminates GPU overdraw/jank on Android WebViews while preserving tactile editorial elevation. |

---

## 3. Core Sequence Diagrams

### 3.1 Cold Launch + `syncFromService()` + `loadedTrackKey` Adoption (No `0:00` Wipe)

On cold launch, the native foreground `Media3AudioService` may either be idle (`mediaItemCount == 0`) or already playing/paused in the background from a previous WebView lifetime. The store must **never** let an idle `0:00` snapshot overwrite restored Dexie progress, yet must seamlessly adopt an active native session.

```mermaid
sequenceDiagram
    participant OS as Android Activity / OS
    participant Plugin as Media3AudioPlugin
    participant Svc as Media3AudioService
    participant Store as useVibeStore (init)
    participant DB as Dexie (vibeaudio_v2_db)
    participant UI as App.tsx

    OS->>Plugin: load()
    Plugin->>Svc: set Media3AudioService.eventListener
    Plugin->>Svc: syncFromService()
    Note over Plugin,Svc: Adopts currentBookId, chapterIndex, offsetMs, durationMs, isClipped only if mediaItemCount > 0 or currentBookId non-empty
    Plugin->>Svc: bindControllerIfNeeded() + start 750ms progressTickRunnable

    UI->>Store: init() (single-flight initPromise)
    Store->>DB: Promise.all load settings, catalog, localBooks, progress, annotations, offline, lastBookId
    Store->>Store: rehydrateLocalBookBlobs() (idb-blob:// -> live blob: URLs)
    Store->>Store: Restore lastBook + activeAudioLang + saved positionMs/durationMs/speed
    Note over Store: Module-level loadedTrackKey starts as ""

    Store->>Plugin: engine.subscribe(onSnapshot)
    Plugin-->>Store: playbackState (only emitted if mediaItemCount > 0)

    alt Service is idle (no snapshot) or playing a different book
        Store->>Store: trackMatches = false -> ignore snapshot, keep restored Dexie positionMs
        Note over Store: First togglePlayPause() or seekTo() delegates to openBook() when loadedTrackKey != expectedKey
    else Service already holds same bookId:chapterIndex
        Store->>Store: !loadedTrackKey && snapTrackKey == curTrackKey -> trackMatches = true
        Store->>Store: Adopt loadedTrackKey = snapTrackKey without interrupting playback or wiping position
    end

    Store->>Store: refreshCatalog(false) + syncWithCloud()
```

### 3.2 `openBook` + `clipChapter` / `ClippingConfiguration` + `openSeq` Superseding

Fast taps across books or chapters trigger overlapping async steps (detail JSON fetch, ABS token resolution, cover palette extraction, and native `MediaController` binding). Dual sequence tokens (`openSeq` in JS and `loadRequestSeq` in Kotlin) ensure only the newest request can commit `loadedTrackKey` or mutate ExoPlayer.

```mermaid
sequenceDiagram
    participant User as User / UI
    participant Store as useVibeStore.openBook
    participant Net as Catalog / ABS Client
    participant Plugin as Media3AudioPlugin
    participant Exo as ExoPlayer (Media3 1.8.0)

    User->>Store: openBook(Book A, ch 0)
    Store->>Store: seq = ++openSeq (e.g. 1), loadedTrackKey = "__loading__"
    Store->>Net: await fetch(dataPath) / extractCoverAmbient()

    User->>Store: openBook(Book B, ch 3) (supersedes A)
    Store->>Store: seq = ++openSeq (e.g. 2), loadedTrackKey = "__loading__"

    Net-->>Store: Book A detail resolves
    Store->>Store: openSeq (2) != seq (1) -> abort silently

    Store->>Store: Compute startMs (skipIntroSec capped below durationMs - 1000)
    Store->>Store: Resolve offline localUri or transient attachAbsToken()
    Store->>Store: clipChapter = chapters.some(c => (c.startMs ?? 0) > 0 && c.url == ch.url)
    Store->>Plugin: setSpeed(speed, pitch) + setBookRules(rules)
    Store->>Plugin: loadAndPlay(track, startMs, autoPlay)

    Plugin->>Plugin: loadSeq = loadRequestSeq.incrementAndGet()
    Plugin->>Plugin: Cancel pendingLoadRunnable + resolve previous pendingLoadCall as superseded=true
    Plugin->>Plugin: Retry activePlayer() up to 20 x 180ms
    Note over Plugin: shouldClip = (clipChapter || startOffsetMs > 0) && durationMs > 0
    alt shouldClip == true (single-file M4B/CUE/Libby chapter)
        Plugin->>Exo: Build MediaItem with ClippingConfiguration(startOffsetMs, startOffsetMs + durationMs)
        Plugin->>Plugin: effectiveOffsetMs = 0, clipStartOffsetMs = startOffsetMs
        Plugin->>Exo: setMediaItem(item, startMs.coerceIn(0, durationMs))
    else Multi-file or unclipped track
        Plugin->>Exo: setMediaItem(item, startOffsetMs + startMs)
    end
    Plugin->>Exo: prepare(), playWhenReady = autoPlay
    Plugin->>Plugin: persistLastPlaybackSnapshot() + flushPendingServiceCommands()
    Plugin-->>Store: resolve(ok=true)
    Store->>Store: if openSeq == seq -> loadedTrackKey = "bookB:3"
```

### 3.3 Offline Progress & Annotation Sync

```mermaid
sequenceDiagram
    participant Store as useVibeStore
    participant Sync as sync-client.ts
    participant Q as Dexie (syncQueue)
    participant API as Cloudflare Worker (/v1/*)
    participant D1 as Cloudflare D1

    Note over Store,Sync: Periodic write (~5s) or bookmark/character mutation
    Store->>Q: Write canonical row to db.progress / db.bookmarks / db.characters
    Store->>Sync: pushProgressToCloud(nextProg) or pushAnnotationsToCloud(bookId, allBms, allChs)
    Note over Sync: Annotations split into chunks <= 190 KB / <= 500 items (Worker cap: 256 KB)

    alt Offline or network error or 5xx/429
        Sync->>Q: Upsert queue row ("progress:bookId" or "annotations:bookId")
    else HTTP 401 / 403
        Sync-->>Store: status 401/403 -> set syncAuthBlocked = true, syncStatus = "error"
    else HTTP 400 / 413
        Sync-->>Store: Do not requeue malformed/oversized payload
    else HTTP 200 OK
        Sync->>Q: Delete matching syncQueue row
    end

    Note over Store,D1: Reconciliation on init() or manual syncWithCloud(force)
    Store->>Sync: flushSyncQueue() (bypass 60s auth cooldown only if force=true)
    Sync->>API: PUT /v1/progress/:bookId & PUT /v1/annotations/:bookId
    API->>D1: Chunked batch (<= 100 stmts) ON CONFLICT LWW + tombstone tie-break
    API-->>Sync: ok / applied=false (stale_write)

    Store->>Sync: pullProgressFromCloud() -> GET /v1/progress
    Sync->>Store: Merge via compareProgressFreshness() / mergeProgress() -> db.progress.put()

    Store->>Sync: pushSessionsToCloud(top 200 newest) + pullSessionsFromCloud(limit 500)
    Sync->>Store: Merge sessions keeping Math.max(listenedMs)

    Store->>Sync: pullAnnotationsFromCloud(activeBookId)
    Sync->>Store: Apply each row only if shouldApplyAnnotationRow(cur, remote)
    Note over Store: Tie-break: deletedAt tombstone wins over live row (prevents resurrection)
    Store->>Store: Filter !deletedAt into bookmarksMap/charactersMap; set syncStatus
```

---

## 4. Persistence Schemas

### 4.1 Local Dexie IndexedDB (`apps/web/src/adapters/local-db.ts`)

Database name: **`vibeaudio_v2_db`** (current schema version: **5**). Closes automatically on `versionchange` so upgrades across tabs do not block.

#### Version History

- **v1**: `catalog`, `localBooks`, `safFolders`, `progress`, `bookmarks`, `characters`, `history`, `sessions`, `offlineChapters`, `settings`, `syncQueue`
- **v2**: adds `subtitles`, `bookRules`, `modelPacks`
- **v3**: adds `servers`
- **v4**: adds `ebooks`, `ebookSyncMaps`
- **v5**: adds `fileFingerprint` secondary index to `progress`, adds `localBlobs`

#### Complete v5 Table & Index Specification

| Table | Key Path / Primary Key | Secondary Indexes (exact Dexie spec) | Record Type | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `catalog` | `bookId` | `genre`, `title`, `author` | `LocalBookRecord` (`AudiobookItem & { cachedAt }`) | Remote catalog + persisted ABS/OPDS entries (tokens stripped before write) |
| `localBooks` | `bookId` | `localFolderUri`, `title` | `LocalBookRecord` | Browser imports store `idb-blob://` markers; Android SAF stores `content://` URIs |
| `localBlobs` | `key` (`${bookId}:${slot}`) | `bookId` | `LocalBlobRecord` (`key`, `bookId`, `blob`, `mimeType?`) | Persists real `Blob` binaries (`cover`, `file:0`, ...) across reloads |
| `safFolders` | `uri` | `addedAt` | `SafFolderEntry` | Persisted Android SAF tree grants and book counts |
| `progress` | `bookId` | `updatedAt`, `status`, `fileFingerprint` | `BookProgress` | Tracks `chapterIndex`, `positionMs`, `durationMs`, `activeAudioLang`, `manualStatus`, `playbackSpeed` |
| `bookmarks` | `id` | `bookId`, `chapterIndex`, `createdAt` | `BookmarkItem` | Soft-deleted via `deletedAt` tombstone for sync |
| `characters` | `id` | `bookId`, `name` | `CharacterEntry` | Soft-deleted via `deletedAt` tombstone for sync |
| `history` | `id` | `bookId`, `timestamp` | `HistoryJumpEntry` | Pruned to newest `50` entries (`pruneHistoryTable()`) |
| `sessions` | `id` (`${bookId}:${dayIso}`) | `bookId`, `dayIso` | `ListeningSession` | Flushed every `15_000 ms` of playback; tracks `savedBySpeedMs` & `savedBySilenceMs` |
| `offlineChapters` | `[bookId+chapterIndex]` | `bookId`, `status` | `OfflineChapterState` | Synced with `VibeDownloader` eviction callback |
| `settings` | `key` | *(none)* | `SettingEntry` (`key`, `value`) | Key-value prefs (`themePreference`, `audioEffects`, `queueBookIds`, `userEditedMetaMap`, `lastBookId`, etc.) |
| `syncQueue` | `id` (`${kind}:${bookId}`) | `kind`, `bookId`, `updatedAt` | `SyncQueueItem` (`kind: 'progress' \| 'annotations'`) | Coalesced offline retry queue |
| `subtitles` | `key` (`${bookId}:${chapterIndex}`) | `bookId`, `chapterIndex` | `SubtitleTrackRecord` | `source: 'imported' \| 'ai'`, `cues: SubtitleCue[]` |
| `bookRules` | `bookId` | *(none)* | `PerBookRules` | `skipIntroSec`, `skipOutroSec`, `repeatMode`, `repeatCount`, `endOfBookAction`, `showId3Titles` |
| `modelPacks` | `id` | `status` | `ModelPackRecord` | Local mirror of on-demand AI pack state |
| `servers` | `id` | `kind`, `label` | `RemoteServerConfig` | `audiobookshelf`, `opds`, `webdav` (secrets stay in `settings['serverTokens']`, never exported) |
| `ebooks` | `id` (`${bookId}:${lang}`) | `bookId`, `lang`, `format` | `EbookDocument` | Reflowable chapter/sentence JSON (`en` / `hi`) |
| `ebookSyncMaps` | `key` (`${bookId}:${lang}`) | `bookId`, `lang` | `EbookSyncMap` | `schemaVersion: 1`, `source: 'smil' \| 'forced_align' \| 'imported'` |

Helper exports: `todayIso()`, `getSetting<T>(key, fallback)`, `setSetting<T>(key, value)`.

### 4.2 Cloud D1 Schema (`packages/sync-api`)

`packages/sync-api/migrations/0001_init.sql` defines the base 5 tables (`users`, `book_progress`, `bookmarks`, `characters`, `listening_sessions`) plus 4 secondary indexes (`idx_progress_user_updated`, `idx_bookmarks_user_book`, `idx_characters_user_book`, `idx_sessions_user_day`). Live Worker queries in `packages/sync-api/src/index.ts` additionally read/write the evolved columns below:

| Table | Primary Key | Key Columns Queried by `src/index.ts` |
| :--- | :--- | :--- |
| `book_progress` | `(user_id, book_id)` | Base: `source_kind`, `chapter_index`, `position_ms`, `duration_ms`, `total_chapters`, `status`, `playback_speed`, `updated_at`. Evolved in Worker SQL: `file_fingerprint`, `manual_status`, `active_audio_lang`. |
| `bookmarks` | `id` | Base: `user_id`, `book_id`, `chapter_index`, `position_ms`, `label`, `note`, `created_at`, `deleted_at`. Evolved in Worker SQL: `file_name`, `quote_text`, `updated_at`. |
| `characters` | `id` | Base: `user_id`, `book_id`, `name`, `role_note`, `updated_at`. Evolved in Worker SQL: `first_heard_chapter_index`, `first_heard_ms`, `series_tag`, `deleted_at`. |
| `listening_sessions` | `id` | Base: `user_id`, `book_id`, `day_iso`, `listened_ms`, `updated_at`. Evolved in Worker SQL: `saved_by_speed_ms`, `saved_by_silence_ms`. |

Backup payloads (`buildPortableBackup()` / `restorePortableBackup()` in `sync-client.ts`) use `schemaVersion: 3` (accepting `2 | 3` on restore) and strip `SENSITIVE_SETTINGS_KEYS` (`syncPasskey`, `syncApiUrl`, `servers`, `serverTokens`, `absToken`, `webdavPassword`, `opdsPassword`). On `merge` restore, server endpoint origin changes or `allowLanHttp` escalations are blocked so imported backups cannot exfiltrate existing tokens.

### 4.3 Android Native SQLite (`vibe_rag.db` v2)

Owned by singleton `RagIndexManager` (`apps/android/app/src/main/java/com/vibeaudio/app/ai/RagIndexManager.kt`), configured with WAL + `PRAGMA busy_timeout = 5000`:
- Table: `transcript_cues(id, book_id, chapter_index, start_ms, end_ms, text, text_lower)`
- Index: `idx_cues_book_pos(book_id, chapter_index, end_ms)`
- Hard spoiler guard in every query: `(chapter_index < ? OR (chapter_index = ? AND end_ms <= ?))`.

---

## 5. State Invariants (`apps/web/src/stores/useVibeStore.ts`)

| Mechanism | Scope | Exact Invariant & Purpose |
| :--- | :--- | :--- |
| `loadedTrackKey` & `trackMatches` | Module-level (`''` \| `'__loading__'` \| `'${bookId}:${chapterIndex}'`) | Rejects stale engine ticks during cold launch and track switches so an old track's position never overwrites a newly opened book's Dexie progress. Adopts `snapTrackKey` on cold launch when `loadedTrackKey === ''` and `snapTrackKey === curTrackKey`. Remapped in `deleteFinishedFiles` when earlier chapters are removed; cleared if active file is deleted. |
| `openSeq` | Module-level monotonic counter | Incremented on every `openBook()`. Checked after every `await` (catalog fetch, ABS token lookup, `extractCoverAmbient`, `setSpeed`, `setBookRules`, `loadAndPlay`). Only the winning `openSeq` commits `loadedTrackKey`; failures restore `prevLoadedTrackKey` only if still the latest call. Mirrors native `loadRequestSeq` in `Media3AudioPlugin.kt`. |
| `langSwitchSeq` | Module-level monotonic counter | Incremented on every `switchAudioLanguage(lang)`. Confirmation toast fires only if `langSwitchSeq === mySeq && openSeq === seqBeforeOpen + 1` and the store is still on the target `bookId`/`nextIdx`. |
| `aiCuesBuffer` | `Map<string, SubtitleCue[]>` keyed by `${bookId}:${chapterIndex}` | Accumulates streaming native AI cues even when `SubtitlesAiSheet` is closed or before `importSrtText()` finishes persisting to Dexie, selecting the longest list among buffer, `liveAiCues`, and `subtitleMap` before deduplicating within `1200 ms` windows. Cleared on `done`, `error`, or `paused`. |
| `editingBookmarkBookId` | Store field (`string \| null`) | Set by `openBookmarkEditor(bookmarkId, bookId)` and `openQuoteCard(bookmarkId, bookId)`, cleared on `closeSheet()`. Ensures `BookmarkQuoteSheet` edits/deletes/renders notes from `NotesView` against the bookmark's owning book instead of `currentBook`. |
| `migrateBookFingerprint(oldBookId, newBookId)` | Atomic Dexie `rw` transaction | Triggered when SAF scanning finds a matching `fileFingerprint` (SHA-256 of first 64 KB + size + duration) for a renamed/moved book. *Note: source comment says "10-table", actual transaction migrates **12 stores**:* `progress`, `bookmarks`, `characters`, `bookRules`, `subtitles`, `ebooks`, `ebookSyncMaps`, `history`, `sessions` (merging via `Math.max`), `offlineChapters`, `syncQueue` (re-keying `id` and `payload.bookId`), and `settings` (`queueBookIds`, `userEditedMetaMap`, `lastBookId`). |
| `dehydrateLocalBook(book)` | Module-level helper + `activeBlobUrls` / `blobUrlToMarker` | Maps ephemeral live `blob:` URLs back to persistent `idb-blob://${bookId}:${slot}` markers before writing `db.localBooks` (used in `updateBookMetadata` and `rescanSafFolders`). `rehydrateLocalBookBlobs()` mints fresh `blob:` URLs during `init()` and `reloadFromDb()`. Re-imports revoke stale unused URLs while protecting currently playing URLs. |
| `autoDeleteFinished` | `onChapterEnded()` handler | Deletes a finished downloaded chapter **only** when all 6 conditions hold: `autoDeleteFinished` enabled, `repeatMode !== 'file'`, `repeatMode !== 'book'`, `!finishedUsedElsewhere` (single-file M4B/CUE guard), `!finishedHasBookmark` (protects bookmarked chapters), and `offlineMap[key]?.status === 'downloaded'`. Deletes native file via `VibeDownloader.deleteChapterFile()` first and aborts Dexie row deletion if `!del?.deleted`. Manual `deleteFinishedFiles()` enforces remaining-chapter URI protection and decoded basename bookmark protection. |
| `syncWithCloud(force = false)` | Store action | Returns immediately with `syncStatus: 'local'` when no passkey is configured. Respects `syncAuthBlocked` for `60_000 ms` unless `force = true`. Executes `flushSyncQueue()` -> `pullProgressFromCloud()` -> bidirectional `sessions` sync -> `pullAnnotationsFromCloud(activeBookId)`. Sets `'synced'` only when all stages succeed; otherwise `'pending'` (if `syncQueue.count() > 0`) or `'error'`. |

---

## 6. Design System Summary (`Atelier Editorial × Ceramic Chrome`)

Defined in `apps/web/src/design-system/tokens.css` (header: `VibeAudio v4.0.3 — Atelier Editorial Design Tokens`), paired with self-hosted variable fonts in `apps/web/src/main.tsx`.

### 6.1 Color Tokens (Paper Light / Warm Charcoal / AMOLED Black)

| Token | Light (`:root`) | Dark (`[data-theme='dark']`) | AMOLED (`[data-theme='amoled']`) |
| :--- | :--- | :--- | :--- |
| `--canvas` | `#efeae0` | `#12100f` | `#050505` |
| `--surface-elevated` | `#f8f4ec` | `#1c1917` | `#0e0d0c` |
| `--surface-sunken` | `#e4ddd0` | `#26221f` | `#181614` |
| `--glass-chrome` / `--glass-sheet` | `#f8f4ec` / `#f8f4ec` | `#1c1917` / `#191614` | `#0e0d0c` / `#0c0b0a` |
| `--ink-primary` | `#1c1814` | `#f5efe6` | `#f5efe6` |
| `--ink-secondary` | `#534a40` | `#b6aca2` | `#bbb1a7` |
| `--ink-tertiary` | `#605549` | `#a89d93` | `#a59b91` |
| `--accent` / `--accent-2` | `#96370d` / `#b54514` | `#e89b54` / `#d1823b` | `#f0a45c` / `#d68538` |
| `--accent-ink` | `#faf6ee` | `#171310` | `#0c0a08` |
| `--success` | `#246840` | `#63c987` | `#63c987` |
| `--warning` | `#7d4505` | `#f0a84b` | `#f0a84b` |
| `--danger` | `#9f261e` | `#f26e65` | `#f26e65` |
| `--grain-opacity` | `0.025` | `0.036` | `0` |

### 6.2 Typography Stack

All three semantic stacks include `'Noto Serif Devanagari'` (weights `400`, `500`, `600`, `700` imported from `@fontsource/noto-serif-devanagari`) so Hindi text renders seamlessly alongside Latin without fallback metric jumps:

- `--font-display`: `'Newsreader Variable', 'Noto Serif Devanagari', Georgia, serif` (`.font-display`: `font-optical-sizing: auto; letter-spacing: -0.022em`)
- `--font-ui`: `'Inter Variable', 'Noto Serif Devanagari', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
- `--font-mono`: `'JetBrains Mono Variable', 'Noto Serif Devanagari', ui-monospace, monospace` (`.font-mono-num`: `font-variant-numeric: tabular-nums`)

### 6.3 Ceramic Chrome, Physical Book Jackets & Motion

- **`.liquid-glass` / `.liquid-glass-sheet`**: Opaque ceramic chrome using `--glass-chrome`/`--glass-sheet`, `1px` `--glass-border`, multi-layer `--glass-shadow`, and a subtle specular `::after` gradient (zero dead GPU `backdrop-filter` overhead). `[data-blur='off']` disables aurora opacity and flattens shadows for low-end devices.
- **`.hardcover-jacket`**: Physical spine crease (`::before`), diagonal sheen (`::after`), layered page-edge offset shadows (`--book-shadow`, `--book-shadow-lg`).
- **Aurora Drift**: Three pure CSS radial-gradient layers (`va-aurora-drift-1/2/3`, 22s/26s/30s); automatically paused in `.aurora-paused`, `[data-theme='amoled']`, `[data-blur='off']`, and `@media (prefers-reduced-motion: reduce)`.

### 6.4 Safe-Area, `inert` Layering & Accessibility Conventions

- **Android 15 edge-to-edge safe areas**: `MainActivity.java` listens to `WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()`, converts px to dp, and injects `--android-safe-top` and `--android-safe-bottom` into the WebView (also queried by `Media3Audio.getSystemInsets()`). CSS resolves `--safe-top: max(env(safe-area-inset-top, 0px), var(--android-safe-top))` and matching `--safe-bottom`. `App.tsx` renders a top status-bar gradient floor and a multi-stop `calc(184px + var(--safe-bottom))` bottom gradient floor.
- **Focus & `inert` overlay stack** (`apps/web/src/App.tsx`): `<main>` intentionally has **no** `z-index` stacking context so fixed menus inside `LibraryView` escape the dock/tab bar. When `hasOverlay = playerOpen || Boolean(activeSheet) || driveModeOpen || readerOpen`, background `<main>`, `MiniPlayerDock`, and `FloatingTabBar` receive both `inert` and `aria-hidden`. `NowPlayingView` becomes `inert` under sheets/drive/reader; `PlayerSheets` becomes `inert` under drive/reader. Both Android hardware `backButton` and desktop `Escape` unwind identically: `readerOpen` -> `driveModeOpen` -> `activeSheet` -> `playerOpen` -> non-`listen` tab -> `CapApp.exitApp()`.
- **Accessibility**: `2px solid var(--accent)` `:focus-visible` outlines (`outline-offset: 2px`), `<MotionConfig reducedMotion="user">` + CSS reduced-motion clamp (`0.01ms`), `role="dialog"` + `aria-modal="true"` on sheets/reader, `role="status"` + `aria-live="polite"` toast, `role="alert"` startup error banner, `aria-current="page"` on `FloatingTabBar`, and `h-12 w-12` (`48px`) hit targets on primary dock/sheet controls (secondary compact controls in `ImmersionReaderView` use `h-10 w-10` / `min-h-[38px]` toast action).

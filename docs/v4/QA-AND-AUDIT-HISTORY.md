# VibeAudio v4 — QA, DeepADB Audit Chronicle & Root-Cause Postmortems

> **Device under test:** Poco F5 (`4b973050` / `23049PCD8I` / `marblein`), **Android 15 (SDK 35)**, **HyperOS 3 (`OS3.0.2.0.VMRINXM`)**, `1080×2400 @ 450dpi` (`sw384dp`), non-root, SELinux Enforcing.
> **Primary sources:** `docs/qa/VibeAudio-v4-DeepADB-Audit-Report.md`, `docs/qa/VibeAudio-v4-UI-UX-Master-Audit.md`, `walkthrough.md`, `vibeaudio_v4_pass3_bug_ledger.md`, and live Vitest execution (2026-12-30).

---

## 1. Verification Chronicle (Passes 1–4)

| Phase / Pass | Focus & Scope | Key Outcomes |
| --- | --- | --- |
| **Pass 0 / Baseline (`v4.0.0` → `v4.0.1`)** | First DeepADB live audit + 5 parallel subagents (`docs/qa/VibeAudio-v4-DeepADB-Audit-Report.md`) | Caught Android 15 cold-start Tasker FGS crash (`PID 27821`), `syncApiUrl` backup exfil, `.liquid-glass` overlay breakage, `NowPlayingView` bottom clipping (`9dp`), `VibeDownloaderPlugin` traversal/SSRF, JS-only sleep timer, `943.26 kB` single Vite chunk, and `14` Android lint errors. Fixed all P0/P1 items in `v4.0.1` (`lintDebug` → `0 errors / 23 warnings`, `15/15` Vitest pass). |
| **UI/UX Master Audit (`v4.0.2` → `v4.0.3`)** | Paper Light, Charcoal Dark, AMOLED, HyperOS 3 notification & Dynamic Island (`docs/qa/VibeAudio-v4-UI-UX-Master-Audit.md`) | Audited WCAG AA contrast, Devanagari typography (`Noto Sans/Serif Devanagari`), `< 44px` touch targets, `StudioEqualizer` dot alignment, and 6 P0 button bugs (cue `Save`, `-5s/+5s` trim, End-of-Book action, narrow hero overflow, `28px` grid `⋮`, missing offline buttons). Applied across `v4.0.3` before Phase 2/3/Reader. |
| **Pass 1 — Next Alpha Remediation (Phases 2, 3 & Final Reader)** | `sherpa-onnx` (`v2.0.1` → `v2.0.4`), Model Packs, `ffmpeg-kit-audio:8.1.7`, ABS/OPDS/WebDAV, `NanoHTTPD`, Immersion Reader (`kruti-dev.ts`, `ebook-sync.ts`, `pdfjs-dist@6.5.438`) | Applied `16×P0 / 29×P1 / 26×P2 / 14×P3` fixes: `SafeUriResolver.kt`, `NeuralDenoiserProcessor.kt` 16 kHz LPF pre-resample, `ClipData.newRawUri`, single notification slot `1001`, `zod 4.6.7`, `0002_v4_audit_fixes.sql`, strict CSP, `DataView` MP4 `chpl` parser (removed `mp4box`). |
| **Pass 2 — Deep Bug Hunt & Pentest** | 5 parallel read-only specialist audits + `npm audit` on top of `18c366f` | Hardened `Media3AudioService` `tasker_token` / `internal_widget_secret` auth, `AudioTagEditor` rollback, `UsbBackupWorker` atomic `.va_part`, `OpusBatchWorker` async cancel, `VibeAiPlugin` `applicationContext` leak, `abs-client` token stripping, `restorePortableBackup` origin guard, `inert` sheet overlays, and `HardcoverJacket` crop. |
| **Live Simulation (Pre-Pass 3)** | Full real-user simulation on Poco F5 (`HP1 ↔ Siddharth ↔ Annihilation of Caste`, Studio, Reader, ASR, Ask Book, Notes, Power Tools) | Uncovered **Capacitor `PluginCall.getLong()` silent `0L` trap** (`PluginCallExt.kt`), Whisper native heap retention (`508.8 → 54.7 MB`), CBR MP3 seeking flag, sticky sheet tablists, `BookCard` `⋮` placement, and `ImmersionReaderView` false `Jump to Audio` pill. |
| **Pass 3 + Pass 4 — Full Bug Hunt & Regression Verification** | 3 specialist ledgers (`vibeaudio_v4_pass3_bug_ledger.md`: `4×P0 / 20×P1 / 16×P2`) + 14 Pass 4 regressions + live re-audit | Fixed cold-start `0:00` wipe, M4B `ClippingConfiguration` & `chapterOffsetMs`, `SafeUriResolver` `:` root tree-ID bug, tombstone resurrection, `sync-api` `.xxxZ` normalization, `sync-client` `classifyHost` & `O(N)` chunking, `RulerScrubber` fast-tap lock, `DriveModeView` cold `Undo`, and `HistoryRescueSheet` `Ch 1 · 7:47` labels. |

---

## 2. Concrete Metrics Across Passes (`Poco F5 4b973050`, Android 15 HyperOS 3)

| Metric | Baseline (`v4.0.0`) | `v4.0.1` | Pass 1 (Alpha) | Pass 2 | Live-Sim (Whisper) | Pass 4 (Latest Verified) |
| --- | --- | --- | --- | --- | --- | --- |
| **Cold launch** | — | — | `998 ms` (`984 → 913 ms` post-patch) | `986 ms` | `997 ms` | **`959–1065 ms`** (`~0.96–1.06s`) |
| **Total PSS** | `200.5 MB` | `178.6 MB` | `198.4 MB` (`188.3 MB` post-patch) | — | `719.7 MB →` **`282.6 MB` (`-61%`)** | Healthy post-ASR baseline |
| **Native Heap (post-ASR)** | — | — | `29.8 MB` (`23.2 MB` idle) | — | `508.8 MB →` **`54.7 MB` (`-89%`)** | ONNX arena freed in `finally` |
| **Graphics memory** | `64.8 MB` | `54.7 MB` | `61.6 MB` (`61.9 MB` post-patch) | — | — | — |
| **Janky frames** | `6.51%` (`25%` burst) | — | — | — | **`3.49%`** | — |
| **GPU frame p50 / p99** | p99 `53–129 ms` | p99 `3 ms` | — | — | **p50 `3 ms`** | — |
| **High input latency frames** | `2204` | `2` | — | — | — | — |
| **Notification slot** | Duplicate risk | Slot `1001` | Single slot `1001` (zero `4101`) | Single slot `1001` | Single slot `1001` | Single slot `1001` |
| **Main Vite chunk (gzip)** | `943.26 kB` raw | `369.13 kB` (`108.56 kB` gz) | `110.45–112.59 kB` gz | `113.47 kB` gz | `113.55 kB` gz | `117.41 kB` gz |
| **Debug APK size (`arm64-v8a`)** | `9.52 MB` (no AI/PDF) | — | `62.99 MB → 75.87 MB` (offline PDF.js cmaps/fonts) | `75.87 MB` | — | — |
| **Android `lintDebug`** | `14 err / 37 warn` | `0 err / 23 warn` | `0 err / 26 warn` | `0 err / 25 warn` | — | `BUILD SUCCESSFUL` (`0` Kotlin warn) |
| **Crashes / App SELinux denials** | `1` FGS crash | **`0 / 0`** | **`0 / 0`** | **`0 / 0`** | **`0 / 0`** | **`0 / 0`** |
| **Resampler spam / JS errors** | — | — | **`0 / 0`** | **`0 / 0`** | **`0 / 0`** | **`0 / 0`** |

*(Current Android build metadata in `apps/android/app/build.gradle`: `versionName "4.2.0"`, `versionCode 20002`, `sherpa-onnx:v2.0.4`, `media3:1.8.0`, `ffmpeg-kit-audio:8.1.7`, `abiFilters 'arm64-v8a'`.)*

---

## 3. Top Root-Cause Postmortems

1. **Capacitor `PluginCall.getLong()` Silent `0L` Trap**
   - *Symptom:* `seekTo`, `loadAndPlay` (`startOffsetMs`/`durationMs`/`startMs`), `previewSeek`, `startLookaheadSubtitles`, `askBook` (`maxPositionMs`), `exportAudioClip` (`startMs`/`endMs`), `fingerprintFile`, and `enforceCacheCap` silently snapped to `0`.
   - *Root cause:* `org.json.JSONObject` parses JS numbers `< 2,147,483,647` as `Integer`, while Capacitor's `PluginCall.getLong()` checks `value instanceof Long` only and otherwise returns `defaultValue` (`0L`).
   - *Fix:* Added `PluginCallExt.kt` (`optLongSafe()` and `optIntSafe()`) handling `Long`, `Number` (with `isFinite()` guard), and `String`, and replaced all 12 `call.getLong()` sites across `Media3AudioPlugin.kt`, `VibeAiPlugin.kt`, `SafLibraryPlugin.kt`, `VibeDownloaderPlugin.kt`, and `VibeToolsPlugin.kt`.

2. **Cold-Start `playbackState` `0:00` Wipe**
   - *Symptom:* `DriveModeView` showed `0:00 / 31:46` after cold launch even though saved position was `7:17`, and overwrote Dexie/Cloud state.
   - *Root cause:* `Media3AudioPlugin.handleOnResume()` emitted `{ positionMs: 0, durationMs: 0 }` when ExoPlayer had 0 loaded items, and `useVibeStore` bypassed the track guard when `!loadedTrackKey`.
   - *Fix:* Guarded `emitPlaybackState()` on `p.mediaItemCount <= 0` (`Media3AudioPlugin.kt:247`), hydrated state via `syncFromService()`, adopted live `snapTrackKey` on Activity recreate, and verified `7:17 → 7:32 → 7:47` preservation live.

3. **`SafeUriResolver` `primary:` / SD Root Tree-ID Bug**
   - *Symptom:* Root-level SAF grants (`primary:`) broke `AudioTagEditor`, `LocalCastHttpServer`, `deleteFinishedFiles`, and allowed `UsbBackupWorker` to recurse into its own destination folder.
   - *Root cause:* Prefix check appended `"/"` unconditionally (`"$treeId/"`), missing document IDs like `"primary:Audiobooks/..."` where `treeId` already ends with `":"`.
   - *Fix:* `SafeUriResolver.kt:94,113` and `SafLibraryPlugin.kt:55` compute `val prefix = if (treeId.endsWith(":")) treeId else "$treeId/"` in both `isUnderPersistedSafTree()` and `isTreeInsideOrEqual()`.

4. **`sherpa-onnx` `44.1 → 16 kHz` Resampler Churn**
   - *Symptom:* ~320 C++ resampler allocations/sec and `Creating a resampler: 44100 -> 16000` log spam during GTCRN / DPDFNet playback.
   - *Root cause:* Passing non-16 kHz audio straight into `OfflineSpeechDenoiser.run()` forced internal resampler recreation on every ExoPlayer audio buffer.
   - *Fix:* Added persistent per-channel 1-pole LPF (6.5 kHz anti-alias) + reusable scratch `FloatArray` linear resampler in `NeuralDenoiserProcessor.kt:148-183` (including `< 16 kHz` upsampling), reducing warning count to **`0`** across 9 rapid `Off ↔ GTCRN ↔ DPDFNet` toggles.

5. **Android 15 `ChooserPreview` `Permission Denial`**
   - *Symptom:* Sharing an exported FFmpeg `.m4a` clip via `Intent.createChooser` threw `Permission Denial` in Android 15 `ChooserPreview`.
   - *Root cause:* `EXTRA_STREAM` alone does not propagate read URI grant to `ChooserPreview` without matching `ClipData`.
   - *Fix:* Attached `clipData = ClipData.newRawUri("", shareUri)` alongside `FLAG_GRANT_READ_URI_PERMISSION` in `VibeToolsPlugin.kt:169-170` and narrowed `file_paths.xml` strictly to `cacheDir/clips/`.

6. **Whisper ONNX Native Arena Retention**
   - *Symptom:* After running `LookaheadAsrWorker`, Native Heap remained at **`508.8 MB`** and Total PSS hit **`719.7 MB`**.
   - *Root cause:* `OfflineRecognizer` stayed resident after transcription finished.
   - *Fix:* Released `recognizer?.release()` in `finally` inside `LookaheadAsrWorker.kt:405-412` whenever `!keepRecognizerLoaded`, cutting Native Heap to **`54.7 MB` (`-89%`)** and Total PSS to **`282.6 MB` (`-61%`)**.

7. **M4B `chapterOffsetMs` & `ClippingConfiguration`**
   - *Symptom:* Single-file embedded M4B/M4A chapters ran straight past chapter end boundaries, and `LookaheadAsrWorker` transcribed Ch 1 instead of the active chapter.
   - *Root cause:* `loadAndPlay()` lacked `MediaItem.ClippingConfiguration`, and AI subtitle calls omitted `ch.startMs` offset.
   - *Fix:* Built `ClippingConfiguration(startPositionMs, endPositionMs)` in `Media3AudioPlugin.kt:348-355` when `(clipChapter || startOffsetMs > 0L) && durationMs > 0L`, wired `chapterOffsetMs` through `VibeAiPlugin.kt:171,205` / `LookaheadAsrWorker` (emitting chapter-relative cues), and wired `startOffsetMs` into `OvernightSrtWorker`.

8. **SQLite Variable-Width ISO Timestamp Comparison**
   - *Symptom:* Last-write-wins (LWW) comparisons in D1 could misorder rows when mixing `...00Z` vs `...00.5Z` vs `...00.500Z`, and equal-timestamp syncs risked resurrecting deleted bookmarks/characters.
   - *Root cause:* SQLite compares `TEXT` timestamps lexicographically; variable fractional lengths break chronological ordering.
   - *Fix:* Enforced `normalizeUtcIso()` / `isoDateSchema` `.transform()` (fixed `.xxxZ` width) and `maxIsoTimestamp()` + tombstone-wins SQL `WHERE` tie-breaks across `packages/sync-api/src/index.ts`.

---

## 4. Automated Test Inventory (Live-Verified, 2026-12-30)

### Vitest Suites — **8 Files / 43 Tests Passing (`0` Failures)**

| File | Environment | Tests | Lines | Coverage Highlights |
| --- | --- | ---: | ---: | --- |
| `packages/core/src/core.test.ts` | `node` | 11 | 129 | `encodeSafeUrl`, YouTube filtering, `naturalCompare`, auto-rewind ladder, `deriveBookStatus`, `mergeProgress` LWW, history dedup, `formatTimecode`, unhosted URL filter, unknown duration readout, Kruti Dev glyphs |
| `packages/core/src/ebook-sync.test.ts` | `node` | 3 | 74 | Real HP1 Hindi Kruti Dev conversion, `matchChapterNumber` (skipping Opening Credits offset & Devanagari), 4-tier sync (`estimated` / `live_fuzzy` / `exact_aligned`) |
| `packages/core/src/v4-parsers.test.ts` | `node` | 6 | 155 | SRT BOM/Hindi round-trip, CUE / OverDrive XML / Libby `openbook.json`, SABP XML round-trip, pitch/time-saved/page-match/readout helpers, 50-entry history cap, spoiler-free Ask Book (`endMs <= maxPositionMs`) |
| `apps/web/src/adapters/ebook-loader.test.ts` | `happy-dom` | 3 | 67 | EPUB3 SMIL clock parsing, SMIL XML `<par>` extraction, `MODEL_PACK_CATALOG` alignment (`gtcrn`, `dpdfnet`, `silero-vad`, `whisper-*`, `indic-conformer-hi`) |
| `apps/web/src/adapters/sync-client.test.ts` | `happy-dom` | 2 | 17 | `isValidHttpsOriginUrl()` public HTTPS accept vs HTTP / localhost / loopback / `.local` / `javascript:` reject |
| `apps/web/src/adapters/servers/servers.test.ts` | `happy-dom` | 4 | 77 | `isValidServerUrl()` LAN HTTP opt-in guard, ABS item mapping, OPDS 1.2 Atom XML & 2.0 JSON (`javascript:` link rejection), WebDAV `PROPFIND` XML |
| `apps/web/src/domain/audit-regressions.test.ts` | `happy-dom` | 7 | 128 | Kruti Dev decimal/percent protection, Devanagari digits & compound Hindi chapters, mixed timed/untimed `findActiveSentence` + `NaN`, multi-file CUE / Libby `#t=` / XML entities, WebVTT `NOTE` & ASS tag strip, `formatProgressReadout` `NaN` guards, IPv6/metadata/octet SSRF & tombstone tie-break |
| `packages/sync-api/src/index.test.ts` | `node` (mock D1) | 7 | 291 | CORS fail-closed, `503`/`401` passkey guard, progress LWW & `manualStatus`/`fileFingerprint`, cross-book `ON CONFLICT(id)` isolation, `PUT/GET /v1/sessions`, `/v1/proxy` SSRF/port/R2 blocks, cached metadata immutable-header cloning |

**Live run commands:**
- `npm run v2:test` → **7 passed (7), 36 passed (36)** (`12.15s`, Vitest `v2.1.9`)
- `node ../../apps/web/node_modules/vitest/vitest.mjs run --environment node src/index.test.ts` (from `packages/sync-api`) → **1 passed (1), 7 passed (7)** (`7.99s`)

### Android & Legacy Suites

- **Android template stubs (no Kotlin JUnit/Robolectric suite yet):**
  - `apps/android/app/src/test/java/com/getcapacitor/myapp/ExampleUnitTest.java`
  - `apps/android/app/src/androidTest/java/com/getcapacitor/myapp/ExampleInstrumentedTest.java` (updated to assert `com.vibeaudio.app`)
- **Legacy v1 Node test suite:** Root `tests/*.test.mjs` covers the archived v1 `frontend/`/`backend/` codebase (tracked separately from v4; `docs/qa/VibeAudio-v4-DeepADB-Audit-Report.md` noted one pre-existing timer assertion failure in legacy `tests/player-lifecycle-token.test.mjs`).

---

## Sprint 1 (`72b4027`) & Sprint 2 (`VA-01` → `VA-26`) — Full Audit Remediation & Pass 7 Live Verification

Following Pass 5 (27-shot Poco F5 UX/simulation audit) and Gemini Neon's full static audit across `feat/v4-final-reader`:

### Key Engineering Fixes
- **Audio DSP & Neural Denoiser (`VA-01`, `VA-02`):** Replaced per-sample Smart Speed decimation in `VibeAudioProcessor.kt` with **20 ms contiguous silence frame skipping + 6 ms raised-cosine splice crossfade** (`onQueueEndOfStream()` flush). Fixed `NeuralDenoiserProcessor.kt` **Hann COLA overlap-add** alignment to crossfade `prevWet[i]` with `den[i]` over the exact same `[t-256, t)` window (1-hop 16 ms lookahead delay).
- **Security Hardening (`VA-03`, `VA-08`, `VA-11`, `VA-12`):** Flipped `tasker_require_token` default to **`true` (fail closed)** in `Media3AudioService.kt` & `VibeToolsPlugin.kt` (widgets keep working via `internal_widget_secret`). Added `clampServerTimestamp()` (`now + 5m` ceiling) and `429` sliding-window rate limiting to `packages/sync-api/src/index.ts`; replaced `github.com` / personal worker proxy entry with `raw.githubusercontent.com` / `objects.githubusercontent.com`. Moved Gemini BYOK key from URL query to `x-goog-api-key` header and enforced `classifyHost()` on OpenAI `baseUrl`. Moved `DEFAULT_SYNC_API_URL` to `VITE_SYNC_API_URL` (`.env.example`).
- **Native Share, Workers & Release R8 (`VA-06`, `VA-07`, `VA-09`, `VA-15`, `VA-18`, `VA-22`):** Added `saveAndShareFile()` (`FileProvider` + `ClipData.newRawUri`, `mainHandler.post` chooser launch, `pruneExportsDir()` `24h` / max `5` files). Guaranteed `onStatus("cancelled")`, `isStopped` check, `withTimeoutOrNull`, and `SystemForegroundService dataSync` manifest merge in `OvernightSrtWorker.kt` / `LookaheadAsrWorker.kt`, plus atomic `.words.json` merging. Cached per-folder cover checks in `OpusBatchWorker.kt` and cleaned failed 0-byte `.va_part` files in `UsbBackupWorker.kt`. Migrated all **16** remaining `call.getInt` calls to `optIntSafe`. Enabled **`minifyEnabled true` + `shrinkResources true`** for `release` with full keep rules in `proguard-rules.pro`.
- **State, Backup, Parsers & Performance (`VA-04`, `VA-05`, `VA-10`, `VA-13`–`VA-17`, `VA-19`–`VA-26`):** Added `BackupPreviewCard.tsx` (`schemaVersion: 2 | 3`, selective table clearing on `replace`, dynamic warning). `reloadFromDb()` pauses active engine and clamps `chapterIndex`. Converted **10** unparameterized `useVibeStore()` views/sheets to `useShallow` selectors (`syncPosMs` footer in `ImmersionReaderView`, `useMemo` on `filteredCues`). Hardened `stripRunningHeaderNoise`, deduplicated `findActiveSentence` hysteresis, ranked Unicode word-boundary `searchSpoilerFreeCues`, guarded `krutiDevToUnicode`, fixed `findActiveWordIndex` tail, `autoDeleteFinished` final-chapter handling, Web `navigator.wakeLock` in `DriveModeView`, custom `.va-range` sliders, `Thu..Wed` chart labels with minute counts + `h-7` heatmap, raised sub-44px controls, and wired `packages/sync-api` Vitest script into root `v2:test`.

### Verified Telemetry Progression (Poco F5 `4b973050`, Android 15 SDK 35)

| Metric | Pass 5 (`7d12c68`) | Pass 6 (`72b4027`, Sprint 1) | Pass 7 (`1484aeb`, Sprint 2) | Pass 8 (Sprint 3) | Pass 9 (Sprint 4 Live) |
| --- | --- | --- | --- | --- | --- |
| Live `Janky frames` | `11.62%` (`51/439`) | `2.04%` (`3/147`) | **`0.00%` (`0/145`)** | `5.76%` *(during Whisper)* | **`2.38%` (`1/42`)** *(Transcript scroll + Whisper)* |
| Frame Render (`p50 / p95 / p99`) | `10 ms` p50 | `10 / 14 / 19 ms` | **`7 / 10 / 11 ms`** | Cold `1646 ms` (`Wait 1686`) | **`10 / 16 / 21 ms`** · Cold **`893 ms`** (`Wait 895`) |
| Memory (`TOTAL PSS` / Native / GFX) | `208.3 / 35.4 / 64.3 MB` | — | **`191.5 / 28.3 / 55.3 MB`** | Cold idle `207.3 / 35.3 / 64.8 MB` | Post-Whisper **`255.1 / 49.7 / 67.1 MB`** *(from `632.8 / 443.0 MB` active!)* |
| APK Size (`Debug` / `R8 Release`) | `75.87 MB` / unminified | `75.87 MB` / unminified | `75.87 MB` / `62.72 MB` (`-17.3%`) | `75.87 MB` / `62.90 MB` | **`75.87 MB` / `62.90 MB`** *(`14/14` `.so` `0x4000`)* |
| Automated Tests | `43 + 7 = 50` | `46 + 7 = 53` | `53 + 8 = 61` (`10/10` files) | `56 + 8 = 64` (`11/11` files) | **`59 + 10 + 4 = 73` (`15/15` suites)** |
| Crashes / `resampler` / Thread Errors | `0 / 0 / 0` | `0 / 0 / 0` | **`0 / 0 / 0`** | **`0 / 0 / 0`** | **`0 / 0 / 0`** |

---

## Sprint 3 (Batches A → D) — Round-2 Audit Remediation (`REG-*` / `BUG-*`), R8 Hardening & Pass 8

Following Gemini Neon's Round-2 read-only audit against `1484aeb`, every real finding was verified against source and remediated across four batches (**false positive excluded:** `BUG-01` claimed `ModelPackCatalog.kt:146` had a 63-char SHA-256, whereas all **14** catalog hashes were verified as exact 64-char hex):

- **Batch A (P0 Crash & Sync/Backup Safety):**
  - `VibeAudioProcessor.kt` (`REG-01`, `REG-02`): Allocates `extraFrameBytes` when `useSmart || hasResidualSmart` and flushes residual `smartFramePos > 0` **before** reading `inputBuffer` (and before fast-path return), eliminating the `BufferOverflowException` crash and reversed audio chronology on mid-frame Smart Speed toggles. Resets denoiser state when `monoEnabled` or channel count changes.
  - `packages/sync-api/src/index.ts` (`REG-07`, `REG-08`): Clamps inside `maxIsoTimestamp()` to `Date.now() + MAX_FUTURE_SKEW_MS`, moves failed-auth `429` rate limiting into the `/v1/*` bearer-auth middleware (`v1authfail:${clientIp}`), caps `rateBuckets` at `MAX_RATE_BUCKETS = 5000` with oldest-key eviction, and trusts `X-Forwarded-For` only when `env.ENV === 'dev'`.
  - `sync-client.ts` & `BackupPreviewCard.tsx` (`REG-09`, `REG-10`): `authedFetch()` fails closed when `!apiUrl || !isValidHttpsOriginUrl(apiUrl)` (prevents leaking `Bearer <passkey>` to relative `/v1/...`). `restorePortableBackup(mode='replace')` clears optional tables (`bookRules`, `subtitles`, `ebooks`, `ebookSyncMaps`, `history`) **only when `length > 0`**, enqueues restored progress rows into `db.syncQueue` when signed in, and switches settings restore to an explicit `ALLOWED_BACKUP_SETTINGS_KEYS` allowlist.
- **Batch B (DSP, Media3, Android Auto, Widgets, ABS & Store Races):**
  - `NeuralDenoiserProcessor.kt` (`REG-02`): Periodic Hann divisor (`olaFrameSize = 512`) for exact COLA, OLA reset on `n < olaHopSize`, and safe copy/trim (never warp-resampling) on `den.size != padded.size`.
  - `Media3AudioService.kt` (`BUG-05`, `BUG-06`): Fixes unclipped M4B Chapter 0 boundary detection (`currentOffsetMs > 0L || (p.duration > 0L && p.duration > chapterDur + 1000L)`) and adds `unbounded: Boolean = false` to `readAutoLibraryItems()` for Android Auto full-catalog lookups/search.
  - `VibeAudioWidgets.kt` (`BUG-07`): Enforces `isPublicHttpsCoverUrl()` (HTTPS-only + `InetAddress` public-IP check) and `pruneWidgetCovers()` LRU cap (`20` files).
  - `PowerToolsSheet.tsx` & `StudioControls.tsx` (`BUG-02`, `BUG-08`, `REG-14`): Computes whole-book Audiobookshelf progress (`isLastChapter && curSec >= durSec * 0.96`), disables `Allow local LAN HTTP` toggle on Android with HTTPS guidance (`VibeToggle` `disabled` prop), surfaces the Tasker **`token`** extra hint, and reads `positionMs`/`durationMs` lazily via `useVibeStore.getState()`.
  - `useVibeStore.ts` (`REG-12`, `REG-13`, `BUG-03`, `BUG-04`, `BUG-09`–`BUG-11`): Splits `reloadFromDb({ preservePlayback })` so SAF rescans preserve live playback/timers (and destructive reloads clear missing `currentBook`, restore `activeAudioLang`, and clear AI buffers); honors `saved.activeAudioLang` in `openBook()`; adds `syncInFlight` mutex + functional `set((st) => ...)` merges in `syncWithCloud()`; guards `probeChapterDurations` with `openSeq`; rolls back native audio state in `setEffects()`; writes `source: 'ai'` subtitles directly without `importSrtText` round-trip; merges `rescanSafFolders()` against fresh state; cleans phantom Dexie offline rows when disk file is already absent.
- **Batch C (Workers, Parsers, Perf & UX):**
  - `OvernightSrtWorker.kt` & `VibeToolsPlugin.kt` (`REG-04`): Computes `chunkSec = ((targetEndMs - offsetMs + 999L) / 1000L).toInt().coerceIn(1, 180)` and clears persisted `offset_${bookId}_${chapterIndex}_*` keys on cancel.
  - `LookaheadAsrWorker.kt` (`REG-03`): Replaces regex word-merge with `org.json.JSONArray`/`JSONObject`, composite key `"$sMs:$eMs:$word"`, and atomic `.tmp` rename.
  - `UsbBackupWorker.kt` (`REG-06`), `SafLibraryPlugin.kt` (`BUG-13`), `SubtitlesAiSheet.tsx` (`BUG-14`): Unconditional `.va_part` cleanup on failed swap; per-file `MediaMetadataRetriever` with `400`-chapter cap; `indexedWatermarkRef` skipping redundant Ask Book SQLite re-indexing.
  - `kruti-dev.ts` (`REG-11`), `web-audio-engine.ts` (`BUG-12`), `App.tsx` (`REG-14`), `AudioStudioSheet.tsx` & `SleepGesturesSheet.tsx` (`REG-15`), `DriveModeView.tsx` (`REG-16`), `ImmersionReaderView.tsx` (`BUG-15`), `BookmarkQuoteSheet.tsx` & `CharactersSheet.tsx` (`BUG-16`): Fixes `"Plan A"` capture group, clamps silence-skipper jumps to `trackEndSec`, unmounts hidden `HomeView`, applies `.va-range` to remaining 4 sliders + `min-h-[40px]` repeat pills, attaches WakeLock `'release'` listener, isolates `Aa` popover `Escape` + switches `viewMode` on import, adds cleanup refs on 4s confirm timers + explicit `"Confirm"` label in `BookmarkQuoteSheet`.
- **Batch D (R8 Hardening & Regression Tests):**
  - `proguard-rules.pro` & `apps/android/app/build.gradle` (`REG-05`): Adds keep rules for `kotlin.Metadata`, `MainDispatcherFactory`, `CoroutineExceptionHandler`, and `okhttp3.**`, plus optional env-driven `signingConfigs.release` (`VIBEAUDIO_KEYSTORE_PATH`).
  - New regression tests: `apps/web/src/domain/sprint3-regressions.test.ts` (3 tests: `REG-09`, `REG-10`, `REG-11`) and extended `packages/sync-api/src/index.test.ts` (year-2099 annotation clamp `REG-07`, `/v1/progress` brute-force `429` `REG-08`).
- **Pass 8 Live Highlights:** Rapid Smart Speed toggle (`Off → Gentle → Normal → Fast → Off`) ran with **0 crashes** / **0 `BufferOverflowException`** / **0 `Creating a resampler`**. Charging device also exercised **`OvernightSrtWorker`** live as an Android 15 `SystemForegroundService` **`dataSync`** (`foregroundId=4207`, `types=0x00000001`, **0 crashes**; temporary Whisper arena spiked `Native Heap` to `605 MB` and Reader `gfxinfo` to `5.76%` during concurrent transcription, returning to `207.3 MB` PSS / `35.3 MB` Native Heap on cold idle). *Note:* `05b_https_only_form.png` missed the `+ Add` button tap, so the Android HTTPS-only form note (`BUG-02`) was verified by TypeScript/build rather than screenshot.

---

## Sprint 4 (Batches A → D) — Round-3 Audit Remediation (`REG-*` / `NAT-*` / `STA-*` / `SEC-*` / `PAR-*` / `UX-*` / `REL-*`)

Following Gemini Neon's Round-3 read-only audit against `77f279d`, **24 / 24 findings were confirmed real** directly in source (zero false positives) and remediated across four batches:

- **Batch A (Security & Data-Loss Blockers):**
  - `SafeNetGuard.kt` *(new)* + `VibeDownloaderPlugin.kt` + `VibeAudioWidgets.kt` (`REG-04`): Extracted shared `isDisallowedAddress()` / `publicOnlyDns` (loopback, RFC 1918, CGNAT `100.64/10`, IPv6 ULA `fc00::/7`, 6to4, Teredo, NAT64 `64:ff9b::/96`, IPv4-mapped/compatible IPv6) and moved widget cover fetching off `HttpURLConnection` onto `OkHttpClient` to eliminate DNS-rebinding TOCTOU; touched cache-hit `lastModified` for true LRU (20 files).
  - `sync-client.ts` (`REG-02`, `STA-03`, `STA-02`): `restorePortableBackup(mode='replace')` stamps fresh `updatedAt` on restored progress/bookmarks/characters so D1 LWW accepts the snapshot, enqueues grouped `annotations:<bookId>` entries alongside `progress:<bookId>`, and clears `db.ebookSyncMaps` whenever `hasEbooks || hasSyncMaps`. Added `pullAllAnnotationsFromCloud()` with `404` fallback for older Workers.
  - `packages/sync-api/src/index.ts` (`REG-03`, `STA-02`): `/v1/*` auth middleware now verifies Bearer token **before** checking/incrementing the IP failed-auth `429` bucket (eliminates shared-NAT lockout), upgrades `rateBuckets` eviction from FIFO to true LRU, and adds bulk `GET /v1/annotations` (`LIMIT 5000` each).
  - `ModelPackDownloader.kt` & `VibeAiPlugin.kt` (`NAT-01`): Raised `maxPackFileBytes` from `1200 MB` to `2048 MB`, made `deletePack()` `suspend` synchronized on `packMutexes[packId]`, and dispatched deletion on `VibeAiPlugin`'s coroutine `scope`.
  - `Media3AudioService.kt` (`NAT-03`): Changed `status != "cloud"` to `sourceKind != "cloud"` and confined `file://` Android Auto artwork URIs via `SafeUriResolver.resolveAllowedCoverFile()`.
  - `apps/web/index.html` (`SEC-01`): Added `http://127.0.0.1:* http://localhost:*` to CSP `img-src`.
- **Batch B (Audio Engine, DSP & Core Playback):**
  - `web-audio-engine.ts` (`PAR-01`): Split playback across `dspAudio` (CORS-safe tracks routed through WebAudio DSP) and `rawAudio` (opaque remote MP3s bypassing `MediaElementAudioSourceNode`), eliminating permanent silencing after playing a local/blob track.
  - `NeuralDenoiserProcessor.kt` (`REG-05`): Replaced mid-stream `olaInit = false` zero-fill preroll on short/mismatched chunks with `olaRejoinL/R` smooth 64-sample ramp from `lastOutL/R` (zero 16 ms silence dropout).
  - `VibeAudioProcessor.kt` (`REG-06`): Switched lifetime silence counter from raw samples to microseconds (`skippedSilenceUs`) for sample-rate-switch invariance and called `denoiser.resetFilterState()` on `denoiseBypassed: true → false`.
  - `useVibeStore.ts` (`REG-01`, `REG-07`, `REG-08`, `STA-01`, `STA-02`): Extracted `upsertAiSubtitleTrack()` (`source: 'ai'`) used by both 5 s flush and `aiUnsubStatus` terminal flush; added O(1) monotonic tail-append fast path + 8-cue tail dedupe in `aiUnsubCues`; fixed `autoDeleteFinished` after `repeatMode === 'book'` limit (`ignoreBookRepeatGuard`); restored `saved.activeAudioLang` even when callers pass an explicit `chapterIndex` (bookmarks, characters, history); wired bulk `pullAllAnnotationsFromCloud()` with concurrency-4 per-`bookId` fallback.
- **Batch C (UX, Perf, Parsers & Native Hardening):**
  - `RulerScrubber.tsx` (`UX-01`): Re-anchors `startState.current.x`/`baseMs` on vertical fine-scrub gear changes (`normal`/`fine`/`micro`) and commits `lastPreviewMsRef.current` on `pointerup`.
  - `VibeSelect.tsx` (`UX-02`): Restored WCAG `focus-visible:outline-2` keyboard focus ring.
  - `MiniPlayerDock.tsx` & `AuroraBackdrop.tsx` (`UX-03`): Memoized chapter-duration totals and bounded `triadCache` to `48` LRU entries.
  - `DriveModeView.tsx`: Detached/released prior WakeLock sentinel before re-acquiring on `visibilitychange`.
  - `PcmLookaheadDecoder.kt` (`NAT-02`): Enforced `SafeUriResolver.isUnderPersistedSafTree()` on `content://` URIs, preserved 1-frame decoder buffers via last-sample carry, and clamped `resamplePhase`.
  - `tools/AudioTagEditor.kt` (`NAT-04`): Reuses untouched `tmpIn` as rollback backup on FFmpeg paths (`finalFile !== tmpIn`), avoiding 3× cache disk spikes.
  - `VibeToolsPlugin.kt` (`NAT-05`): Replaced synchronous `WorkManager...get()` with non-blocking `future.addListener(...)`.
  - `OrientationGestureDetector.kt` (`NAT-06`): Stored `applicationContext` and annotated lifecycle methods with `@Synchronized`.
  - `packages/core/src/kruti-dev.ts` (`REG-09`): Guarded English prose sequences (`"Plan A"`, `"Part S"`, `"Chapter W"`, `"I a"`) with temporary space sentinel `\uE012` through both pre- and post-conversion Devanagari matra-join passes.
- **Batch D (CI, Tests & ELF Alignment Check):**
  - `.github/workflows/ci.yml` (`REL-01`): Added `android-check` job running `:app:testDebugUnitTest :app:lintDebug :app:assembleRelease` on JDK 17 plus automated `arm64-v8a` ELF `PT_LOAD p_align` reporting.
  - **Verification (2026-12-30):** `core`/`web`/`sync-api` `tsc` **0 errors**; `apps/web` Vitest **11/11 files (59/59)**; `packages/sync-api` Vitest **1/1 file (10/10)**; Android JUnit **3/3 classes (4/4)** (`SafeNetGuardTest`, `ModelPackCatalogTest`, `ExampleUnitTest`); **grand total 15/15 suites, 73/73 tests passing**. JDK 17 `:app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleRelease` **`BUILD SUCCESSFUL`** (`75.87 MB` debug / `62.90 MB` R8 release APK). **14 / 14 `arm64-v8a` `.so` libraries verified `p_align = 0x4000` (16 KB compliant)**.
  - **Pass 9 Live Verification (Poco F5, Android 15 HyperOS 3, 2026-12-30):**
    - Cold launch **`893 ms`** (`WaitTime: 895 ms` — fastest of all 9 passes), **0 crashes**, **0 `BufferOverflowException`**, **0 `Creating a resampler`**, **0 `ANR` / `SecurityException` / `OutOfMemory`**.
    - **`RulerScrubber` fine-scrub continuity (`UX-01`) verified visually:** Dragging right to **`28:53`** then sliding vertically down into **`0.25× FINE`** held the playhead locked at **`28:53 0.25× FINE`** with zero backward teleport.
    - **`OvernightSrtWorker` live `dataSync` foreground completion (`foregroundId=4207`, `types=0x00000001`):** Active Whisper ran at `632.8 MB` PSS / `443.0 MB` Native Heap and completed cleanly during the session, automatically releasing back to **`255.1 MB` PSS / `49.7 MB` Native Heap (`-89%`) / `22.6 MB` Java / `67.1 MB` GFX**.
    - **Async `getOvernightSrtStatus` + Live Transcript scroll (`NAT-05`):** **`2.38%` janky frames (`1/42`, `p50 10 ms / p95 16 ms / p99 21 ms`)**; `Ask Book` spoiler-guard badge (`Ch 6 · 12:28`) rendered cleanly.
    - *Minor visual note:* Resolved in **Pass 10 UI Polish** below (fixed `NowPlayingView` CC band + cover scaling, toast positioning, unified `.va-range` sliders, and all visual items from 22 inspected screens).

---

## Pass 10 — Full UI/UX Visual Polish Pass (`22` Real Screens Audited & Verified)

Following inspection of **11 user screenshots** (`u01`–`u11`) plus **11 live DeepADB captures** (`l01`–`l11`) on Poco F5 (`Android 15 HyperOS 3`), **12 files** were polished, rebuilt (`v2:android:sync` + `:app:assembleDebug`), reinstalled, and visually verified via fresh before/after captures (`a01`–`a09`, `b01`–`b07`):

- **`NowPlayingView.tsx` (P0):** Fixed `justify-center overflow-y-auto` flex clipping trap using `my-auto` wrapper, scaled cover cleanly (`0.64`/`0.62` with `-my-11` when CC active), and tightened the CC band slot (`min-h-[52px]` empty / `min-h-[72px]` cues) so full cover title (`J.K. ROWLING`), `Read` pill, CC band, 2-line title, and italic author (`J.K. Rowling`) all stay visible simultaneously (`b01_player_cc.png`).
- **`App.tsx` (P0):** Repositioned toast when `activeSheet` is open from `top: calc(18px + var(--safe-top))` (overlapping sheet header) to `bottom: calc(22px + var(--safe-bottom))` (`b03_subtitles_toast.png`).
- **`SubtitlesAiSheet.tsx` (P0/P1/P2):** Balanced model pills in a `grid-cols-4` row, placed `Generate +90s` and `Batch 15m (Charging)` side-by-side in a `grid-cols-2` row (`b02_subtitles_ai.png`), added `border-t` + `pt-2.5` above the cue list, and lightened the `Save` cue button to a sleek outlined pill.
- **`tokens.css` + `AudioStudioSheet.tsx` + `PowerToolsSheet.tsx` + `SleepGesturesSheet.tsx` (P1):** Upgraded `.va-range` to a filled-left accent gradient track (`--va-range-pct`) with a hollow `20px` ring thumb matching `Playback Speed` & `Voice Pitch` across all 6 sliders (`b04_studio_voice.png`, `b06_studio_rules.png`).
- **`StudioControls.tsx` (P1):** Added a right-edge horizontal scroll fade gradient on `5-Band EQ` presets (`b05_studio_eq.png`).
- **`LibraryView.tsx` + `BookCard.tsx` (P1):** Fixed empty-state typo (`"No audiobooks found in mounted folder"`) and tightened 3-column card typography/menu spacing so full authors (`"B.R. Ambedkar"`) fit cleanly (`a08_library_grid.png`).
- **`HomeView.tsx` + `StatsSettingsView.tsx` + `DriveModeView.tsx` (P2):** Removed noisy dotted underline on hero progress readout (`a01_home.png`), shortened `Local SAF Storage` summary to one crisp line (`"1 folder · 0 local · 130 MB offline (4)"`) + padded `.nomedia` button (`a09_you_storage.png`), and switched `DriveModeView` title to `truncate` for single-character ellipsis `…` (`b07_drive_mode.png`).
- **Verification:** `v2:typecheck` **0 errors**, `apps/web` + `packages/core` Vitest **11/11 files (59/59 passed)**, debug APK built & installed `Success`, **0 crashes** in `logcat -b crash`, all 10 before/after live screens verified visually.

---

## Pass 11 — Calm Editorial `NowPlayingView` Redesign (`PAUSED` / `PLAYING_CALM` / `CC_IMMERSION` + `ToolsTray`)

Aligned through `/grill-me` (preserving VibeAudio's warm **Ceramic Liquid-Glass** round header buttons, bottom pill dock, and gold Play button while cutting **21–28 cluttered controls down to ~10–12 calm targets**):

- **Modular Player Architecture (`apps/web/src/features/player/`):** Slimmed `NowPlayingView.tsx` (`653` → `~255` lines) into 8 focused modules: `playerMotion.ts` (M3 Expressive GPU-only springs/tweens + `useReducedMotion`), `useLongPress.ts` (shared 480ms/12px-slop hook), `usePlayerChoreography.ts` (3-state machine + `2.5s`/`5s` calm dim + **`:focus-visible`-only focus hold** so touch Play taps still dim!), `PlayerHeader.tsx` (bare ceramic `v` / conditional `Locked` / `...`), `PlayerHeroStage.tsx` (fixed-height Cover ↔ 3-line Editorial CC swap + `36×52` inline micro-cover), `LiveCaptionBand.tsx` (**isolated 6 Hz `useSyncClock`** + `aria-live="off"` + tucked `Sync` nudge popover), `PlayerTransportDock.tsx` (`RulerScrubber` GPU `scaleY` needle + transport + **4 spacious ceramic pills `Sleep · CC · Ask · Mark`** + `1× · Ch · Tools ▲` handle), and `PlayerToolsTray.tsx` (GPU `translate3d` swipe-up overlay grouping `Studio`, `Chapters`, `Read Ebook`, `Drive Mode`, `History`, `EN/हिंदी`, `Lock Seek`, `Book Details`).
- **Back-Stack & Deduplication:** Added ephemeral `playerTrayOpen` to `useVibeStore.ts` and `App.tsx` (Back/`Escape` closes `ToolsTray` before minimizing player). Added `includeSpeed?: boolean` to `formatProgressReadout()` (`packages/core/src/playback.ts`) and removed duplicate elapsed `0:19`, duplicate `1× · Boost`, `NOW LISTENING` pill, floating cover `Read` badge, and redundant footer row.
- **Verification (2026-12-30):** `core`/`web`/`sync-api` `tsc` **0 errors**; Vitest (`apps/web`+`core`) **12/12 files (63/63 passed)** — grand total **16/16 suites, 77/77 tests**; debug APK installed `Success`, cold launch **`1039 ms`**, **0 crashes**; live Poco F5 screenshots verified **`f01_paused_cover.png`** (full 3D hardcover, zero overlap), **`r01_initial.png`** (3-line CC stage + inline micro-cover, `0px` shift), **`r03_tools_tray.png`** (clean tray + Back close), and **`f03_playing_dimmed.png`** (true ~45% calm dim on header/dock/handle while Play/Scrubber/Cover shine at 100%).

---

## Pass 12 — Independent `NowPlayingView` Deep Audit Remediation (30 Findings + CC Clipping Fix)

Following the user's screenshot catching active subtitle clipping on 4–5 line cues plus an independent read-only audit across all 11 player files (**`4×P0 · 6×P1 · 10×P2 · 10×P3`**), all real bugs and polish items were fixed across 12 files, rebuilt, and live-verified on Poco F5:

- **Subtitle Clipping & `LiveCaptionBand.tsx` (`P0 #1, #4, P1 #5, P2 #11, #14, #15, P3 #21, #22`):** Removed `max-h-[280px]` + `overflow-hidden` + `line-clamp-4`; switched `prevCue`/`nextCue` to 1-line `truncate` with Devanagari-safe `leading-[1.5] py-0.5` (`aria-hidden` on empty `\u00A0`); wrapped active cue in `shrink-0` + `my-auto` scrollable non-button `<div>` (TalkBack-friendly + distinguishes drag-scroll from tap-to-open-transcript); used O(log n) `findActiveCueIndex()`; replaced `-top-14` floating nudge popover with an **inline `[ −0.25s ] [ 0s ] [ +0.25s ] [ ✓ ]` swap** (zero overlap/clipping/gap click-leak, `Escape` dismiss, disabled at `±1500ms`, clean `+1s` formatting).
- **Short-Screen Cover & Modal Safety (`P0 #1, #2, #3`):** Sized `HardcoverJacket` (`size="player"`) to `h-full max-h-[min(28dvh,256px)] w-auto max-w-full`; added compact `@media (max-height: 740px)` dock sizing in `tokens.css`; made `PlayerToolsTray` scroll-safe (`max-h-[88dvh] overflow-y-auto`, handle-bound `dragControls`), added **`Tab`/`Shift+Tab` focus trap**, cleaned mount focus timer + trigger restore, and wrapped sibling player chrome in **`inert={playerTrayOpen}`** / `aria-hidden`.
- **Choreography, Gestures, Focus & Motion (`P1 #6, #7, #8, #9, #10, P2 #19, #20, P3 #23, #24, #25, #27`):** Dropped duplicate `-top-11` auto-rewind dock pill (keeps single `App.tsx` toast); dropped conflicting `layoutId="va-player-surface"` across `NowPlayingView`/`MiniPlayerDock`; restored focus to `[data-va-open-player="true"]` after remount; fixed `focusHeld` sticking in `usePlayerChoreography.ts` (`setFocusHeld(false)` on non-`:focus-visible`) + called `wakeHud()` on dock/transport taps; hardened `useLongPress.ts` with `setPointerCapture`/`pointerId`, primary mouse button guard, `disabled` re-check inside timer, `onContextMenu` prevent, `select-none`, and removed `onPointerLeave` cancel (`active:scale-88` rim fix); split `anchorRef` update in `useSyncClock.ts` into its own `useEffect([positionMs, isPlaying])`; reused `computeBookElapsedTotal()`, memoized `chapterBookmarks`, gated `Next` on `chapters.length - 1`, replaced `blur-md` halo with radial gradient (paused under `[data-blur='off']`), removed duplicate chapter label from `Tools ▲`, normalized `subLangLabel` / `EN → हिंदी`, clamped `RulerScrubber` preview pill (`clamp(78px, ${pct}%, calc(100% - 78px))`) + added `ArrowUp`/`Down`/`PageUp`/`Down` keys + `aria-label`, added `micro-cover` fallback/`onError` + `min-h-[44px]`/`48px` targets, and fixed `sleepLabel` `0m` → `Ending`.
- **Verification (2026-12-30):** `core`/`web`/`sync-api` `tsc` **0 errors**; Vitest (`apps/web`+`core`) **12/12 files (63/63 passed)**; debug APK built & installed `Success`; cold launch **`959 ms` (`WaitTime: 962 ms`)**; **0 crashes**; live screenshots verified **`01_cc_stage.png`**, **`02_inline_nudge.png`** (`−0.25s | 0s | +0.25s | ✓` inline swap + `Escape` close), **`03_tools_tray.png`** (clean Back close), and **`05_playing_dim.png`** (5-line active cue razor-sharp + true ~45% calm dim + radial glow halo). *Note:* `gfxinfo` during the multi-action capture window showed `p50 9 ms` (`11/50` frames affected by cold first-render transitions + screen-cap overhead); idle steady-state playback remains smooth.


---

## Pass 13 — Live 20+ Screen UI Spacing, Slider Unification, Focus Hygiene & History Dedupe (`cb1c6a0` + uncommitted)

Following the live Poco F5 (`1080×2400 @ 450dpi`, Android 15 HyperOS 3) UI/margin/padding scan (`pass13_ui_scan/` — 20+ real screens + XML bounds dumps), **Pass 12** was checkpoint-pushed as `cb1c6a0` (`SECRET_SCAN_CLEAN=0`), and **19 files** were polished in Batches 1–3:

- **Chrome, Tab Headers, Wrapping & Readability (`App.tsx`, `HomeView.tsx`, `LibraryView.tsx`, `NotesView.tsx`, `StatsSettingsView.tsx`, `DriveModeView.tsx`, `ImmersionReaderView.tsx`):** Tightened top (`+22px`, `78%`) and bottom (`20%`/`36%`) fade floors and hid `MiniPlayerDock`/`FloatingTabBar` under `readerOpen`; switched Home section headers `items-baseline` → `items-end`; added `Your Collection` eyebrow + `Library.` parity and shortened `Add Local Folder` CTA (removed orphan `.srt)` wrap); unified `NotesView` search & `StatsSettingsView` `apiUrl` heights (`h-11`); rendered `0m` chart bars as `2px` neutral hairlines vs `>= 12%` amber active bars; shortened `.nomedia` & `Headset, Tasker` subtitles to single clean lines; switched `DriveModeView` title to `line-clamp-2` + reused `computeBookElapsedTotal()`; moved bilingual `EN | हिंदी | EN+HI` pill into a symmetric sub-bar in `ImmersionReaderView` so the chapter title stays dead-center on `360dp+`.
- **Sliders, Contrast & Sheets (`StudioControls.tsx`, `AudioStudioSheet.tsx`, `BookDetailsSheet.tsx`, `BookmarkQuoteSheet.tsx`, `SubtitlesAiSheet.tsx`, `PowerToolsSheet.tsx`, `SleepGesturesSheet.tsx`, `ModelPacksSheet.tsx`):** Unified all slider thumbs (`SpeedRuler`, `Pitch`, `Balance`, `EQ`) to `20px` hollow rings (`z-10`, `3px` EQ stem); isolated `SpeedRulerLive` `positionMs` tick inside `AudioStudioSheet`; replaced low-contrast `disabled:opacity-40` accent fills (`Pair`, `Run Incremental Backup`, `Search/Ask`, inline `Play`) with `disabled:bg-[var(--surface-sunken)] disabled:text-[var(--ink-tertiary)]`; switched `BookDetails` metadata row to `grid-cols-3`; unified `Integrations` headset dropdown widths (`w-[158px]`) + added LAN stream disabled hint; top-aligned `SubtitlesAiSheet` cue timestamps (`inline-flex items-start pt-0.5`); added `resize-none` on `<textarea>` inputs; tightened `SleepGestures` orphan wrap; raised secondary touch targets (`40–44px`).
- **Focus Trap, Scroll Fade & History Dedupe (`PlayerSheets.tsx`, `MiniPlayerDock.tsx`, `packages/core/src/playback.ts`, `core.test.ts`):** Added `Tab`/`Shift+Tab` focus trap, trigger focus restoration, and subtle bottom scroll fade mask to `PlayerSheets`; reused `computeBookElapsedTotal()` in `MiniPlayerDock`; coalesced rapid alternating `play`/`pause` bursts (`< 5s` audio delta, `< 15s` wall-clock) in `pushHistoryJump()` with targeted unit test.
- **Verification (2026-12-30):** `packages/core` `tsc --noEmit` + `npm run v2:typecheck` (`0` errors); `packages/core` **`3/3` (`22/22`)**; `apps/web` **`12/12` (`64/64`)**; `npm run v2:android:sync` clean; `:app:assembleDebug` **`BUILD SUCCESSFUL in 16s`**; Poco F5 install **`Success`**; cold launch `1346 ms` (post-install warmup); **`0` crashes** (`logcat -b crash -d` empty); **13/13** live after-screenshots visually inspected in `pass13_after_ss/`.


---

## Pass 14 — Gemini Neon Round-4 Audit Remediation (`R4-01..R4-18`)

Verified all **18** Gemini Neon Round-4 findings against live source (`0 P0`, `0` security/DSP regressions): **6 items were already resolved/mitigated** (`R4-05` trap+restore, `R4-11` Android HTTPS-only guard in `PowerToolsSheet.tsx:695-705`, `R4-14` `!readerOpen`, `R4-09` `resize-none`, `AudioStudioSheet` `SpeedRulerLive`, `MiniPlayerDock`/`DriveModeView` `computeBookElapsedTotal()`). Fixed all **12 remaining real items** + helper consolidation + silent-catch cleanup:

- **Focus, Back Stack & Player A11y:** Added `skipRestoreRef` in `PlayerToolsTray.tsx` (`R4-01`); added LIFO [back-interceptor.ts](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/web/src/domain/back-interceptor.ts) wired into `App.tsx` `backButton`, `LiveCaptionBand.tsx` inline nudge bar (`R4-02`), and `LibraryView.tsx` context menu (`R4-06`); added `tabIndex={0}` + `Enter`/`Space` (`R4-03`) & `44px` nudge buttons (`R4-04`) to `LiveCaptionBand.tsx`; converted `PlayerSheets.tsx` backdrop to non-tabbable `<motion.div aria-hidden="true">` (`R4-05`); added shared [useDialogFocusTrap.ts](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/web/src/hooks/useDialogFocusTrap.ts) to `LibraryView` (`R4-06`) and `DriveModeView` (`R4-07`).
- **Typography, Focus Rings, Overflow & Errors:** Devanagari-safe leading in `DriveModeView.tsx` (`py-0.5 leading-[1.35]`, `R4-07`) & `HomeView.tsx` (`py-0.5 leading-[1.3]`, `R4-10`); removed bare `focus:outline-none` on standalone inputs/textareas across `BookmarkQuoteSheet`, `CharactersSheet`, `SubtitlesAiSheet`, `ChaptersDocsSheet`, and `StatsSettingsView` (`R4-08`); clamped long Quote Card preview text + length-scaled font (`R4-09`); surfaced error toasts on user-initiated `pickAndScanSafFolder()` / `importLocalFiles()` calls in `HomeView` & `LibraryView`.
- **State, Perf & Sync:** Moved `ModelPacksSheet` `transitionedToReady` detection outside `setStates` updater via `statesRef` (`R4-12`); stored & reset `BookDetailsSheet` `confirmDeleteOffline` timer on `[book?.bookId]` & unmount (`R4-13`); removed root `positionMs` from `BookmarkQuoteSheet` & memoized `HomeView` derived lists/streak (`R4-15`); replaced `O(N×B)` `.find()` with `useMemo` `Map` in `NotesView` & `HistoryRescueSheet` (`R4-16`); windowed `ChaptersDocsSheet` (`> 80` chapters) (`R4-17`); consolidated remaining `computeBookElapsedTotal()` duplicates (`HomeView`, `ChaptersDocsSheet`, `PowerToolsSheet`); enqueued winning merged rows into `db.syncQueue` in `restorePortableBackup(..., 'merge')` (`R4-18`).
- **Verification (2026-12-31):** `core` + `web` + `sync-api` `tsc --noEmit` (`0` errors); `packages/core` **`3/3` (`22/22`)**, `apps/web` **`12/12` (`64/64`)**, `packages/sync-api` **`1/1` (`10/10`)**; `v2:android:sync` clean; `:app:assembleDebug` **`BUILD SUCCESSFUL in 16s`**; Poco F5 install **`Success`**; cold launch **`1016 ms`**; **`R4-02_BACK_DISMISSED_NUDGE_KEPT_PLAYER=True`**; **`0` crashes** (`logcat -b crash -d` empty).


---

## Pass 15 — R8 Minified Release Smoke Test & `main` Merge Prep (2026-12-31)

- **R8 Release Build:** `:app:assembleRelease` (`minifyEnabled true`, `shrinkResources true`, `lintVitalRelease`) — **`BUILD SUCCESSFUL in 2m`**, `app-release-unsigned.apk` **`62.91 MB`**.
- **In-Place R8 Live Smoke (Poco F5, Android 15 / HyperOS 3):** Aligned (`zipalign -f -p 4`) and signed with the existing debug keystore (zero data loss); installed `Success` via `adb install -r`.
  - **Cold launch:** **`461 ms`** (`WaitTime: 464 ms` — > 2× faster than debug `959 ms`).
  - **Live checks:** `Home`, `Library`, `Notes`, `You`, `AI Model Pack Manager` (`VibeAiPlugin` + `ModelPackCatalog` under R8), live ExoPlayer/Media3 playback (`state=PLAYING(3)`, `44.1 kHz PCM 16-bit`, `error=null`), `NowPlayingView` CC stage, `Audio Studio` `5-Band EQ`, and `ImmersionReaderView` all verified visually in `r8_smoke_live/`.
  - **Crash / R8 audit:** `logcat -b crash -d` empty (`0` crashes); zero app `NoSuchMethodError`, `VerifyError`, `UnsatisfiedLinkError`, or `AbstractMethodError` events.
- **Release Workflow & Branch Hygiene:** Added `'v4.*'` tag trigger to [android-release.yml](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/.github/workflows/android-release.yml); tagged legacy v1 `main` (`5fe1d1b`) as `legacy-v1`; merged `feat/v4-final-reader` → `main` (`0` files modified in `frontend/` or `backend/` — old site untouched).

---

## Pass 16 — 3-Phase Live Video + 12-Persona QA (`F-01..F-18`) & Smart 1-Tap Auto-CC (`F-19`) (2026-12-31)

Following a full 12-persona headless Chromium audit plus live Android `screenrecord` `.mp4` torture sessions on Poco F5 (`Android 15 / HyperOS 3`, `1080×2400 @ 450dpi`), **all 18 live-verified feel/UX bugs (`F-01` → `F-18`)** and **frictionless 1-Tap Auto-CC (`F-19`)** were implemented across **22 files**:

- **Smart 1-Tap Frictionless Auto-CC (`F-19`):** Tapping `CC` in `NowPlayingView` now runs `ensureLiveCaptionsForCurrentChapter()` in `useVibeStore.ts`: checks cached native `.srt` first → selects language-aware ready on-device ASR pack (`indic-conformer-hi` for Hindi / `whisper-base-en-hi` for English) → auto-downloads the current cloud chapter if not cached → streams live lookahead captions directly inside `LiveCaptionBand.tsx` (`min-h-[156px]` progress/cancel/error/`needs_model` 1-tap pack download cards). Track switches in `openBook()` safely cancel stale waits and seamlessly re-engage Auto-CC when `subtitleOverlayOpen` is active; `ev.status === 'failed'` error state properly surfaced.
- **Back-Stack Priority & Transitions (`F-01`, `F-06`, `F-14`):** Added `'player' | 'tab'` priority lanes to [back-interceptor.ts](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/web/src/domain/back-interceptor.ts) so `App.tsx` closes `playerTrayOpen` and `'player'` interceptors (`LiveCaptionBand` nudge) before minimizing `NowPlayingView`, and `'tab'` interceptors (`LibraryView` context menu) only after player dismissal. Switched `NowPlayingView.tsx` enter/exit to opaque slide-only (`opacity: 1, y: '100%' → 0 → '100%'`) eliminating mid-slide `Home`/`You` alpha bleed.
- **Correctness, Security & Small-Screen Polish (`F-02..F-05`, `F-07..F-13`, `F-15..F-17`):**
  - `F-02`: Guarded `bookTotalMs !== undefined && bookTotalMs > 0` in `ChaptersDocsSheet.tsx` & `PowerToolsSheet.tsx` (fixes `Jump to ~0:00` → `Jump to ~2:03:54`).
  - `F-03`: Added `@media (max-height: 700px)` compact dock & `58px` play button (`tokens.css`) + tightened `HardcoverJacket` `size="player"` cap (`min(23dvh,210px)` square / `min(24dvh,244px)` portrait) so `1× · Tools ▲` fits completely at `360×640`.
  - `F-04`: Stripped invalid IPv4 octet-wildcard CSP entries from `apps/web/index.html` (eliminating all 12+ console errors on every load).
  - `F-07` / `F-09`: Tightened top safe-area fade floor (`calc(var(--safe-top) + 8px)` / `70%`) and `HomeView` hero top padding (`THURSDAY, 31 DEC` unclipped); prevented Sparkles AI button orphan-wrap at `font_scale=1.3` (`flex-nowrap` + `min-w-0 shrink`).
  - `F-08` / `F-10` / `F-11` / `F-13` / `F-15`–`F-17`: Added `h-full` on search `<input>` elements (`Library`, `Notes`, `Chapters`, `Subtitles`); removed double-negative `"-55:01 left"` → `"55:01 left"` in `packages/core/src/playback.ts` (updated `v4-parsers.test.ts` & `player-choreography.test.ts`); added `"Paused between captions"` wording (`LiveCaptionBand`); dropped redundant `Theme:` toast (`cycleTheme`); enlarged Opus bitrate, `Open Reader`, Integrations `+ Add`, and `BookCard` 3-dot touch targets; tightened `PlayerToolsTray` & `LibraryView` subtitles; bumped `15`/`30` & weekday chart labels to `text-[11px]`.
- **Verification (2026-12-31):**
  - **Static & Unit:** `core`/`web`/`sync-api` `tsc --noEmit` (**`0` errors**); `packages/core` **`3/3` (`22/22`)**, `apps/web` **`12/12` (`64/64`)**, `packages/sync-api` **`1/1` (`10/10`)** — **96/96 tests passing**; `npm run v2:android:sync` clean.
  - **12-Persona Playwright Re-Run (`apps/web/dist`):** **`consoleErr=0`** across ALL 12 personas; `P02` `360×640` Light, `P03` Chaos (`toolsTrayOpen=0`), `P06` PowerTools, `P08` (`Find chapter h=40px`, `Jump to ~2:03:54`), `P09` AI/BYOK, `P11` Drive Mode, and `P12` (`ToolsTray` + `PlayerSheets` focus traps & `R4-01` handoff) all **`auditHits=0`**.
  - **R8 Release Live Video (Poco F5, Android 15 / HyperOS 3):** `:app:assembleRelease` **`BUILD SUCCESSFUL in 5m 40s`** (`62.98 MB` signed); cold launch **`557 ms`**; live `v6_verify_1tap_cc_back_exit.mp4` verified **1-tap `CC` on uncached cloud chapter `Annihilation of Caste · Ch 3`** (`Downloading 20%` → `Generating live captions...` → **live on-device Hinglish captions + `+0.25s` nudge pill** in ~5s), **`Back` closing `ToolsTray` before player (`F-01`)**, **frame-by-frame opaque exit (`F-06`, 0 ghost frames)**, **`font_scale=1.3` single-row hero CTA (`F-09`)**, **`16 / 293` janky frames (`5.46%`, `p50 10 ms`, `p90 21 ms`, `gpu p50 3 ms`)**, and **`0` crashes** (`logcat -b crash -d` empty).
  - *Minor cosmetic notes (non-blocking):* At `font_scale=1.3`, `"Continue"` truncates to `"Contin..."` while keeping all 3 hero buttons on 1 row; while starting ASR, the transient `"Downloading ..."` toast and duplicate `"Generating live captions..."` heading/subtext appear briefly.

---

## Pass 17 — Full-Scale 16-Persona + 6-Video QA Audit & Remediation (`VA-Q01..VA-Q21`) (2026-12-31)

Following an exhaustive read-only audit of `b327d95` (6 live Android R8 `.mp4` screen recordings + `6 FPS` transition frame grids + **16-persona / 52-screen** Playwright Chromium simulation across `360×640` / `390×844` / `412×915` × `Paper Light` / `Charcoal Dark` / `True AMOLED`), **`0` P0 blockers**, **`2` real P1 bugs**, **`10` P2 visual/UX issues**, and **`9` P3 micro-polish items** were identified and fixed across **25 files (`+427 / -113`) + 2 new test suites**:

- **Hindi / Hinglish Live CC Accuracy (`VA-Q01`, P1):**
  - *Root cause:* `whisper-base-en-hi`, `whisper-small-en-hi`, and `whisper-hinglish-int8` ran with `language=""` (`auto`), emitting **Urdu/Arabic script** and **Russian Cyrillic (`Екранты`)** on Hindi/English narration (*The Dhammapada* Ch 1). Additionally, `LookaheadAsrWorker.mergeCues()` compared `row.text.length >= prev.text.length`, letting longer older Whisper garbage overwrite shorter clean `indic-conformer-hi` Devanagari cues with no `Clear` button available.
  - *Fix:* Respected explicit `lang` (`"hi"` / `"en"`) on `whisper-hinglish-int8` as well as Whisper Base/Small; added `isHallucinatedScript(text, expectedLang)` in [LookaheadAsrWorker.kt](../../apps/android/app/src/main/java/com/vibeaudio/app/ai/LookaheadAsrWorker.kt) (rejects Arabic/Urdu for `hi`/`en` and Cyrillic/CJK/Hangul/Thai even in `auto`); added `replaceExisting` flag + `clearCache()` + native `VibeAiPlugin.clearCachedSrt()`; persisted per-book `asrPrefsMap` (`modelId`, `lang`) in [useVibeStore.ts](../../apps/web/src/stores/useVibeStore.ts); added **`Spoken Audio: हिंदी | EN | Auto`** lock pill and 2-step **`Clear` → `Confirm`** button in [SubtitlesAiSheet.tsx](../../apps/web/src/features/sheets/SubtitlesAiSheet.tsx).
- **Transitions & Bilingual Switch (`VA-Q02`, P1):**
  - Lifted `<Suspense>` outside `<AnimatePresence>` in [App.tsx](../../apps/web/src/App.tsx) and forwarded `inert` directly onto `NowPlayingView` / `PlayerSheets` `<motion.div>` roots so slide-out `exit={{ y: '100%' }}` executes directly instead of snapping.
  - Added a subtle ceramic **`EN` / `हि`** quick toggle inside [PlayerHeader.tsx](../../apps/web/src/features/player/PlayerHeader.tsx) (shown **only** when `chaptersHi` + `chaptersEn` both exist) plus a subtle **`HI + EN Audio`** badge in [BookDetailsSheet.tsx](../../apps/web/src/features/sheets/BookDetailsSheet.tsx).
- **UI, Touch Targets, Contrast & Micro-Polish (`VA-Q03..VA-Q21`):**
  - `VA-Q03` / `VA-Q11`: Added `silent?: boolean` to `downloadChapter()` for Auto-CC (no redundant toast over progress card), distinct non-duplicate `autoCcMessage` copy, and `"Ready — press Play for captions"` before cue 1 in [LiveCaptionBand.tsx](../../apps/web/src/features/player/LiveCaptionBand.tsx).
  - `VA-Q04` / `VA-Q18`: Made `HomeView` hero `Continue` pill `shrink-0 whitespace-nowrap` (eliminates `"Contin..."` / `"C..."` truncation at `font_scale=1.3`) and replaced `"in-\nplace"` wraps with `"locally"`.
  - `VA-Q05` / `VA-Q10` / `VA-Q21`: Raised `BookmarkQuoteSheet` `1:1`/`9:16` (`32→44px`), `15s/30s/60s` & `M4A/Opus` (`36→44px`), tabs (`40→44px`), `Find chapter` (`40→44px`), `Library` tabs (`42→44px`), `AudioStudio` tabs (`40→44px`), `BookCard` 3-dot (`h-11 w-10`), `HomeView` readout/`Retry` (`44px`); trimmed `9:16` preview `max-w-[172px]` so watermark toggle clears the bottom scroll fade.
  - `VA-Q06` / `VA-Q07` / `VA-Q08` / `VA-Q09` / `VA-Q12`–`VA-Q17` / `VA-Q19`: Upgraded `Opus` & `ModelPacks` disabled buttons to `disabled:bg-[var(--surface-sunken)] disabled:text-[var(--ink-tertiary)]`; raised `BookCard` Devanagari line-height `1.24→1.32 py-0.5`; split `Library` List author `truncate` + `· {ch} ch` `shrink-0`; added `cleanOpenLibraryDescription()` (strips trailing `--`/outer quotes); hid paused `WaveformBars` in `MiniPlayerDock` & `ChaptersDocsSheet`; bumped all `10px–10.5px` micro-text to `11px`; upgraded `0m` chart hairline to `bg-[var(--rule-strong)]`; coalesced same-timestamp `auto_rewind` + `play` within `3s` in `pushHistoryJump()`.
- **Verification (2026-12-31):**
  - **Static & Unit:** `npm run v2:typecheck` (**`0` errors**); `apps/web` + `packages/core` Vitest **`13/13` (`66/66`)** incl. `v421-qa-regressions.test.ts`; `packages/sync-api` **`1/1` (`10/10`)**; Android Gradle JDK 17 `:app:testDebugUnitTest` (incl. `LookaheadAsrWorkerTest.kt`) · `:app:lintDebug` · `:app:lintVitalRelease` · `:app:assembleRelease` **`BUILD SUCCESSFUL in 8m 24s`**.
  - **Playwright 16-Persona Re-Audit (`52` screens):** **`microText: 69 → 0`** · `console=0` · `page=0` · `csp=0` · `hOverflow=0` · `aspect916H: 44` · `clip15H: 44` · `m4aH: 44` · `chSearchH: 44`.
  - **Poco F5 R8 Release Live Verification (`<DEVICE_SERIAL>`, Android 15 / HyperOS 3):** `62.99 MB` signed APK installed `Success`; baseline R8 cold launch **`416 ms`** (post-install warmup `633 ms`); live `Clear` → `Confirm` wiped old Urdu/Cyrillic cues and rerun with `Spoken Audio: हिंदी` produced **zero Urdu/Cyrillic**; `font_scale=1.3` showed full **`"Continue"`** (restored to **`1.0`**); **`0` crashes** (`CRASH_LEN=0`).
  - *Minor non-blocking polish note:* In `SubtitlesAiSheet`, `"1 cues · auto"` uses plural `"cues"` when count is `1`. *(Fixed in Pass 18 `R5-14` below.)*

---

## Pass 18 — Round-5 Static Audit Remediation (`R5-01..R5-19`) & Infinix X663 Android 12 Live R8 Verification (2026-12-31)

Following an independent Round-5 read-only audit against `main @ 572aa16`, all **19/19 verified findings (`0 P0 · 5 P1 · 8 P2 · 6 P3`)** were fixed across **22 tracked files (`+333 / -87`) + `1` new Kotlin unit test suite** (`PcmLookaheadDecoderTest.kt`):

- **P1 — Caption Pipeline, Cache Safety & State Machine (`R5-01..R5-05`):**
  - `R5-01` ([useVibeStore.ts](../../apps/web/src/stores/useVibeStore.ts)): Added `aiActiveRunLang`, `aiReplaceModeKeys`, and `prepareAiSubtitleRun()` so `replaceExisting=true` clears buffered/existing cues before starting and `aiUnsubCues` / `aiUnsubStatus` persist the active run language instead of locking to `'auto'` or resurrecting older cues.
  - `R5-02` ([SubtitlesAiSheet.tsx](../../apps/web/src/features/sheets/SubtitlesAiSheet.tsx), [useVibeStore.ts](../../apps/web/src/stores/useVibeStore.ts)): Added optional `source` param to `importSrtText(..., source = 'imported')` and hydrated cached native `.srt` with resolved book language (`savedLang` / `bookPref?.lang || 'auto'`) instead of passing `'ai'` as `lang` (stops >90s cue wipes on extend).
  - `R5-03` ([useVibeStore.ts](../../apps/web/src/stores/useVibeStore.ts)): Added `'cancelled'` as a terminal status in `aiUnsubStatus`, clearing `aiRunning` and transitioning `autoCcPhase` out of `'generating'` to `'error'` (`error`/`paused`) or `'idle'` (`cancelled`/`done`).
  - `R5-04` ([VibeAiPlugin.kt](../../apps/android/app/src/main/java/com/vibeaudio/app/ai/VibeAiPlugin.kt)): `clearCachedSrt` now runs inside `scope.launch`, stops `asrWorker`, acquires `LookaheadAsrWorker.asrMutex.withLock`, clears cache + matching `vibeaudio_overnight_srt` `offset_*` keys, awaits `ragIndex.indexChapterCues(..., emptyList())`, and resolves afterward.
  - `R5-05` ([LookaheadAsrWorker.kt](../../apps/android/app/src/main/java/com/vibeaudio/app/ai/LookaheadAsrWorker.kt)): Added `shouldAllowDestructiveReplace()` gating `replaceExisting` overwrite strictly on `DecodeOutcome.OK` so `BATTERY_LOW` cannot overwrite a full `.srt` with a partial fragment.
- **P2 — Focus, Bilingual Parity, DSP Safety, Backup & Touch Targets (`R5-06..R5-13`):**
  - `R5-06` (`LookaheadAsrWorker.kt`): Deletes/replaces stale `.words.json` on destructive replace.
  - `R5-07` (`PlayerSheets.tsx`): Moved `triggerElRef` capture/restore into mount/unmount `useEffect(..., [])` so Sheet A → Sheet B handoffs restore focus cleanly.
  - `R5-08` (`PlayerHeader.tsx`): Added `shrink-0` to `Minimize`, `More`, `EN/हि` and `shrink-0 whitespace-nowrap px-3` to `Locked`.
  - `R5-09` (`useVibeStore.ts`, `NowPlayingView.tsx`, `SubtitlesAiSheet.tsx`): Added `isBilingualAudioBook`, `resolveActiveAudioLang`, `resolveSubtitleKey`, and `resolveSubtitleBookId` so bilingual books isolate caption tracks per audio language.
  - `R5-10` (`PcmLookaheadDecoder.kt`): Added `sanitizeFloatPcmSample()` and `applyLowPassInPlace()` guarding `Float.NaN`/`Infinity` and `lpState` poisoning.
  - `R5-11` (`sync-client.ts`): Added `'asrPrefsMap'` to `ALLOWED_BACKUP_SETTINGS_KEYS` with strict shape/allowlist validation on restore.
  - `R5-12` (`SubtitlesAiSheet.tsx`, `LiveCaptionBand.tsx`): Raised `Spoken Audio` pills (`36px → 44px`) and `Cancel` / `Open Transcript` (`40px → 44px`).
  - `R5-13` (`SubtitlesAiSheet.tsx`): Invalidates `indexedWatermarkRef.current.delete(key)` after `clearChapterSubtitles()`.
- **P3 — Copy, Cache Key, Back Stack, Quote Card, CI & Micro-Text (`R5-14..R5-19`):**
  - `R5-14` (`SubtitlesAiSheet.tsx`): Singular `"1 cue"` vs plural `"N cues"`.
  - `R5-15` (`LookaheadAsrWorker.kt`): Added `safeCachePrefix()` appending an 8-char SHA-256 hex suffix for non-ASCII `bookId`s (ASCII unchanged).
  - `R5-16` (`App.tsx`): `Escape` handler mirrors `backButton` priority lanes (`runBackInterceptor('player')` and `runBackInterceptor('tab')`).
  - `R5-17` (`BookmarkQuoteSheet.tsx`): Added `gap-2`, `min-w-0 flex-1`, `truncate`, `shrink-0` on `9:16` watermark footer and bumped theme pills `h-10 → min-h-[44px]`.
  - `R5-18` (`.github/workflows/ci.yml`): Asserted `PT_LOAD p_align >= 0x4000` in the `arm64-v8a` 16 KB ELF check.
  - `R5-19`: Bumped all `17` conditional `<11px` spans to `text-[11px]` across `BookDetailsSheet`, `ChaptersDocsSheet`, `BackupPreviewCard`, `PowerToolsSheet`, `SleepGesturesSheet`, and `HardcoverJacket`.
- **Verification (2026-12-31):**
  - **Static & Unit:** `npm run v2:typecheck` (**`0` errors**); `apps/web` + `packages/core` Vitest **`13/13` (`67/67`)** incl. `R5-09` (`v421-qa-regressions.test.ts`) & `R5-11` (`sprint3-regressions.test.ts`); `packages/sync-api` Vitest **`1/1` (`10/10`)** (`77/77` total JS/TS); `npm run v2:android:sync` clean; JDK 17 Gradle `:app:testDebugUnitTest` (incl. `LookaheadAsrWorkerTest.kt` `R5-05`/`R5-15` & new `PcmLookaheadDecoderTest.kt` `R5-10`) · `:app:lintDebug` · `:app:assembleRelease` **`BUILD SUCCESSFUL in 3m 59s`**.
  - **Live R8 Device Verification — Infinix X663 (`<DEVICE_SERIAL>`, Android 12 / SDK 31, `arm64-v8a`, `1080×2400 @ 480dpi` = `360dp` width):**
    - Fresh install of signed R8 release APK (`62.99 MB`): **`Success`**.
    - **Cold launch:** **`827 ms`** (`WaitTime: 830 ms`).
    - **Memory & Graphics:** **`TOTAL PSS: 102.4 MB`** (`Native Heap: 34.1 MB`, `Dalvik Heap: 8.2 MB`); budget-GPU multi-transition `gfxinfo` `734` frames (`26.43%` janky, `p50 26 ms`, `p90 48 ms`, `gpu p50 17 ms` during cloud stream + tab/sheet transitions).
    - **Flows visually verified:** `Home` (`Continue` + `Bookmark` + `Sparkles` clean wrap at `360dp`), `NowPlayingView` (un-squished `v`/`...`, live cloud playback `0:30` / `54:33 left`), 1-Tap `CC` (`One-time speech pack needed` + `Import .srt`), `Subtitles & AI` (`Ask Book` spoiler guard + `Live Transcript` `Spoken Audio` `44px` pills), `Player Tools` + hardware `Back` keeping player open (`F-01`), `Library` (`On Phone (0) | All (174) | Cloud (174)`), `Notes`, `You` (`1m Listened`, `0m` hairlines + `1m` amber bar, 35-day heatmap), and `font_scale=1.3` unclipped `Continue` (**restored to `1.0`**).
    - **Stability:** **`0` crashes** (`logcat -b crash -d` empty), **`0` `Capacitor/Console` / `chromium` errors**, **`0` `NoSuchMethodError` / `VerifyError` / `UnsatisfiedLinkError` / `BufferOverflowException` / `Creating a resampler`**.
    - *Unverified on this device:* On-device Whisper ASR / `clearCachedSrt` race and bilingual `EN / हि` live audio swap require a downloaded model pack and local dual-language SAF book (covered by unit tests & code paths; marked `[UNVERIFIED]` on Infinix X663).
    - *Minor cosmetic note:* On `Notes` empty/first-session state, `"1 events"` uses plural `"events"` when count is `1`.

---

## Pass 19 — `v4.2.7` Real-User Dogfooding & `v4.2.8` Beta Patch (`DF-01..DF-06`, `QW-1..QW-5`, 2026-12-31)

Conducted a full hands-on real-user dogfooding session of **`v4.2.7` (`versionCode 20009`, `2214a4f`)** on **Xiaomi Poco F5 (Android 15 / HyperOS 3.0, `1080×2400 @ 450dpi`, 3-button navigation)** using real `Display #0` captures via Shizuku `rish` (38 screenshots) + parallel VibeAudio-scoped `logcat` audit (`21:49:49–22:13:52`, `7,254` lines scanned, `0` ring-buffer wrap). Full summary archived at [`docs/qa/v4.2.8-dogfood-and-fixes.md`](../qa/v4.2.8-dogfood-and-fixes.md).

- **Dogfooding Stability & Metrics (`v4.2.7`):**
  - Warm launch (`Activities: 0`): **`334 ms`** (`WaitTime: 337 ms`).
  - Memory (`dumpsys meminfo`): idle BG **`202.7 MB` PSS** → active UI (174 cloud covers + WebView + paused Media3) **`310.2 MB` PSS** (`+107.5 MB`, Graphics `+68.8 MB`).
  - Logs & audio: **`0` crashes / ANRs / JS console errors / `Blocked aria-hidden` / OOMs**; `AudioTrackImpl` logged **`[audioTrackData][fine]` (`m:0 s:0 k:0 z:0`)** across active playback; background audio + HyperOS Dynamic Island waveform stayed uninterrupted across app switches.
  - Verified strong `v4.2.5–v4.2.7` features: `Paper` (Light) / `Charcoal` / `AMOLED` themes (auto dark status-bar ink in `Paper`), WCAG-clamped Dynamic Cover Accent (rose-coral *Norwegian Wood*, periwinkle *Harry Potter*, citron *The Sandman*), frameless `CC` stage + slim adaptive `+0.25s` `Sync` chip + layered Back stack, `MiniPlayerDock` Option A (hide paused at top, scroll-down tuck, scroll-up return, first-try swipe-to-dismiss), and clean local-folder UI (`FolderPlus` `44×44`).
- **Fixes Shipped in `v4.2.8` (`versionCode 20010`, commit `b1def8d`):**
  - **`DF-01` (P2):** Fixed frozen/inflated `"book left"` (`10:03:52` vs live `9:29:36`) across `MiniPlayerDock.tsx`, `DriveModeView.tsx`, `HomeView.tsx`, and `PowerToolsSheet.tsx` by passing live `durationMs` / `heroDurMs` to `computeBookElapsedTotal()` and guarding `bookElapsedMs` in [`packages/core/src/playback.ts`](../../packages/core/src/playback.ts) when `bookTotalMs <= 0`. Added regression test in [`packages/core/src/core.test.ts`](../../packages/core/src/core.test.ts).
  - **`DF-02` (P2):** Distinguished `pastLastCue` (`"End of captions (N cues) · Tap to generate more"`) and `beforeFirstCue` (`"Captions start shortly…"`) from intra-transcript gaps in [`LiveCaptionBand.tsx`](../../apps/web/src/features/player/LiveCaptionBand.tsx).
  - **`DF-03` (P3):** Moved `BookCard` `⋮` button to top-right cover overlay (`bg-[#1C1814]/65 backdrop-blur-sm`) and added `break-words` so 3-column grid titles (*The Dhammapada*, *Annihilation of Caste*) no longer clip mid-word without ellipsis.
  - **`DF-04` (P3):** Placed `"Your Collection"` eyebrow `whitespace-nowrap` above the `Library.` title + controls row in [`LibraryView.tsx`](../../apps/web/src/features/LibraryView.tsx).
  - **`DF-05` (P3):** Switched `Listen` Hero CTA to `Pause` (calling `togglePlayPause()`) when `isHeroCurrent && isPlaying`.
  - **`DF-06` (P3):** Increased `PlayerSheets.tsx` scroll container bottom padding (`pb-6 → pb-10`) so `Save Quote Card PNG` clears the `h-6` bottom scrim.
  - **`QW-1..QW-5`:** Smart `'all'` default tab on `Library` when `localBooks.length === 0 && catalog.length > 0` (respecting `libraryIntent` & manual tab picks); `whitespace-nowrap` on short toast messages with action button (`App.tsx`); `skipBackSec`/`skipForwardSec` labels on `ImmersionReaderView` arrows; distinct `Sun` / `Moon` / `Contrast` theme toggle icons on `Listen`; 2-line model/size pills (`Base` / `Indic` / `Small` / `Int8`) in `SubtitlesAiSheet`.
- **Root-Cause Verification (`0/3 → 0/2 Finished`):** Confirmed expected behavior (`StatsSettingsView.tsx` computes `finished / (started + finished)`; `playback.ts` classifies `< 3s` as `'new'`, so pausing *The Sandman* Ch 1 at `2.7s` moved it back to `'new'`).
- **CI Verification (`b1def8d`):**
  - `Build Android APK` (`53007004072`): **`success`** (`2m10s` — `typecheck`, `vitest`, `vite build`, `cap sync`, `app-debug.apk` `69 MB`, SHA-256 `5fb28514...80be9fd841`).
  - `VibeAudio v2 CI` (`53006929511`): **`success`**.
  - `pages-build-deployment` (`53006928394`): **`success`**.

---

## Pass 20 — Neon Static Audit (`NB-01..NB-06`), `v4.2.8` Live Verification & `v4.2.9` Beta-Lock Smoke Test (2026-12-31 → 2027-01-01)

Following an independent static cross-check by Neon against `d76cf75`, all **6/6** reported defects (`NB-01..NB-06`) were verified against source and combined with live Poco F5 testing of `v4.2.8` (`20010`) — uncovering 2 additional live visual issues (`QW-3` icon/label overlap and `DF-06` un-scrolled `Quote Card` scrim). All 8 fixes shipped in **`v4.2.9` (`versionCode 20011`, commit `f13792b`, CI run `53015207400`)**. Full summary: [`docs/qa/v4.2.9-beta-smoke-and-fixes.md`](../qa/v4.2.9-beta-smoke-and-fixes.md).

- **`v4.2.8` Live Baseline (Poco F5, Android 15 / HyperOS 3.0):**
  - Cold launch: **`810 ms`** (`WaitTime: 826 ms`); Total PSS: **`256.4 MB`** (`-61 MB` vs `v4.2.7`); **`0` crashes / ANRs / JS errors / `aria-hidden`**; `AudioTrackImpl fine (m:0 s:0 k:0 z:0)`; single playback notification slot `1001`.
  - Confirmed live: **`DF-01` PASS** (*Norwegian Wood* `4:33:04 → 4:32:55` Hero & Mini identical `→ 4:32:41` Drive Mode `→ 4:32:17` Player), **`DF-04` PASS**, **`DF-05` PASS**, **`QW-2` PASS** (single-line `"Bookmark saved | Edit"`), **`QW-4` PASS** (`Moon` / `Contrast` / `Sun` + `Paper` dark status-bar ink).
  - Caught live: **`NB-01` (`QW-1`) reset**, **`NB-04` (`32×32px` + `backdrop-blur-sm` + cover-title clash)**, **`QW-3` (`15`/`30` arc overlap)**, and **`DF-06` (bottom scrim darkening `Save Quote Card PNG`)**.
- **`v4.2.9` Fixes (`f13792b`, `18 files`, `+138 / -97`):**
  - **`NB-01`:** Lifted `librarySourceTab` + `librarySourceUserPicked` into `useVibeStore.ts` so `Library` remembers `On Phone (0)` across tab switches.
  - **`NB-02`:** Reordered `App.tsx` Back/Escape hierarchy (`activeSheet` before `readerOpen` / `driveModeOpen`) and removed capture-phase `Escape` hijack from `LiveCaptionBand.tsx`.
  - **`NB-03`:** Passed live `durationMs` and `expectedTotalChapters` in `ChaptersDocsSheet.tsx` and extrapolated missing tail chapters in `packages/core/src/playback.ts` (with regression test in `packages/core/src/core.test.ts`).
  - **`NB-04`:** Removed `backdrop-blur-sm` from `BookCard.tsx`, kept covers 100% unobstructed, and placed `⋮` beside the author line with a full `44×44px` tap target.
  - **`QW-3`:** Switched `ImmersionReaderView.tsx` skip buttons to `h-12 w-12 gap-0.5` with `15px` icons and `10.5px` mono labels (`15`/`30`).
  - **`DF-06`:** Compacted `BookmarkQuoteSheet.tsx` preview padding/width and slimmed `PlayerSheets.tsx` bottom scrim `h-6 → h-3`.
  - **`NB-05` & `NB-06`:** Added `draggingRef` click-through suppression in `MiniPlayerDock.tsx` and singular `"1 event"` / plural `"events"` in `NotesView.tsx`.
- **`v4.2.9` Live Smoke Verification (`versionCode 20011`, `2027-01-01 00:02:02`):**
  - **Build & CI:** `Build Android APK` (`53015207400`): **`success`** (`3m21s`, `69 MB` `app-debug.apk`, SHA-256 `86aaed08...f5a68370`).
  - **Runtime:** Hot launch **`129 ms`**; **`TOTAL PSS: 253.7 MB`** (`Graphics: 72.4 MB`, down **`14 MB`** vs `v4.2.7` after removing per-card `backdrop-blur-sm`; `SwapPss: 412 KB`); **`logcat -b crash` empty**; single media notification slot `id=1001` (alongside active silent `id=4207` `vibeaudio_overnight_srt` worker).
  - **Live visual PASS:** **`NB-01` PASS** (`On Phone (0)` persisted across `Notes → Library`), **`NB-04` PASS** (clean unobstructed covers + full-width titles + author-row `⋮`), **`DF-04` PASS**, **`DF-06` PASS** (solid warm amber `Save Quote Card PNG` with zero scrim overlap), **`QW-3` PASS** (crisp `↺ 15` / `↻ 30` with clean separation).
  - *Separate non-blocking notes observed:* Old pre-language-lock Whisper cues on *Anandmath* Ch 1 contain mixed Urdu/Arabic/Latin script (can be cleared & re-run via `Spoken Audio: हिंदी`); *The Buddha and His Dhamma* source JPG has baked-in white horizontal margins.

---

## Pass 21 — `v4.2.10 → v4.2.13` Beta-Lock Hardening, Whole-Chapter Auto-Pilot CC & Live `Display #0` Audit (2027-01-01)

Full release chronicle across `v4.2.10` (`20012`), `v4.2.11` (`20013`), `v4.2.12` (`20014`), and `v4.2.13` (`20015`). Detailed audit: [`docs/qa/v4.2.13-beta-ready-audit.md`](../qa/v4.2.13-beta-ready-audit.md).

- **`v4.2.10` (`20012`, `65884f7` + `d5b30a8`):**
  - Feathered `AuroraBackdrop` across **all 3 themes** (Charcoal, Paper Light, and True AMOLED), removing the hard horizontal seam above `Picked Up` on `Listen.`, adding adaptive cover accent variables to `DriveModeView`, hiding `MiniPlayerDock` while `Listen.` Hero is visible, and removing the last remaining `backdrop-blur-md` (`LiveCaptionBand` `Sync` chip).
  - Resolved Neon static audit items `CA-01..CA-18` (incl. `UsbBackupWorker` rollback, `openBook` `lastStableLoadedTrackKey`, `aiSuppressedKeys`, `MiniPlayerDock` `pointercancel`/`blur`/`visibilitychange`, `SafeUriResolver.isNormalizedDocId()`, `Media3AudioService` unauthorized-intent guard, `VibeToolsPlugin` streaming clip cap, `VibeDownloaderPlugin` suffix normalization, `sync-api` applied counts/`book_id` guard/`COALESCE`/rate limit, `sync-client` export allowlist + prototype-key guard, `kruti-dev` `bZ`/`ZZ`, `srt-parser`, `chapter-markers`, `playback`, `android-release.yml` fail-closed on tags + unit tests/lint/16 KB ELF check, `ci.yml` `permissions: contents: read`).
  - Phone-MCP VD (`displayId: 9`) smoke verified `Listen.`, theme cycle, `Library` `NB-01`, `Back` stack, `Drive Mode`, and `You` (`CRASH_BUFFER_CLEAN`, `235.7 MB PSS` peak across 2 WebViews) and caught `2×` P3 `Blocked aria-hidden` warnings.
- **`v4.2.11` (`20013`, `6489db9` + `a0805e8`):**
  - Fixed bilingual `EN ↔ HI` switching (`resolveTrackKey`), namespaced bilingual offline audio caches (`${bookId}:hi` / `${bookId}:en`), enforced strict language-safe ASR model pairing (`resolveEffectiveSubtitleLang` / `resolvePreferredAsrModel`: `indic-conformer-hi` for HI, `whisper-base-en-hi` for EN, zero cross-language fallback), updated `SubtitlesAiSheet` & `ChaptersDocsSheet`, and fixed both `Blocked aria-hidden` warnings.
- **`v4.2.12` (`20014`, `0d68f27`):**
  - Live `logcat` hotfix restoring `loadedTrackKey` strictly to `${bookId}:${chapterIndex}` (matching `Media3Audio` ticks & `engine.subscribe`) while keeping `switchedTrack` powered by `resolveTrackKey()` + chapter URL.
- **`v4.2.13` (`20015`, `faef8e0`) — Current Beta-Ready Build:**
  - **Whole-Chapter Continuous Auto-Pilot `CC`:** `LookaheadAsrWorker.kt` streams remaining chapter (up to `3600s`) with `keepRecognizerLoaded: true` (zero reload delay), atomic `.srt` checkpoints every `10` cues (+ final merge on `OK`/`BATTERY_LOW`/`CANCELLED`), smart thermal pacing (`55ms` after `18` cues), instant seek recovery, `VibeAiPlugin.releaseAsrMemory()` on `CC` OFF, `cancelAutoCc()` bilingual `lastIndexOf(':')` fix, and calm `Preparing captions…` copy.
  - **CI Verification:** `Build Android APK` (`53040328119`) **`success`** (`4m03s`, `69 MB` `app-debug.apk`, SHA-256 `c601838b...5bf22338`, `14` `arm64-v8a` `.so` 16 KB aligned OK); `VibeAudio v2 CI` (`53040320761`) **`success`**.
  - **Live `Display #0` (`1080×2400`) Verification (`2027-01-01 09:34 → 09:40`):**
    - Hot launch **`126 ms`**; **`CRASH_BUFFER_CLEAN`**; **`0` `Blocked aria-hidden`** warnings!
    - **`releaseAsrMemory()` proof:** `CC` ON **`678.0 MB PSS`** (`Native 479.4 MB`) → `CC` OFF **`362.1 MB PSS`** (`Native 165.2 MB`) = **`-314 MB` Native Heap / `-316 MB` PSS** freed in `< 3.5s`.
    - Live visual **PASS** across `Listen.` (zero Aurora seam in Dark / AMOLED / Paper Light), `Library.`, `NowPlayingView` (`Play ↔ Pause` synced + `0:51 → 0:53`), bilingual `हि ↔ EN` switch (*The Last Wish* `1:19:29` ↔ `2:17`), `Player Tools`, `Audio Studio`, zero-tap auto-CC (`whisper-base-en-hi` auto-downloaded + `20+` live `subtitleCue` events in `16s`), and `Drive Mode` (rose-dust adaptive accent).

---

## Pass 22 — `v4.2.14 → v4.2.15` Immersion Reader Sync, Smart EPUB Splitting & PC Handoff Research (2027-01-01)

Detailed handoff note: [`docs/qa/v4.2.14-15-reader-epub-sync-and-handoff.md`](../qa/v4.2.14-15-reader-epub-sync-and-handoff.md). Deep research report: [`docs/research/precomputed-sync-rtx4050-and-l2-clarity-research.md`](../research/precomputed-sync-rtx4050-and-l2-clarity-research.md).

- **`v4.2.14` (`20016`, `2e9eb15`):** Fixed bilingual `Live Match` track key (`ER-01`), SAF companion `.srt` key (`ER-02`), auto-load of cached native `.srt` on Reader open (`ER-03`, live-verified in `logcat`), and `.txt` copy + `h-11` bookmark (`ER-04`). CI `#53088974620` & APK `#53088981189` green.
- **`v4.2.15` (`20017`, `3e494f4`):** Added smart EPUB `toc.ncx` / `nav.xhtml` anchor splitting in `ebook-loader.ts` (dry-run on *Sword of Destiny* EPUB: 4 Calibre blobs → **48 story sections**), repeated chapter name numbering in `ImmersionReaderView.tsx`, and silent auto-start of `Live Match` whole-chapter captions when Reader opens with 0 cues. CI `#53090522033` & APK `#53090527489` green (`69 MB`, SHA-256 `6e561b5f...c3cb289e7a`).
- **Precomputed Sync & L2 Clarity Deep Research:** Documented storage/speed math for live catalog (`176` books / `4,834` chapters; `.sync.json.gz` **~70–180 MB total** vs. word-level `.smil` **~140–320 MB**), RTX 4050 6 GB `faster-whisper`/`WhisperX`/`stable-ts` throughput, Hindi word-level MAE benchmarks, and why **`0.85×` + `250–500 Hz` cut + `2–4 kHz` boost + `Voice Boost` DRC** outperforms 16 kHz neural denoising on clean studio audiobooks.

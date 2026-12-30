# VibeAudio v4 — On-Device AI & Audio DSP

This reference documents the on-device AI subsystem (`apps/android/app/src/main/java/com/vibeaudio/app/ai/`) and the real-time native audio DSP / neural speech enhancement pipeline (`VibeAudioProcessor`, `NeuralDenoiserEngine`, `AudioDspManager`).

---

## 1. `VibeAiPlugin.kt` — Capacitor Bridge Surface

Source: [VibeAiPlugin.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/ai/VibeAiPlugin.kt) (`@CapacitorPlugin(name = "VibeAi")`).

### `@PluginMethod`s

| Method | Parameters | Behavior |
| --- | --- | --- |
| `listModelPacks` | — | Returns `{ supported: true, packs: [...], denoiseMode }`. Each pack includes `id`, `name`, `script`, `runtime`, `sizeMb`, `chargingOnly`, `status` (`"ready"` / `"not_downloaded"`), `downloadedBytes`. |
| `downloadModelPack` | `id` | Validates `ModelPackCatalog.find(id)`, resolves `{ ok: true, started: true }`, and streams progress via `modelDownloadProgress` events. |
| `cancelModelDownload` | `id` | Cancels active OkHttp `Call` in `ModelPackDownloader`. |
| `deleteModelPack` | `id` | Resets `denoiser` to `"off"` if deleting an active denoiser pack (`gtcrn-denoise` / `dpdfnet-denoise`), then deletes `filesDir/models/<id>/`. |
| `setDenoiseMode` | `mode` (`"off"` / `"light"` / `"studio"`) | Checks pack readiness, switches `NeuralDenoiserEngine`, and invokes `VibeServiceActions.denoiseResetHook` to clear any exponential backoff bypass on `VibeAudioProcessor`. |
| `getCachedSrt` | `bookId`, `chapterIndex` | Reads `filesDir/subtitles/<safeBookId>_ch<chapterIndex>.srt` if present. |
| `startLookaheadSubtitles` | `bookId`, `chapterIndex`, `fileUri`, `modelId`, `lang`, `startMs`, `chapterOffsetMs`, `lookaheadSec` | Enforces `SafeUriResolver` on `file://` URIs (or requires `content://`), verifies model pack readiness, starts `LookaheadAsrWorker`, and emits `subtitleCue` and `subtitleStatus`. |
| `stopLookaheadSubtitles` | — | Cancels active `LookaheadAsrWorker` coroutine job. |
| `indexBookCues` | `bookId`, `chapterIndex`, `cues[]` | Indexes `{ startMs, endMs, text }` cues into `RagIndexManager`. |
| `querySpoilerFreeRag` | `bookId`, `maxChapterIndex`, `maxPositionMs`, `query`, `limit` | Queries `RagIndexManager.searchSpoilerFree(...)` and returns `{ supported: true, totalIndexed, answer, hits }`. |

### Lifecycle Synchronization (`denoiserLock`)

`VibeAiPlugin.activeDenoiser` is guarded by `VibeAiPlugin.denoiserLock` and shared with `Media3AudioService`:
- On `VibeAiPlugin.handleOnDestroy()`, `isPluginAlive = false`. If `Media3AudioService.instance == null`, `denoiser.release()` runs immediately; otherwise the denoiser remains alive for background playback until `Media3AudioService.onDestroy()` releases it under the same `denoiserLock`.

---

## 2. `ModelPackCatalog` & `ModelPackDownloader.kt`

Zero model weights are bundled in the APK. Every pack is downloaded on demand into `filesDir/models/<packId>/` ([ModelPackCatalog.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/ai/ModelPackCatalog.kt), [ModelPackDownloader.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/ai/ModelPackDownloader.kt)).

### 2.1 Complete `ModelPackCatalog.ALL` Manifest

| Pack ID | Display Name | `script` | `runtime` | `sizeMb` | `chargingOnly` | Files & Pinned SHA-256 |
| --- | --- | --- | --- | ---: | :---: | --- |
| `silero-vad` | Silero VAD (Speech Segments) | `vad` | `sherpa-onnx` | `0.6` | `false` | `silero_vad.onnx` (`9e2449e1...cbb1fd6`) — `k2-fsa/sherpa-onnx` `asr-models` |
| `gtcrn-denoise` | GTCRN Speech Denoiser (Light) | `denoise` | `sherpa-onnx` | `0.5` | `false` | `gtcrn_simple.onnx` (`e77603ac...3ae1b534`) — `k2-fsa/sherpa-onnx` `speech-enhancement-models` |
| `dpdfnet-denoise` | DPDFNet Speech Enhancer (Studio) | `denoise` | `sherpa-onnx` | `8.4` | `false` | `dpdfnet_baseline.onnx` (`debaf0e8...738151a`) — `k2-fsa/sherpa-onnx` `speech-enhancement-models` |
| `whisper-base-en-hi` | Whisper Base (EN + HI) | `en-hi` | `sherpa-onnx` | `153.2` | `false` | `base-encoder.int8.onnx` (`0b8fb130...ca0a1e11`), `base-decoder.int8.onnx` (`9759d217...409dc02d`), `base-tokens.txt` (`b34b360d...f2fa126`) — `csukuangfj/sherpa-onnx-whisper-base` |
| `indic-conformer-hi` | IndicConformer Hindi (Devanagari) | `hi` | `sherpa-onnx` | `188.0` | `false` | `model.int8.onnx` (`b99a0183...bb77075d`), `tokens.txt` (`743aeb75...a424882`) — `meetsync/indic-conformer-onnx-sherpa` |
| `whisper-small-en-hi` | Whisper Small (EN + HI) | `en-hi` | `sherpa-onnx` | `358.1` | `true` | `small-encoder.int8.onnx` (`4cbe7b22...d9f33a9`), `small-decoder.int8.onnx` (`acad50b5...fb69a8ee`), `small-tokens.txt` (`b34b360d...f2fa126`) — `csukuangfj/sherpa-onnx-whisper-small` |
| `whisper-hinglish-int8` | Whisper Hinglish (Roman HI+EN) | `hinglish` | `sherpa-onnx` | `1693.4` | `true` | `encoder.int8.onnx` (`efe2b26b...e307408`), `decoder.int8.onnx` (`b92bf6d1...ef11a30`), `tokens.txt` (`b34b360d...f2fa126`) — `deepankar17/whisper-hinglish-sherpa-onnx-int8` |

### 2.2 Download Integrity & Security Controls (`ModelPackDownloader`)

- **Host Allowlist**: Permits HTTPS only from `huggingface.co`, `*.hf.co`, `*.huggingface.co`, `github.com`, `*.githubusercontent.com`, `*.github.com`; redirects (`followRedirects(false)`, max 8 hops) re-validate every `Location` target.
- **Fail-Closed SHA-256 & `.ready` Sentinel**: `verifySha256()` returns `false` if `expectedHex` is null/blank. Each downloaded `.part` file must match its pinned SHA-256 before atomic rename; once all files pass, a `.ready` sentinel is written. `verifyLegacyPacks()` upgrades pre-sentinel directories on load only if every file matches its pinned hash.
- **Resumable Range & Guards**: Supports `Range: bytes=<existing>-` + `If-Range` (`.etag`), validates `HTTP 206` `Content-Range`, auto-recovers once on `HTTP 416`, enforces `maxPackFileBytes = 1200 MB` per artifact, checks `StatFs` `+ 64 MB` headroom, and blocks downloads of packs `>= 100 MB` when battery `< 20%` and unplugged.

---

## 3. Lookahead ASR, PCM Decoding & Overnight SRT Pipeline

Sources: [PcmLookaheadDecoder.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/ai/PcmLookaheadDecoder.kt), [LookaheadAsrWorker.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/ai/LookaheadAsrWorker.kt), [OvernightSrtWorker.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/ai/OvernightSrtWorker.kt).

```mermaid
flowchart LR
    Src["Local file:// or SAF content://"] --> Dec["PcmLookaheadDecoder (MediaExtractor + MediaCodec)"]
    Dec -->|"1-pole 7kHz LPF + prevSample interp"| PCM["16 kHz Mono Float32 PCM (2s chunks)"]
    PCM -->|"silero-vad ready"| VAD["Silero VAD (512-sample residual buffer)"]
    PCM -->|"VAD absent"| Fallback["10s Chunk Buffer (160,000 samples)"]
    VAD -->|"speech segments"| Mutex["asrMutex + OfflineRecognizer (INT8, 4 threads)"]
    Fallback --> Mutex
    Mutex -->|"relative to chapterOffsetMs"| Cue["Emit subtitleCue -> WebView"]
    Mutex --> Merge["mergeCues + .srt.tmp atomic rename"]
    Merge --> RAG["RagIndexManager (SQLite WAL)"]
```

### 3.1 `PcmLookaheadDecoder.kt`

- **Source Validation**: Resolves `file://` strictly via `SafeUriResolver.resolveAllowedLocalFile()` and `content://` via `MediaExtractor.setDataSource(context, uri, null)`; rejects any other scheme with `DecodeOutcome.BAD_SOURCE`.
- **Format & Resampling**:
  - Decodes both `AudioFormat.ENCODING_PCM_16BIT` and `AudioFormat.ENCODING_PCM_FLOAT`, downmixing multi-channel audio to mono (`sum / srcChannels`).
  - When `srcSampleRate > 16,000`, applies a persistent 1-pole low-pass anti-aliasing filter (`fc = 7,000 Hz`, `alpha = dt / (rc + dt)`) before downsampling.
  - Uses linear interpolation across `step = srcSampleRate / 16000.0` with **`prevSample` / `hasPrevSample` boundary interpolation** (`resamplePhase = pos - totalFrames`) so consecutive `MediaCodec` output buffers stitch seamlessly without phase clicks or drift.
  - Emits `32,000`-sample (2-second) `FloatArray` chunks anchored to `presentationTimeUs / 1000L`.
- **`DecodeOutcome`**: `OK`, `CANCELLED`, `BATTERY_LOW`, `STALL` (`MAX_STALL_ITERS = 250` iterations without codec progress), `BAD_SOURCE`.

### 3.2 `LookaheadAsrWorker.kt`

- **Concurrency & Native Heap Safety**:
  - Process-wide `Companion.asrMutex` (`Mutex`) serializes every `OfflineRecognizer` and `Vad` native call across live lookahead and overnight batch jobs.
  - Uses `runGeneration` (`AtomicInteger`) and calls `prevJob?.cancelAndJoin()` before touching native `sherpa-onnx` handles.
  - **Native Heap Release**: When `keepRecognizerLoaded == false` (interactive lookahead), `finally` immediately calls `recognizer?.release()`, reclaiming ~250–350 MB of native ONNX heap (approx. `-89%` Native Heap overhead when idle).
- **Silero VAD 512-Sample Residual Buffer**:
  - `SileroVadModelConfig`: `threshold = 0.48f`, `minSilenceDuration = 0.45f`, `minSpeechDuration = 0.25f`, `windowSize = 512`, `maxSpeechDuration = 12f`, `numThreads = 1`.
  - Incoming `PcmLookaheadDecoder` chunks are copied into `vadResidual = FloatArray(512)` with `vadResidualLen` tracking leftovers across chunk boundaries; on `DecodeOutcome.OK`, trailing samples are zero-padded to 512 and flushed via `activeVad.flush()`.
- **Chapter Offset Anchoring (`chapterOffsetMs` / `startOffsetMs`)**:
  - Multi-chapter M4B/M4A files decode starting at `decodeStartMs = chapterOffsetMs.coerceAtLeast(0L) + startMs`, while emitted cues and `.srt` timestamps subtract `safeOffsetMs` (`relStart = (segStartMs - safeOffsetMs).coerceAtLeast(0L)`), producing chapter-relative cue times.
- **Deduplication & Atomic `.srt` Write**:
  - `mergeCues()` merges newly transcribed cues with existing cues on disk, deduplicating overlaps (`|prev.startMs - row.startMs| < 1200 ms` or `overlap > 50%` of shorter cue) by retaining the longer text.
  - Writes to `<safeId>_ch<chapterIndex>.srt.tmp` and commits via `tmpFile.renameTo(targetFile)` (POSIX atomic replace), then calls `ragIndex.indexChapterCues(...)`.

### 3.3 `OvernightSrtWorker.kt`

- WorkManager `CoroutineWorker` scheduled by `VibeToolsPlugin.scheduleOvernightSrt` (`UniqueWork` key `srt_${bookId}_${chapterIndex}`, `ExistingWorkPolicy.REPLACE`) with `requiresCharging = true`, `requiresBatteryNotLow = true`, `NetworkType.NOT_REQUIRED`.
- Reads `KEY_START_OFFSET_MS` (`startOffsetMs`) and passes `keepRecognizerLoaded = true` to `LookaheadAsrWorker.start(...)` so the Whisper/Conformer model stays resident in memory across consecutive `<= 180s` chunks (minimum `30s`, `maxSec` clamped `30..1800`).
- Persists progress after each completed chunk in `SharedPreferences("vibeaudio_overnight_srt")` under `offset_${bookId}_${chapterIndex}` and yields `Result.retry()` at a 7-minute wall-clock budget (`7L * 60L * 1_000_000_000L`) before WorkManager's 10-minute execution limit.
- Cleans up via `withContext(NonCancellable) { worker.releaseAndWait() }` so native `OfflineRecognizer` / `Vad` handles are always freed on completion or cancellation.

---

## 4. `RagIndexManager.kt` — Offline Spoiler-Free SQLite WAL Index

Source: [RagIndexManager.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/ai/RagIndexManager.kt).

- **Database & WAL Concurrency**: Singleton `SQLiteOpenHelper` for `vibe_rag.db` (version 2). In `onConfigure`, enables `db.enableWriteAheadLogging()` and `PRAGMA busy_timeout = 5000` so concurrent "Ask Book" queries and `OvernightSrtWorker` writes never collide with `SQLiteDatabaseLockedException`.
- **Schema (Universal OEM-Safe SQLite — avoids FTS5)**:
  - `transcript_cues (id INTEGER PRIMARY KEY AUTOINCREMENT, book_id TEXT NOT NULL, chapter_index INTEGER NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, text TEXT NOT NULL, text_lower TEXT NOT NULL)`
  - Index: `idx_cues_book_pos ON transcript_cues (book_id, chapter_index, end_ms)`
- **Multilingual Token Extraction (`extractTokens`)**:
  - Lowercases input (`Locale.ROOT`), strips punctuation while preserving Latin, Devanagari combining marks, and Hinglish via `[^\p{L}\p{M}\p{N}\s]`, splits on whitespace, drops English stop-words (`the`, `and`, `for`, `recap`, etc.), keeps tokens `length >= 2`, deduplicates, and caps at `.take(8)`.
- **Hard Spoiler-Free Predicate**:
  Every query (`recap` or token-scored) strictly enforces:
  ```sql
  WHERE book_id = ?
    AND (chapter_index < ? OR (chapter_index = ? AND end_ms <= ?))
  ```
  - **Recap / Blank Mode** (empty tokens or `\brecap\b`): returns the most recent `limit` (`1..20`) cues up to `maxPositionMs`, reversed into chronological order.
  - **Token Search Mode**: filters by `LIKE %tok%` OR-clauses and ranks by `match_score DESC, chapter_index ASC, start_ms ASC`.

---

## 5. Real-Time Audio DSP & Neural Speech Enhancement

Sources: [VibeAudioProcessor.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/VibeAudioProcessor.kt), [NeuralDenoiserProcessor.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/ai/NeuralDenoiserProcessor.kt), [AudioDspManager.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/AudioDspManager.kt).

### 5.1 `NeuralDenoiserEngine` (GTCRN Light vs DPDFNet Studio)

| Mode | Pack ID | Model & Config | Threads | Characteristics |
| --- | --- | --- | :---: | --- |
| `"light"` | `gtcrn-denoise` | `gtcrn_simple.onnx` (`0.5 MB`) | `2` (CPU) | Ultra-low CPU footprint |
| `"studio"` | `dpdfnet-denoise` | `dpdfnet_baseline.onnx` (`8.4 MB`, `attenuationLimitDb = 18.0f`) | `2` (CPU) | High-clarity speech enhancement |

- **Dual-Channel Isolation**: Instantiates separate `denoiserLeft` and `denoiserRight` `OfflineSpeechDenoiser` handles so stereo channels never share mutable native C++ state.
- **16 kHz Pre-Resampling & Persistent 1-Pole LPF (`prepare16k`)**:
  - Models operate at `16,000 Hz`. For `sampleRate > 16,000`, `prepare16k` applies a persistent per-channel 1-pole LPF (`fc = 6,500 Hz`, state `lpfPrevL`/`lpfPrevR`) before linear downsampling; for `< 16,000 Hz`, it pre-upsamples to 16 kHz in Kotlin so `sherpa-onnx` never allocates an internal C++ resampler per chunk.
  - Denoised output is linearly resampled back to exact input `samples.size` using reusable scratch arrays (`scratchFilt*`, `scratch16k*`, `scratchOut*`) to prevent GC churn on ExoPlayer's audio thread.
- **`ReentrantReadWriteLock` Safety**:
  - `process()` and `processStereo()` acquire `lock.read`.
  - `setMode()`, `resetFilterState()` (invoked by `VibeAudioProcessor.onFlush()` on seek/discontinuity), and `release()` acquire `lock.write`, guaranteeing native C++ handles cannot be freed while an audio frame is in flight (preventing JNI `SIGSEGV`).

### 5.2 `VibeAudioProcessor` (Media3 `BaseAudioProcessor`)

- **PCM16 Enforcement**: `Media3AudioService` overrides `DefaultRenderersFactory.buildAudioSink` with `.setEnableFloatOutput(false)` so ExoPlayer never bypasses `VibeAudioProcessor`; `onConfigure` returns `NOT_SET` for non-`ENCODING_PCM_16BIT`.
- **Exponential Backoff Bypass**: Measures wall time per chunk against `budgetMs = (frameCount * 1000.0) / sampleRate`:
  - Mono: increments `slowDenoiseStreak` when `tookMs > budgetMs * 0.85`; bypasses after `>= 3` consecutive slow chunks.
  - Stereo: increments `slowDenoiseStreak` when `tookMs > budgetMs * 0.90`; bypasses after `>= 5` consecutive slow chunks.
  - `triggerDenoiseBypass()` disables denoising for `15L * (1L shl denoiseRetryCount.coerceAtMost(4))` seconds (15s -> 30s -> 60s...), retrying up to `maxDenoiseRetries = 2` times; cleared on `onConfigure()` or `VibeServiceActions.denoiseResetHook`.
- **Mono Downmix, Balance & BT Keepalive**:
  - **Mono**: `(left + right) * 0.5f` (or denoises mid channel once before duplicating L/R).
  - **Stereo Balance**: Attenuates opposite channel via `leftGain = 1 - balance` (`balance > 0`) / `rightGain = 1 + balance` (`balance < 0`), clamped `-1f..1f`.
  - **Anti-BT-Clip Keepalive**: When `antiBtClipEnabled && isBluetoothActive`, adds lock-free XorShift32 pink-filtered ultra-low-level noise (`pinkState = 0.92f * pinkState + 0.08f * white`) to keep Bluetooth A2DP codecs awake during quiet speech pauses.

### 5.3 `AudioDspManager`

Attached directly to `ExoPlayer.audioSessionId` (and re-verified via `reattachIfNeeded` when `AudioDeviceCallback` fires):
- **5-Band `Equalizer`**: Maps `bandsDb` to device bands closest to **`60 Hz`, `230 Hz`, `910 Hz`, `4,000 Hz`, `14,000 Hz`** (`±15 dB`, enabled when any `|db| > 0.05`).
- **`LoudnessEnhancer`**: `0.0..15.0 dB` (`gainMb = roundToInt(boostDb * 100)`).
- **`DynamicsProcessing` (API 28+ / Android P+)**: `VARIANT_FAVOR_FREQUENCY_RESOLUTION`, 2 channels, 1 broadband speech MBC stage (`MbcBand`: `18000 Hz`, attack `8 ms`, release `160 ms`, ratio `3.2:1`, threshold `-26 dBFS`, knee `8 dB`, noise gate `-55 dBFS`, pre-gain `1.0 dB`, post-gain `2.5 dB`) + always-provisioned **brickwall safety limiter** (`attack 1.5 ms`, `release 60 ms`, `ratio 10:1`, `threshold -1.5 dBFS`, `postGain 0 dB`), enabled whenever `lastVoiceBoost || lastBoostDb > 0.0 || lastBandsDb.any { it > 0.05 }`.

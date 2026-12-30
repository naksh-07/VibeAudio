# VibeAudio v4 — Android Native Architecture & Capacitor Bridges

This reference documents every native Android Capacitor plugin, foreground service, background worker, DSP/processor hook, widget provider, and security boundary in `apps/android/app/src/main/java/com/vibeaudio/app/`.

---

## 1. Gradle Toolchain, SDK Targets & Dependencies

Verified from [apps/android/build.gradle](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/build.gradle), [apps/android/variables.gradle](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/variables.gradle), [apps/android/app/build.gradle](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/build.gradle), and [apps/android/gradle.properties](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/gradle.properties):

| Property / Artifact | Value | Notes |
| --- | --- | --- |
| Application ID / Namespace | `com.vibeaudio.app` | `versionCode 20002`, `versionName "4.2.0"` |
| Gradle Wrapper | `8.2.1` (`gradle-8.2.1-all.zip`) | JVM args `-Xmx1536m`, `android.useAndroidX=true` |
| Android Gradle Plugin / Kotlin | `8.2.1` / `1.9.22` | `JavaVersion.VERSION_17`, `jvmTarget = '17'` |
| `compileSdk` / `targetSdk` / `minSdk` | `35` / `35` / `24` | `android.suppressUnsupportedCompileSdk=35` |
| Native ABI Filter | `arm64-v8a` only | Excludes `armeabi-v7a` / `x86` AI binaries |
| `packaging.jniLibs.pickFirsts` | `lib/arm64-v8a/libc++_shared.so` | Resolves C++ STL collisions across native libs |
| `buildTypes.release` | `minifyEnabled false` | Uses `proguard-android.txt` + `proguard-rules.pro` |

### Native Dependencies (`apps/android/app/build.gradle`)

| Library | Exact Version | Purpose |
| --- | --- | --- |
| `androidx.media3:media3-exoplayer` | `1.8.0` | Audio playback, `ClippingConfiguration`, `BaseAudioProcessor` |
| `androidx.media3:media3-session` | `1.8.0` | `MediaLibraryService`, `MediaSession`, Android Auto, notification |
| `androidx.media3:media3-common` | `1.8.0` | `MediaItem`, `PlaybackParameters`, `ForwardingPlayer` |
| `com.github.k2-fsa.sherpa-onnx:sherpa-onnx` | `v2.0.4` | On-device INT8 ASR, Silero VAD, GTCRN/DPDFNet speech denoising |
| `dev.ffmpegkit-maintained:ffmpeg-kit-audio` | `8.1.7` | Audio clip export, MP3-to-Opus transcoding, M4B/Opus tag copy |
| `com.arthenica:smart-exception-java` | `0.2.1` | Required runtime companion for `ffmpeg-kit` |
| `com.github.Adonai:jaudiotagger-android` | `2.3.14` | In-place tag editing for `.mp3` and `.flac` |
| `org.nanohttpd:nanohttpd` | `2.3.1` | Tokenized LAN HTTP 206 Range streaming server |
| `com.squareup.okhttp3:okhttp` | `4.12.0` | Resumable chapter & HuggingFace/GitHub AI pack downloader |
| `androidx.work:work-runtime-ktx` | `2.10.0` | `OvernightSrtWorker` charging-constrained `.srt` batch jobs |
| `org.jetbrains.kotlinx:kotlinx-coroutines-android` | `1.8.1` | `Dispatchers.IO` / `Default` scopes, `Mutex` serialization |
| `androidx.documentfile:documentfile` | `1.0.1` | SAF tree/document traversal and sidecar management |
| `androidx.appcompat:appcompat` | `1.6.1` | Host activity compatibility |
| `androidx.core:core-splashscreen` | `1.0.1` | Launch splash screen |
| `androidx.coordinatorlayout:coordinatorlayout` | `1.2.0` | Layout host |

---

## 2. Activity Bootstrap & Registered Capacitor Plugins

`MainActivity.java` ([MainActivity.java](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/MainActivity.java)) extends `BridgeActivity` and registers all **5** native Capacitor plugins before `super.onCreate(savedInstanceState)`:

1. `Media3AudioPlugin` (`@CapacitorPlugin(name = "Media3Audio")`)
2. `SafLibraryPlugin` (`@CapacitorPlugin(name = "SafLibrary")`)
3. `VibeDownloaderPlugin` (`@CapacitorPlugin(name = "VibeDownloader")`)
4. `VibeAiPlugin` (`@CapacitorPlugin(name = "VibeAi")`) — documented in [ON-DEVICE-AI-AND-AUDIO-DSP.md](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/docs/v4/ON-DEVICE-AI-AND-AUDIO-DSP.md)
5. `VibeToolsPlugin` (`@CapacitorPlugin(name = "VibeTools")`)

Additional `MainActivity` behaviors:
- **Portrait Lock**: Reads `lock_portrait` (default `true`) from `SharedPreferences("vibeaudio_auto_library", MODE_PRIVATE)` and applies `SCREEN_ORIENTATION_PORTRAIT` or `SCREEN_ORIENTATION_UNSPECIFIED`.
- **Android 13+ Notification Permission**: Requests `Manifest.permission.POST_NOTIFICATIONS` on `Build.VERSION_CODES.TIRAMISU`+ so Media3 foreground transport notifications are visible.
- **Android 15 Edge-to-Edge Insets**: Attaches `ViewCompat.setOnApplyWindowInsetsListener` to `android.R.id.content` for `systemBars() | displayCutout()` and injects `--android-safe-top` and `--android-safe-bottom` (in `dp`) into the WebView via `evaluateJavascript`.
- **Capacitor Host Config** (`capacitor.config.json`): `androidScheme: "https"`, `cleartext: false`, `allowMixedContent: false`, `StatusBar.overlaysWebView: true`, `backgroundColor: "#151312"`.

---

## 3. Native Architecture Overview

```mermaid
flowchart TB
    Web["WebView / TypeScript Layer"] -->|"Capacitor Bridge"| M3P["Media3AudioPlugin"]
    Web -->|"Capacitor Bridge"| SAF["SafLibraryPlugin"]
    Web -->|"Capacitor Bridge"| DL["VibeDownloaderPlugin"]
    Web -->|"Capacitor Bridge"| AI["VibeAiPlugin"]
    Web -->|"Capacitor Bridge"| TLS["VibeToolsPlugin"]

    M3P <-->|"MediaController + ServiceEventListener"| M3S["Media3AudioService (ID 1001)"]
    M3S --> Exo["ExoPlayer (PCM16, WakeMode Network)"]
    Exo --> Proc["VibeAudioProcessor (Mono/Bal/BT/AI Denoise)"]
    Exo --> DSP["AudioDspManager (EQ + Loudness + DynamicsProcessing)"]
    M3S --> Auto["Android Auto MediaLibrarySession"]
    Widgets["Compact / Wide / Micro Widgets"] -->|"internal_widget_secret"| M3S
    Tasker["14 Tasker Intents"] -->|"tasker_token (constant-time)"| M3S
```

---

## 4. `PluginCallExt.kt` — The Capacitor `getLong()` / `getInt()` Trap

In Capacitor Android, `PluginCall.getLong(name)` and `PluginCall.getInt(name)` inspect `this.data` (`org.json.JSONObject`) using strict `instanceof Long` / `instanceof Integer` checks. Because `org.json.JSONObject` parses any JS number `< 2^31` as `java.lang.Integer` and fractional/large numbers as `java.lang.Double`, calling `call.getLong("startMs", 0L)` on a JS timestamp like `15000` silently falls back to `defaultValue` (`0L`).

[PluginCallExt.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/PluginCallExt.kt) solves this with two extension helpers used across plugins for timestamps, offsets, byte caps, and chapter indices:
- **`PluginCall.optLongSafe(name: String, defaultValue: Long = 0L): Long`**: Handles `Long`, any `Number` (checking `toDouble().isFinite()`), and `String` (`.toLongOrNull()` or finite `.toDoubleOrNull()?.toLong()`).
- **`PluginCall.optIntSafe(name: String, defaultValue: Int = 0): Int`**: Handles `Int`, `Long` (clamped to `Int.MIN_VALUE..Int.MAX_VALUE`), any finite `Number`, and `String`.

---

## 5. `Media3AudioPlugin.kt` & `Media3AudioService.kt`

Source: [Media3AudioPlugin.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/Media3AudioPlugin.kt), [Media3AudioService.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/Media3AudioService.kt), [VibeServiceActions.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/VibeServiceActions.kt).

### 5.1 `@PluginMethod` Reference (`Media3Audio`)

| Method | Parameters | Behavior & Native Notes |
| --- | --- | --- |
| `loadAndPlay` | `url`, `bookId`, `title`, `author`, `chapterName`, `coverUrl`, `startOffsetMs`, `durationMs`, `startMs`, `autoPlay`, `clipChapter`, `chapterIndex` | Increments `loadRequestSeq` (`AtomicInteger`), supersedes any queued `pendingLoadCall` (`{ superseded: true }`), polls `activePlayer()` up to 20x (`180 ms`), configures `ClippingConfiguration` or unclipped offset, calls `prepare()`, persists snapshot, and flushes pending commands. Cover URIs allow `https://`, `content://`, or `SafeUriResolver.resolveAllowedCoverFile` `file://` paths. |
| `play` | — | If a `loadAndPlay` retry is pending, flips `pendingAutoPlay = true`; otherwise calls `svc.applySmartResume()` (or `p.prepare()` if `STATE_IDLE` + `p.play()`). |
| `pause` | — | Sets `pendingAutoPlay = false` if loading, pauses player, records `"pause"` history event. |
| `seekTo` | `ms` | Clears `lastPausedAtMs` and `lastOutroSkippedPos`, records `"seek"`, recovers `STATE_IDLE` via `p.prepare()`, seeks to `ms.coerceIn(0, currentTrackDurationMs)` (clipped) or `currentOffsetMs + ms` (unclipped). |
| `previewSeek` | `deltaMs` | Fast relative scrub seek clamped to `>= currentOffsetMs`. |
| `setScrubbingMode` | `enabled` | Calls `ExoPlayer.setScrubbingModeEnabled(enabled)`. |
| `setSpeed` | `speed`, `pitch` | Sets `PlaybackParameters(speed.coerceIn(0.5f, 3.0f), pitch.coerceIn(0.65f, 1.5f))`. |
| `setVolume` | `volume` | Sets `player.volume` clamped `0f..1f`. |
| `applyEffects` | `bands`, `volumeBoostDb`, `voiceBoost`, `mono`, `balance`, `antiBtClip`, `skipSilence`, `autoRewindEnabled`, `autoRewindMaxSec`, `shakeToResetSleep`, `shakeSensitivityG`, `shakeWindow`, `flipToPause`, `tiltLeftAction`, `tiltRightAction`, `fadeoutChime`, `skipBackSec`, `skipForwardSec`, `skipBigBackSec`, `skipBigForwardSec`, `headsetMap`, `sleepSchedule` | Updates `TactileChimes`, `OrientationGestureDetector`, `AudioDspManager`, `VibeAudioProcessor`, `ShakeDetector`, headset tap mappings, sleep schedule, and `skipSilenceEnabled`. Buffers into `pendingEffects` if `Media3AudioService.instance == null`. |
| `setSleepTimer` | `minutes`, `endOfChapter` | Starts foreground service and calls `startNativeSleepTimer(minutes, endOfChapter)` (or buffers into `pendingSleep`). |
| `extendSleepTimer` | `extraMinutes` | Extends active timer (`extendNativeSleepTimer`) or chains onto `pendingSleep`. |
| `cancelSleepTimer` | — | Clears `pendingSleep` and cancels active timer (`fromUser = true`, suppressing schedule auto-engage for 8h). |
| `setOrientationLock` | `locked` | Persists `lock_portrait` in `vibeaudio_auto_library` prefs and updates `activity.requestedOrientation`. |
| `getSystemInsets` | — | Returns `{ top, bottom }` in `dp` for `systemBars() | displayCutout()`. |
| `setBookRules` | `skipIntroSec`, `skipOutroSec`, `repeatMode`, `repeatCount` | Configures intro/outro skip and file repeat (`off` / `file`, `repeatCountLimit`); resets `fileRepeatDone`; buffers into `pendingRules` if service is cold. |
| `setKeepScreenOn` | `enabled` | Toggles `WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON`. |
| `syncLibrarySnapshot` | `booksJson` | Saves JSON snapshot to `SharedPreferences("vibeaudio_auto_library")` under `"books_json"` for Android Auto browsing. |
| `getState` | — | Calls `syncFromService()` and returns `{ hasMedia, isPlaying, isBuffering, positionMs, durationMs, speed, bookId, chapterIndex }`. |
| `updateWidget` | `title`, `author`, `chapterName`, `coverUrl`, `isPlaying`, `progressRatio`, `remainingText` | Calls `VibeWidgetUpdater.saveAndRefresh(...)`. |

### 5.2 Emitted Events (`Media3Audio`)

- **`playbackState`**: `{ isPlaying, isBuffering, positionMs, durationMs, speed, bookId, chapterIndex }` — emitted on service state transitions, seek/speed changes, and every `750 ms` while `isResumed && p.isPlaying`.
- **`chapterEnded`**: `{}` — emitted on `STATE_ENDED` or unclipped/outro chapter boundary when not absorbed by `end_of_chapter` sleep or `repeatModeStr == "file"`.
- **`remoteCommand`**: `{ command }` — `"prev"`, `"next"`, `"bookmark"`, or `"toggleSpeed"` (triggered from mapped headset/Tasker actions).
- **`historyEvent`**: `{ bookId, chapterIndex, positionMs, reason, timestamp }` — UTC ISO-8601 (`yyyy-MM-dd'T'HH:mm:ss.SSS'Z'`); service retains a 50-entry `ArrayDeque` ring buffer (`historyRing`).
- **`autoRewindApplied`**: `{ rewindMs, pauseGapMs, previousPosMs }`.
- **`headsetMultiPress`**: `{ count, action }`.
- **`sleepStateChanged`**: `{ active, mode, endsAtMs, graceUntilMs }`.
- **`shakeDetected`**: `{}`.
- **`playbackError`**: `{ message }` — query parameters and `token`/`key`/`passkey`/`auth`/`signature` values are redacted before emitting.
- **`gestureTriggered`**: `{ action }` — `"flip_pause"`, `"flip_resume"`, or configured `tiltLeftAction` / `tiltRightAction`.

### 5.3 Service Lifecycle, `ClippingConfiguration`, State Sync & Buffering

- **Android 15 FGS Guard (`NOTIFICATION_ID = 1001`)**: `VibeServiceActions.NOTIFICATION_ID = 1001` matches Media3 `DefaultMediaNotificationProvider.DEFAULT_NOTIFICATION_ID` on channel `"vibeaudio_playback"` (`IMPORTANCE_LOW`, badge disabled). `ensureForegroundPlaceholder()` calls `ServiceCompat.startForeground(..., FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)` immediately inside `onStartCommand()` so Android 15 never throws `ForegroundServiceDidNotStartInTimeException`, while avoiding duplicate notifications.
- **`ClippingConfiguration` vs Unclipped Offset**:
  - When `(clipChapter || startOffsetMs > 0L) && durationMs > 0L`, `loadAndPlay` builds `MediaItem.ClippingConfiguration` from `startOffsetMs` to `startOffsetMs + durationMs`, sets `currentOffsetMs = 0L`, `currentIsClipped = true`, `clipStartOffsetMs = startOffsetMs`, and seeks to `startMs.coerceIn(0L, durationMs)`.
  - If an unclipped multi-chapter stream has `currentOffsetMs > 0L`, `startOutroMonitor()` polls every `1000 ms` and triggers `handleChapterBoundaryReached()` when `currentPosition >= chapterEnd - 250L` (guarded by `lastOutroSkippedPos`).
- **`syncFromService()`**: When the WebView resumes or reloads, `Media3AudioPlugin.syncFromService()` copies `currentBookId`, `currentChapterIndex`, `currentOffsetMs`, `currentTrackDurationMs`, and `currentIsClipped` from `Media3AudioService.instance` whenever `(svc.player?.mediaItemCount ?: 0) > 0 || svc.currentBookId.isNotEmpty()`.
- **`pendingEffects` / `pendingRules` / `pendingSleep`**: If JS calls `applyEffects`, `setBookRules`, or `setSleepTimer`/`extendSleepTimer` before the foreground service finishes starting, lambdas are stored in `pendingEffects`, `pendingRules`, and `pendingSleep` and drained via `flushPendingServiceCommands()` upon `MediaController` connect, `loadAndPlay` execution, or `onPlaybackReady()`. Note that `seekTo` / `play` / `pause` called while `pendingLoadRunnable != null` mutate `pendingStartMs` (`pendingHasStartMsOverride = true`) or `pendingAutoPlay` so rapid UI interactions during service startup are not lost.
- **`STATE_IDLE` Recovery**: `Media3AudioPlugin.play()`, `Media3AudioPlugin.seekTo()`, and `Media3AudioService.applySmartResume()` check `p.playbackState == Player.STATE_IDLE && p.mediaItemCount > 0` and call `p.prepare()` before issuing playback/seek operations.

### 5.4 Smart Resume, Sleep Timer, Detectors & Chimes

- **Smart Auto-Rewind (`computeAutoRewindMs`)**: On `applySmartResume()`, if `lastPausedAtMs > 0L` and `autoRewindEnabled`:
  - Pause `< 15 s`: `0 ms`
  - Pause `15 s .. < 2 min`: `min(capMs, 3,000 ms)`
  - Pause `2 min .. < 30 min`: `min(capMs, 10,000 ms)`
  - Pause `>= 30 min`: `capMs` (`autoRewindMaxSec.coerceIn(2, 60) * 1000L`)
- **Native Sleep Timer & Bedtime Schedule**:
  - Supports `1..180` minutes or `end_of_chapter`. Suppressed if `sleepOffInAuto && autoSessionConnected`.
  - During the final `15,000 ms`, `ensureSleepTicker()` ticks every `250 ms`, plays `TactileChimes.playFadeoutWarning()` once, and ramps `player.volume` linearly down to `0.05f`.
  - At `0 ms`, pauses playback, resets volume to `1f`, arms a `60,000 ms` `sleepGraceUntilMs` window, and keeps polling until grace expires.
  - Cancelling from UI (`fromUser = true`) sets `sleepScheduleDismissedUntilMs = now + 8 hours` so bedtime schedule (`sleepStartHHMM`..`sleepEndHHMM`) will not immediately re-engage on resume.
- **`ShakeDetector.kt`** ([ShakeDetector.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/ShakeDetector.kt)):
  - Uses `Sensor.TYPE_ACCELEROMETER` at `SENSOR_DELAY_UI`; fires when normalized `gForce > thresholdGForce.coerceIn(1.5, 4.0)` with an `1,800 ms` debounce.
  - Armed by `syncShakeDetectorState()` only when `shakeToResetSleep` is true AND (`shakeWindow == "always"` while sleep is active, OR in the 15s fadeout, OR in the 60s post-sleep grace window). Resets sleep timer to 15 min, resumes playback, and plays `TactileChimes.playSleepReset()`.
- **`OrientationGestureDetector.kt`** ([OrientationGestureDetector.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/OrientationGestureDetector.kt)):
  - Uses `Sensor.TYPE_ACCELEROMETER` at `SENSOR_DELAY_NORMAL` with an exponential low-pass filter (`alpha = 0.85f`) and `1,400 ms` cooldown; unregisters automatically on `handleOnPause()`.
  - Flip: `gravZ < -8.0f` emits `"flip_pause"` (`player.pause()`); `gravZ > 8.0f` emits `"flip_resume"` (`applySmartResume()`).
  - Tilt: `gravX > 7.5f` triggers `tiltLeftAction`; `gravX < -7.5f` triggers `tiltRightAction`. Latches until phone returns near neutral (`|gravX| < 3.5f`).
- **`TactileChimes.kt`** ([TactileChimes.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/TactileChimes.kt)):
  - Synthesizes 24 kHz mono PCM16 exponential-decay sine tones on a single daemon executor (`vibeaudio-chime`) using `AudioTrack` (`MODE_STATIC`, `USAGE_ASSISTANCE_SONIFICATION`): fadeout warning (`523.25 Hz` / 180 ms), sleep reset (`440 Hz` + `659.25 Hz`), headset multi-press ticks (`1..4` tones starting at `587.33 Hz`, +80 Hz step).

### 5.5 Headset Multi-Press (`onMediaButtonEvent`) & Bluetooth Routing

In `AutoLibraryCallback.onMediaButtonEvent`:
- Ignores `FLAG_CANCELED`, `ACTION_UP`, and `repeatCount > 0`.
- `KEYCODE_HEADSETHOOK` / `KEYCODE_MEDIA_PLAY_PAUSE`: Acquires a non-refcounted `PARTIAL_WAKE_LOCK` (`vibeaudio:headset`, `600 ms` timeout) and counts presses over a `420 ms` debounce window:
  - `1` press -> `play_pause`
  - `2` presses -> `headsetDoubleAction` (default `"seek_back"`) + `TactileChimes.playHeadsetTick(2)`
  - `3` presses -> `headsetTripleAction` (default `"seek_fwd"`) + `TactileChimes.playHeadsetTick(3)`
  - `4+` presses -> `headsetQuadAction` (default `"bookmark"`) + `TactileChimes.playHeadsetTick(4)`
- `KEYCODE_MEDIA_PLAY`: Calls `applySmartResume()` if not already playing.
- `KEYCODE_MEDIA_NEXT` / `KEYCODE_MEDIA_PREVIOUS`: Maps to `seek_fwd` / `seek_back`, inverting them if `btSwapButtons && audioProcessor.isBluetoothActive && !autoSessionConnected`.
- **Noisy / Disconnect & Wake Mode**: `ExoPlayer` sets `setHandleAudioBecomingNoisy(true)`, `setWakeMode(C.WAKE_MODE_NETWORK)`, and registers a `BroadcastReceiver` for `AudioManager.ACTION_AUDIO_BECOMING_NOISY` (pausing and stamping `lastPausedAtMs`). `AudioDeviceCallback` updates `audioProcessor.isBluetoothActive` for A2DP/SCO/BLE headsets and calls `dsp.reattachIfNeeded(audioSessionId)`.

### 5.6 Android Auto `MediaLibraryService` Browse Tree

- **Caller Allowlist (`isAllowedBrowserCaller`)**: Allows `Process.myUid()`, `MediaSession` notification/auto/automotive controllers, `TRUSTED_SYSTEM_CONTROLLERS` (`com.android.systemui`, `com.android.bluetooth`, `com.google.android.bluetooth`, `com.google.android.projection.gearhead`, `com.android.car.media`), and packages listed in [allowed_media_browser_callers.xml](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/res/xml/allowed_media_browser_callers.xml) (`com.google.android.projection.gearhead`, `com.android.car.media`).
- **Browse Tree (`onGetLibraryRoot` / `onGetChildren`)**:
  - `__ROOT__` (`ROOT_ID`) -> 3 browsable categories:
    - `__STARTED__` (`STARTED_ID`, `"Started Books"`, `status == "started"`)
    - `__NEW__` (`NEW_ID`, `"New Books"`, `status == "new"`)
    - `__FINISHED__` (`FINISHED_ID`, `"Finished Books"`, `status == "finished"`)
  - Reads cached `books_json` from `vibeaudio_auto_library` SharedPreferences, paginated (`pageSize` clamped `1..50`).
- **Search, Play & Resumption**: Implements `onSearch`, `onGetSearchResult`, `onAddMediaItems`, `onSetMediaItems`, `onPlaybackResumption` (restoring `last_media_json` including `ClippingConfiguration`), and custom notification/Auto commands `com.vibeaudio.app.CMD_REWIND` and `com.vibeaudio.app.CMD_FORWARD`.

### 5.7 All 14 Tasker / MacroDroid Intent Actions & Token Gate

Declared in [AndroidManifest.xml](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/AndroidManifest.xml) and [VibeServiceActions.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/VibeServiceActions.kt):

| Intent Action Constant | Intent Action String | Service Behavior |
| --- | --- | --- |
| `ACTION_PLAY_PAUSE` | `com.vibeaudio.app.ACTION_PLAY_PAUSE` | Toggles play (`applySmartResume`) / pause |
| `ACTION_PLAY` | `com.vibeaudio.app.ACTION_PLAY` | Calls `applySmartResume()` |
| `ACTION_PAUSE` | `com.vibeaudio.app.ACTION_PAUSE` | Stamps `lastPausedAtMs`, pauses, records `"pause"` |
| `ACTION_REW_SMALL` | `com.vibeaudio.app.ACTION_REW_SMALL` | Seeks back `skipBackSec` (default 15s) |
| `ACTION_REW_BIG` | `com.vibeaudio.app.ACTION_REW_BIG` | Seeks back `skipBigBackSec` (default 60s) |
| `ACTION_FWD_SMALL` | `com.vibeaudio.app.ACTION_FWD_SMALL` | Seeks forward `skipForwardSec` (default 30s) |
| `ACTION_FWD_BIG` | `com.vibeaudio.app.ACTION_FWD_BIG` | Seeks forward `skipBigForwardSec` (default 120s) |
| `ACTION_PREV_CHAPTER` | `com.vibeaudio.app.ACTION_PREV_CHAPTER` | Emits `remoteCommand("prev")` |
| `ACTION_NEXT_CHAPTER` | `com.vibeaudio.app.ACTION_NEXT_CHAPTER` | Emits `remoteCommand("next")` |
| `ACTION_ADD_BOOKMARK` | `com.vibeaudio.app.ACTION_ADD_BOOKMARK` | Emits `remoteCommand("bookmark")` |
| `ACTION_SLEEP_ON` | `com.vibeaudio.app.ACTION_SLEEP_ON` | Starts 30-min native sleep timer |
| `ACTION_SLEEP_OFF` | `com.vibeaudio.app.ACTION_SLEEP_OFF` | Cancels native sleep timer (`fromUser = true`) |
| `ACTION_TOGGLE_SPEED` | `com.vibeaudio.app.ACTION_TOGGLE_SPEED` | Emits `remoteCommand("toggleSpeed")` |
| `ACTION_EXIT` | `com.vibeaudio.app.ACTION_EXIT` | Cancels sleep, pauses, stops FGS & `stopSelf()` |

**Authorization (`isAuthorizedServiceAction`)**: Reads `token` string extra and performs constant-time `MessageDigest.isEqual` checks against `internal_widget_secret` first, then `tasker_token` in `vibeaudio_auto_library` SharedPreferences. If `tasker_token` is unset/empty, `ACTION_EXIT` **fails closed** (returns `START_NOT_STICKY`).

---

## 6. `SafLibraryPlugin.kt` & `SafeUriResolver.kt`

Source: [SafLibraryPlugin.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/SafLibraryPlugin.kt), [SafeUriResolver.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/SafeUriResolver.kt).

### 6.1 `SafeUriResolver` Security Boundaries

- **`sanitizeSegment(raw, fallback)`**: Replaces `[^a-zA-Z0-9._-]` with `_`, rejects empty / `.` / `..`, and truncates to `.take(96)`.
- **`allowedMediaRoots(context)`**: Strictly restricts `file://` media access via canonical path prefix (`rootCanon + File.separator`) to:
  1. `filesDir/offline`
  2. `filesDir/imported_books`
  3. `cacheDir/clips`
  4. `cacheDir/opus_work`
- **`resolveAllowedCoverFile(context, uriStr)`**: Confines `file://` covers strictly inside `cacheDir/covers/`.
- **`:`-Root Tree-ID Handling (`isUnderPersistedSafTree` / `isTreeInsideOrEqual` / `resolveFolderDocument`)**:
  - SAF volume root document IDs end with a colon (e.g., `primary:`), whereas subfolder IDs use `/` separators (`primary:Audiobooks/Author`).
  - Prefix checks compute `val prefix = if (treeId.endsWith(":")) treeId else "$treeId/"` and match `docId == treeId || docId.startsWith(prefix)` so both root-level volumes and nested subdirectories resolve cleanly without false negatives or sibling-prefix collisions (e.g. `primary:Books` vs `primary:Books2`).
  - `resolveFolderDocument()` matches persisted `contentResolver.persistedUriPermissions` first so nested subfolder URIs resolve against their parent persisted grant.

### 6.2 `@PluginMethod` Reference (`SafLibrary`)

| Method | Parameters | Behavior & Constraints |
| --- | --- | --- |
| `pickFolder` | — | Launches `ACTION_OPEN_DOCUMENT_TREE` with read/write/persistable/prefix flags; calls `takePersistableUriPermission`; returns `{ uri, label }`. |
| `scanFolder` | `uri` | Runs on `Dispatchers.IO`. Traverses up to depth 3; merges `CD1`/`Disc 1`/`Part 1` (`^(cd\|disc\|disk\|part)\s*0*\d+$`) subdirectories into one book; natural-sorts tracks (`10`-digit zero-padded numbers); extracts author/duration/embedded artwork (`cacheDir/covers/<bookId>.jpg`) from track 0 via `MediaMetadataRetriever`; discovers companion `.srt`, `.pdf`, `.epub`, `.txt`, `.cue`, `.json`, `.xml` docs and reads `info.txt` (`<= 64 KB`). |
| `fingerprintFile` | `uri`, `sizeBytes`, `durationMs` | Computes SHA-256 over the first `65,536` bytes + `"$sizeBytes:$durationMs"` (UTF-8) for rename-proof book matching (fallback `size_${sizeBytes}_${durationMs}`). |
| `createNoMedia` | `rootUri` | Creates `.nomedia` inside resolved SAF folder if absent. |
| `writeTextSidecar` | `folderUri`, `filename`, `content` | Validates filename against `^[a-zA-Z0-9._-]+\.(xml\|srt\|vtt\|txt\|json)$` (no `..`); writes via `.va_tmp` temp file and `.va_old` backup swap (falling back to `"rwt"` overwrite if provider forbids rename). |
| `readTextSidecar` | `folderUri`, `filename` | Reads UTF-8 text sidecars up to `MAX_SIDECAR_BYTES` (`10 MB`). |
| `deleteFinishedFiles` | `uris[]` | Deletes only `content://` URIs verified via `isUnderPersistedSafTree(..., requireWrite = true)` whose filename matches `audioExtRegex`. |
| `importSingleFileCopy` | `uri`, `bookId` | Streams a `content://` file into `filesDir/imported_books/<bookId>/` via `.tmp` atomic rename; enforces `MAX_IMPORT_BYTES` (`2 GB`) and `StatFs` `+ 32 MB` headroom. |
| `listAppEbooks` | — | Scans `getExternalFilesDir("Ebooks")`, `filesDir/ebooks`, and `Documents/VibeAudio/Ebooks` (canonical-path confined, `<= 15 MB`, deduplicated by filename) for `.ebook.json` / `.json`; peeks first 16 KB for `bookId`, `lang`, `title`, `author`. |
| `readAppEbook` | `fileName` | Rejects `/`, `\`, `..`, and non-`.json`/`.ebook.json` extensions; reads up to `MAX_EBOOK_BYTES` (`15 MB`) from `appEbookDirs()`. |

---

## 7. `VibeDownloaderPlugin.kt`

Source: [VibeDownloaderPlugin.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/VibeDownloaderPlugin.kt).

- **SSRF & Network Hardening**:
  - HTTPS-only (`validateHttpsUrl`), blocks `localhost` and `*.local`.
  - Custom `OkHttpClient.dns` (`safeDns`) inspects every resolved `InetAddress` at connect time (preventing DNS-rebinding TOCTOU) and rejects loopback, any-local, link-local, site-local, multicast, IPv4 `0.0.0.0/8`, `10.0.0.0/8`, CGNAT `100.64.0.0/10`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, IPv6 ULA `fc00::/7`, 6to4 `2002::/16`, Teredo `2001::/32`, NAT64 `64:ff9b::/96`, and IPv4-mapped/compatible IPv6 addresses.
  - Disables automatic OkHttp redirects (`followRedirects(false)`) and manually follows up to `maxRedirects = 5` HTTPS-validated hops.
- **Resumable `.part` / `.etag` Pipeline**:
  - Tracks concurrent downloads via `activeKeys` (`"<safeBookDir>:<chapterIndex>"`), `activeCalls`, and `cancelledKeys`.
  - Sends `Range: bytes=$existingBytes-` and `If-Range` from `<file>.etag`; validates `HTTP 206` `Content-Range: bytes $existingBytes-...` and automatically resets `.part`/`.etag` once on `HTTP 416` or mismatched range.
  - Rejects `text/html` / `application/xhtml` error pages, enforces `maxDownloadBytes = 2 GB` and `StatFs` `+ 32 MB` margin, verifies `written == totalBytes` when `contentLength > 0`, and promotes `.part` under `cacheMutex`.
- **Stem-Preserving `.take(96)` (`sanitizeSegment`)**:
  - Preserves trailing `(_\d+\.[a-zA-Z0-9]{1,8})$` suffixes when truncating filenames to 96 characters so `CHAPTER_SUFFIX_REGEX` (`_(\d+)\.[^.]+$`) remains intact for deletion and cache eviction.
- **`enforceCacheCap` & `@PluginMethod`s**:
  - Methods: `enqueueChapter`, `cancelChapterDownload`, `deleteChapterFile`, `deleteBookFiles`, `getStorageStats`, `enforceCacheCap`.
  - Event: `downloadProgress` (`{ bookId, chapterIndex, progressPercent, status, localUri?, sizeBytes?, error? }`).
  - `enforceCacheCap({ maxBytes, protectBookId, protectChapterIndex })` sorts `filesDir/offline` oldest-first (`lastModified()`), skips `activeKeys` and protected book/chapter files, deletes until `total <= maxBytes`, and returns `{ evictedCount, freedBytes, usedBytes, evictedItems: [{ bookIdDir, chapterIndex }] }` so WebView Dexie state stays synchronized.

---

## 8. `VibeToolsPlugin.kt` & Background Power-Tool Workers

Source: [VibeToolsPlugin.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/tools/VibeToolsPlugin.kt).

### 8.1 `@PluginMethod` & Event Summary (`VibeTools`)

| Method | Parameters | Notes |
| --- | --- | --- |
| `exportAudioClip` | `fileUri`, `startMs`, `endMs`, `format`, `share` | Clamps clip duration `1,000..60,000 ms`; uses `FFmpegKit.executeWithArguments` (`-protocol_whitelist file -vn -map_metadata -1`) to encode `libopus` (`64k`) or `aac` (`96k`, `+faststart`) into `cacheDir/clips/`; optionally shares via `FileProvider` (`${applicationId}.fileprovider`). |
| `convertMp3ToOpus` | `folderUri`, `bitrateKbps`, `keepOriginals`, `minBatteryPct`, `preserveCovers` | Single-flight (`opusRunning` `AtomicBoolean`); delegates to `OpusBatchWorker`; emits `opusProgress`. |
| `cancelOpusBatch` | — | Cancels active `FFmpegKit` session and worker loop. |
| `runUsbBackup` | `rootUri`, `targetUri`, `backupJson` | Single-flight (`usbRunning` `AtomicBoolean`); delegates to `UsbBackupWorker`; emits `usbBackupProgress`. |
| `cancelUsbBackup` | — | Sets cancellation flag on `UsbBackupWorker`. |
| `editAudioTags` | `uri`, `title`, `author`, `narrator`, `series`, `year`, `comment` | Delegates to `AudioTagEditor.writeTags(...)`. |
| `startCastServer` | `fileUri`, `mimeType` | Starts `LocalCastHttpServer` on ephemeral port (`0`), returns `{ ok, url }`. |
| `stopCastServer` | — | Stops active `LocalCastHttpServer`. |
| `scheduleOvernightSrt` | `bookId`, `chapterIndex`, `fileUri`, `modelId`, `lang`, `maxSec`, `startOffsetMs` | Enqueues unique `OvernightSrtWorker` (`srt_${bookId}_${chapterIndex}`, `ExistingWorkPolicy.REPLACE`) with `requiresCharging = true` & `requiresBatteryNotLow = true`. |

### 8.2 `OpusBatchWorker.kt`

- Recursively scans up to depth 6 for `.mp3` files lacking a valid `> 1 KB` `.opus` / `.opus.ogg` sibling ([OpusBatchWorker.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/tools/OpusBatchWorker.kt)).
- Checks `ACTION_BATTERY_CHANGED`: pauses if unplugged and below `minBatteryPct.coerceIn(15, 60)`.
- Verifies `StatFs` free space (`estLen * 2 + 16 MB`) in `cacheDir/opus_work`, runs `FFmpegKit.executeWithArgumentsAsync` (`-map 0:a -vn -c:a libopus -b:a <16..96>k -application voip -vbr on -map_metadata 0`).
- **Fail-Closed Verification**: Requires `outDur > 0`, `|outDur - inDur| / inDur <= 0.03`, and `writtenBytes == outBytes` when writing the SAF document. When `keepOriginals == false`, re-probes `finalDur` directly from the written SAF `doc.uri` before deleting the source `.mp3`.

### 8.3 `UsbBackupWorker.kt`

- Guards against recursive self-copy via `SafeUriResolver.isTreeInsideOrEqual(srcUri, dstUri)` ([UsbBackupWorker.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/tools/UsbBackupWorker.kt)).
- Mirrors into `<target>/VibeAudioBackup` (max depth 12) using `O(N)` `dst.listFiles().associateBy { it.name }` indexing.
- **FAT32/exFAT `±2s` Tolerance**: Skips files when `existing.length() == srcLen && (existingMod <= 0 || srcMod <= 0 || existingMod + 2000 >= srcMod)`.
- Writes to `<name>.va_part` (`application/octet-stream`), checks exact byte count, and swaps via `<name>.va_old` rename (or `<name>.va_bak` rollback copy if rename fails). Writes `vibeaudio-backup.json` using the same `.va_part`/`.va_old` safety protocol.

### 8.4 `AudioTagEditor.kt`

- Supports `.m4b`, `.m4a`, `.opus`, `.ogg` via `FFmpegKit.executeWithArguments` (`-map 0 -map_chapters 0 -map_metadata 0 -c copy`, plus `+faststart` for M4B/M4A and `-metadata:s:a:0` for Ogg/Opus) so chapter atoms are preserved ([AudioTagEditor.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/tools/AudioTagEditor.kt)).
- Supports `.mp3` and `.flac` via `jaudiotagger-android:2.3.14` (`FieldKey.TITLE`, `ARTIST`, `ALBUM_ARTIST`, `GROUPING`, `YEAR`, `COMMENT`).
- Enforces `>= 50%` output size sanity check; writes via sibling `.tmp` atomic rename for `file://` URIs, or backs up `orig_<uuid>.<ext>` in `cacheDir/tag_edit/` and automatically restores it if `"rwt"` SAF overwrite fails.

### 8.5 `LocalCastHttpServer.kt`

- Extends `NanoHTTPD(0)` on an ephemeral port ([LocalCastHttpServer.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/tools/LocalCastHttpServer.kt)).
- **Access Control**:
  - Generates a 16-byte `SecureRandom` hex `sessionToken` (`http://<lanIp>:<port>/stream?token=...`) verified via `MessageDigest.isEqual`.
  - Rejects non-private clients (requires loopback, site-local RFC1918, link-local, or IPv6 ULA `fc00::/7`).
  - Caps concurrent connections with `Semaphore(6)` (`429 Busy`).
  - Confines sources via `SafeUriResolver` (blocks `FileProvider` URIs).
- **RFC 9110 Single-Range Streaming**: Supports open-ended (`N-`), bounded (`N-M`), and suffix (`-N`) ranges using `RandomAccessFile.seek()` / `FileInputStream.channel.position()`; rejects multi-range (comma) or invalid ranges with `416 Range Not Satisfiable`. Adds `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`.
- **Idle Shutdown**: `va-cast-idle` daemon scheduler checks every 5 minutes and calls `stop()` after 30 minutes of inactivity.

---

## 9. `VibeAudioWidgets.kt` — Home Screen Widgets

Source: [VibeAudioWidgets.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/widget/VibeAudioWidgets.kt).

| Provider Class | Layout / Min Size | Controls & Visuals |
| --- | --- | --- |
| `VibeAudioWidgetCompact` | `widget_compact` (`180dp × 60dp`) | Title, remaining time / chapter, cover thumbnail, Play/Pause |
| `VibeAudioWidgetWide` | `widget_wide` (`280dp × 84dp`) | Title, author · chapter, remaining time, cover, progress bar, Rew / Play-Pause / Fwd |
| `VibeAudioWidgetMicro` | `widget_micro` (`56dp × 56dp`) | `192×192` circular progress arc (`#E89B54`), Play/Pause button |

- **Non-Exported Action Gate**: Widget buttons send `PendingIntent.getBroadcast` to `VibeWidgetActionReceiver` (`exported="false"` in `AndroidManifest.xml`). On click, `VibeWidgetActionReceiver` reads or generates a 16-byte `SecureRandom` `internal_widget_secret` in `vibeaudio_auto_library` SharedPreferences and forwards `ACTION_PLAY_PAUSE`, `ACTION_REW_SMALL`, or `ACTION_FWD_SMALL` with `extra["token"] = internalSecret` to `Media3AudioService`.
- **Async Cover Cache & Off-Main Updates**: All `AppWidgetProvider.onUpdate()` calls use `goAsync()` on `VibeWidgetUpdater.worker`. Covers decode at `TARGET_THUMB_PX = 144` into `LruCache<String, Bitmap>(4)` (and progress arcs into `LruCache<Int, Bitmap>(16)`). Remote `https://` covers are fetched asynchronously on `vibeaudio-widget-cover` (`HttpURLConnection`, `instanceFollowRedirects = false`, `MAX_COVER_BYTES = 2 MB`, `image/*` MIME check) and atomically cached under `cacheDir/widget_covers/<sha256_12B>.img`.

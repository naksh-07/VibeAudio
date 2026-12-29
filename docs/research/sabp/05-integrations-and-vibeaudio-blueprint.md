# 05 — Ecosystem Integrations & VibeAudio Engineering Blueprint

> Technical specification of SABP's Google Cast (`NanoHTTPD`), Android Auto (`MyMediaBrowserService`), Web Search, and Headset/Wear OS integrations, followed by a concrete Gap Matrix and Phased Engineering Blueprint for **VibeAudio**.

---

## 1. Google Cast via Embedded `NanoHTTPD` (`z0.smali` + `v7.smali`)

Because Chromecast receivers cannot execute SABP's native `BASS_FX` tempo, pitch, 5-band EQ, or `RNNoise` neural denoiser natively on raw MP3/M4B files, SABP streams **live DSP-processed PCM wrapped as HTTP WAV**.

### 1.1 Cast Configuration (`CastOptionsProvider.smali`)

- Implements `com.google.android.gms.cast.framework.OptionsProvider` (declared in `AndroidManifest.xml`).
- Registers Receiver Application ID **`"F435344E"`** and `CastMediaOptions` with `STOP_CASTING` notification action.
- `PlayerActivity` checks `ACCESS_LOCAL_NETWORK` permission before triggering `MyMediaRouteButton.c()`.

### 1.2 Live DSP-to-HTTP Streaming Architecture (`z0.smali` + `v7.smali`)

```mermaid
sequenceDiagram
    participant Engine as "x7.smali (BASS_FX + RNNoise)"
    participant Tap as "v7.smali (BASS_ChannelSetDSP)"
    participant Server as "z0.smali (NanoHTTPD :0)"
    participant Cast as "Chromecast Receiver"

    Engine->>Server: "A(sampleRate, channels) [e.g. 44100, 2]"
    Engine->>Tap: "BASS_ChannelSetDSP(handle, v7, ...)"
    loop Every Audio Buffer
        Engine->>Tap: "DSPPROC(handle, channel, ByteBuffer, length)"
        Tap->>Server: "q(byte[]) -> ByteArrayOutputStream s"
    end
    Cast->>Server: "GET /cover -> path n"
    Server-->>Cast: "200 OK (image/jpeg, byte[] p)"
    Cast->>Server: "GET /audio -> path o (Range: bytes=0-)"
    Server->>Server: "t(): Build 44-byte RIFF/WAVE Header (fake 2,000,000,000 size)"
    Server-->>Cast: "206 Partial Content | audio/wav | Content-Range: bytes ... /2000000000"
    loop Chunked Audio Feed
        Cast->>Server: "Range requests / stream read"
        Server->>Server: "r(): Split ByteArrayOutputStream s in half, upsample 11025/22050->44100 & mono->stereo if needed"
        Server-->>Cast: "Live RNNoise + Tempo + EQ PCM chunks"
    end
```

### 1.3 `z0.smali` (`1,079` lines) Implementation Details

- **Ephemeral Port:** Constructor invokes `NanoHTTPD(0)` (`super(0)`) so the OS assigns an available LAN port without conflicts.
- **RIFF/WAVE Header (`t()`):** Builds a 44-byte WAV header reporting a virtual size of **`2000000000`** bytes (`Content-Range: bytes <start>-<end>/2000000000`, `Status.i` = HTTP 206 Partial Content) so Cast treats the live DSP stream as a seekable/continuous `audio/wav` asset.
- **Sample-Rate & Channel Normalization:** Automatically normalizes `11025` Hz (`0x2b11`) and `22050` Hz (`0x5622`) to **`44100` Hz** (`0xac44`) and mono (`1`) to stereo (`2`) using byte-duplication helpers `v()` (2×), `w()` (4×), and `x()` (8×).

---

## 2. Android Auto (`MyMediaBrowserService.smali`, 541 lines)

- **Manifest & Allowlist:** Exported `<service>` handling `android.media.browse.MediaBrowserService`, linked via `com.google.android.gms.car.application` -> `@xml/automotive_app_desc` and `res/xml/allowed_media_browser_callers.xml` (explicitly permitting `com.google.android.projection.gearhead`).
- **Service Binding:** Binds to `PlayerService` via `ServiceConnection` (`x3.smali`) to share active playback state and `MediaSessionCompat$Token`.
- **Browse Tree Hierarchy:**
  - Root ID: **`__ROOT__`** (`onGetRoot` returns `BrowserRoot("__ROOT__", ...)`).
  - Top-level browsable categories (`onLoadChildren`):
    1. **`__NEW__`** (`@string/new_books`, icon `ic_state_new`)
    2. **`__STARTED__`** (`@string/started_books`, icon `ic_state_started`)
    3. **`__FINISHED__`** (`@string/finished_books`, icon `ic_state_finished`)
- **Voice Search & Actions:** Supports `android.media.action.MEDIA_PLAY_FROM_SEARCH` (`PlayerActivity`), dispatching `AutoActionPlayFromSearch` (`searchQuery`), `AutoActionPlayFromMediaId` (`mediaId`), and `AutoActionChangePlaybackSpeed` via `t3.smali` / `PlayerService`.
- **Customization & Safety:** `dialog_notification_and_android_auto.xml` lets users pick between Author+Title vs. Title+Filename and Book vs. File progress; `turnOffSleepTimerInAndroidAuto` automatically disables the sleep timer in the car.

---

## 3. Web Search Integrations & Headset/Wear OS Controls

### 3.1 Web Cover Search (`SearchCoverActivity.smali`, 1,037 lines)

- Uses custom `SearchCoverWebView` (`T`) to load high-resolution image search queries:
  - **Google Images:** `https://www.google.com/search?q=<encoded>&tbm=isch&tbs=isz:l`
  - **Bing Images:** `https://www.bing.com/images/search?q=<encoded>&qft=+filterui:imagesize-large`
- Polls enlarged image preview (`SearchCoverWebView.c(SearchEngine)`), reveals `fabLoad` (`ic_done`), and saves the chosen bitmap as `CoverFromInternet*.jpg` in `cachePath`.

### 3.2 Goodreads Description Search (`SearchDescriptionActivity.smali`, 713 lines)

- Loads `https://www.goodreads.com/search?q=<encoded>` inside `WebView`.
- Evaluates `"window.getSelection().toString()"` when user highlights text, normalizes smart quotes/dashes (`\u201c`, `\u201d`, `\u2019`, `\u2014`, `\u2013`), and writes directly to `info.txt` in the book's `folderUri`.

### 3.3 Wired / Bluetooth Headset & Wear OS Controls

- **Bluetooth (`dialog_bluetooth_headset_control.xml`):** Independently remap Previous and Next BT media buttons to any `t3.smali` action (seek intervals, bookmarks, speed toggle, etc.) plus a `cbSwapButtons` option.
- **Wired Headset (`dialog_wired_headset_control.xml`):** Independently remap **Double**, **Triple**, and **Quadruple** headset button clicks, accompanied by distinct audible chimes (`res/raw/headset_double_press.ogg`, `headset_triple_press.ogg`, `headset_quadruple_press.ogg`) so users know which tier fired without looking at the screen.
- **Compatibility Fixes (`PlayerSettingsTroubleshootingActivity`):** `fixHeadsetControl` and `fixWearOSControl` toggles work around OEM media-button routing and smartwatch transport bugs.

---

## 4. VibeAudio Gap Matrix & Porting Blueprint

Inspected directly against VibeAudio's current native Android codebase:
- [Media3AudioService.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/Media3AudioService.kt) (`ExoPlayer` + `MediaSessionService`, `AUDIO_BECOMING_NOISY`, fixed `15s`/`30s` seek increments, `ServiceEventListener`)
- [Media3AudioPlugin.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/Media3AudioPlugin.kt) (Capacitor bridge: `loadAndPlay`, `play`, `pause`, `seekTo`, `setSpeed`, `setVolume`, `applyEffects`, `setSleepShakeActive`, `getState`, `updateWidget`)
- [AudioDspManager.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/AudioDspManager.kt) (5-band `Equalizer` `60/250/1000/4000/16000` Hz + `LoudnessEnhancer` `0..+15 dB`)
- [ShakeDetector.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/ShakeDetector.kt) (`TYPE_ACCELEROMETER`, fixed `gForce > 2.25`, `1800ms` debounce)

### 4.1 Feature Gap Matrix

| Capability | SABP v11.7.8 | VibeAudio Current Native State | Gap / Priority |
| --- | --- | --- | --- |
| **Core Playback Engine** | Native BASS + fallback `MediaPlayer` | Media3 `ExoPlayer` + `MediaSessionService` (`Media3AudioService.kt`) | Modern Media3 foundation; keep! |
| **5-Band EQ & Volume Boost** | Per-book + Presets + Balance + Mono + Pitch | `AudioDspManager.kt` (EQ + `LoudnessEnhancer`; no Presets, Balance, Mono, or Pitch) | **Medium** |
| **Skip Silence** | Per-book level | `exoPlayer.skipSilenceEnabled` boolean (`Media3AudioPlugin.kt`) | **Low** (add threshold/mode options) |
| **Dynamic Auto-Rewind** | Pause-duration scaled (up to 30 s) | Missing in `Media3AudioService.kt` | **P0 Quick Win** |
| **Playback History Rescue Log** | Full event timeline (`history.dat`) | Missing | **P0 Quick Win** |
| **Sleep Shake & Fadeout Cues** | Sensitivity slider, window, `fadeout_start`/`stop.ogg` | `ShakeDetector.kt` fixed `2.25g`, no audio cues | **P0 Quick Win** |
| **Flip Face-Down / Tilt Gestures** | `i6.smali` (`z < -8` / `z > 8` + L/R tilt) | Missing | **P0 Quick Win** |
| **Prevent BT Word Clipping** | `background_noise.wav` keepalive | Missing | **P0 Quick Win** |
| **Real-Time RNNoise Denoise** | `librnnoise.so` in pull stream | Missing | **P2 Differentiator** |
| **Android Auto** | `MyMediaBrowserService` (`__ROOT__` / `NEW` / `STARTED` / `FINISHED` + search) | Missing (`MediaSessionService` only, no `MediaLibraryService`) | **P2 Differentiator** |
| **Exported Automation Intents** | 13 Tasker service actions + multi-press headset | Missing (`dispatchRemoteCommand` internal only) | **P1/P2** |
| **Google Cast w/ DSP** | Embedded `NanoHTTPD` `audio/wav` server | Missing | **P2 Differentiator** |
| **Characters, Repeat, Skip Intro/Outro, SRT, Sidecars** | Full XML sidecars + parsers | Web-layer MP4 chapters only | **P1 Power Features** |

### 4.2 Phased Engineering Blueprint for VibeAudio

#### Phase 1 — High-ROI Ergonomic Quick Wins (Native Kotlin, 1–2 Days Each)
1. **Dynamic Auto-Rewind (`Media3AudioService.kt`):**
   - Record `lastPausedAtMs = System.currentTimeMillis()` whenever `playWhenReady` transitions to `false` or `AUDIO_BECOMING_NOISY` pauses playback.
   - On resume (`play()`), compute `pauseDurationMs` and seek back proportionally (e.g., `2s` for brief pauses scaling up to `30s` after extended pauses, configurable via `Media3AudioPlugin`).
2. **Sleep Fadeout Chimes & Tunable `ShakeDetector.kt`:**
   - Bundle subtle `.ogg` cues in `apps/android/app/src/main/res/raw/` (`fadeout_start.ogg`, `fadeout_stop.ogg`) played via `SoundPool` in `Media3AudioService`.
   - Expose `thresholdGForce: Double` (replacing hardcoded `2.25`) and `windowMode` (`"fadeout"` vs `"always"`) in `ShakeDetector.kt` and `Media3AudioPlugin.setSleepShakeActive`.
3. **Flip-to-Pause Gesture (`OrientationGestureDetector.kt`):**
   - Sibling to `ShakeDetector.kt` using `Sensor.TYPE_ACCELEROMETER` with low-pass gravity filtering (matching SABP's `0.85/0.15` alpha and `±8.0 m/s²` Z-axis check) to auto-pause face-down and optionally resume face-up.
4. **Prevent BT Word Clipping (`Media3AudioService.kt`):**
   - Add an optional `AudioTrack` / `SoundPool` near-inaudible noise floor toggle active when `AudioDeviceInfo.TYPE_BLUETOOTH_A2DP` is routed.
5. **Configurable Seek Increments & Playback History Ring Buffer:**
   - Parameterize `setSeekBackIncrementMs` / `setSeekForwardIncrementMs` in `Media3AudioPlugin.kt` and maintain a 50-entry event ring buffer (`Play`, `Pause`, `Seek`, `ChapterChange`) emitted to the Capacitor UI for instant undo.

#### Phase 2 — Media3 DSP Upgrade & Audiobook Power Features
1. **Custom Media3 `BaseAudioProcessor` (`VibeAudioProcessor.kt`):**
   - Insert into `ExoPlayer` via `DefaultRenderersFactory.buildAudioSink()` to implement **Mono downmix** (averaging L/R PCM samples), **L/R Balance** (channel gain scaling), and **Per-Channel Gain** cleanly without OEM `audiofx` failures.
   - Pair with `PlaybackParameters(speed, pitch)` in `Media3AudioPlugin.setSpeed` to expose independent **Pitch** control.
   - Align `AudioDspManager.kt` bands with SABP's speech-proven `60 / 230 / 910 / 4000 / 14000 Hz` or keep configurable presets (`Voice Boost`, `Reduce Rumble`, `De-Ess`, `Flat`).
2. **External Chapter & Subtitle Parsers (TypeScript + Kotlin):**
   - Port `.cue`, OverDrive `TXXX:OverDrive MediaMarkers` XML, Libby `openbook.json`/`libby.txt`, and `.srt` parsing into VibeAudio's metadata pipeline.
3. **Portable Sidecars & Story Tools:**
   - Support exporting/importing `bookmarks.sabp.xml` and `characters.sabp.xml` (compatible with SABP's `<root><bookmark>` and `<root><character>` schemas) plus per-book **Skip Intro/Outro** and **File/Book Repeat**.

#### Phase 3 — Flagship Ecosystem & Neural DSP Parity
1. **Real-Time `RNNoise` `BaseAudioProcessor`:**
   - Bundle `librnnoise.so` (~130 KB `arm64-v8a`) + a thin JNI `Rnnoise.process` bridge inside a Media3 `BaseAudioProcessor` resampling/framing to 48 kHz 10 ms (480-sample) frames for studio-clean LibriVox/noisy speech playback.
2. **Android Auto (`Media3 MediaLibraryService`):**
   - Upgrade `Media3AudioService` from `MediaSessionService` to `MediaLibraryService`, exposing `__ROOT__` -> `Started` / `New` / `Finished` trees, `onSearch` voice queries, and Media3 custom `SessionCommand` buttons (`Rewind`, `Forward`, `Speed`, `Bookmark`).
3. **Tasker Intents & Multi-Press Headset Remapping:**
   - Handle custom `com.vibeaudio.app.ACTION_*` service intents and override `MediaSession.Callback.onMediaButtonEvent` to count multi-clicks with confirmation tones.
4. **Optional LAN WAV/HTTP Cast Server:**
   - Embed a lightweight Ktor CIO or NanoHTTPD stream server tapping `VibeAudioProcessor` PCM output for full DSP-processed Google Cast playback.

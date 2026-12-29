# Smart AudioBook Player (v11.7.8) — Reverse-Engineering & Feature Teardown

> [!NOTE]
> **Full Multi-Document Specification:** For the exhaustive frontend, backend, audio/DSP, data schema/parser, and VibeAudio porting blueprint suite, see [**sabp/README.md**](./sabp/README.md).

> **Purpose:** Complete static technical teardown of `ak.alizandro.smartaudiobookplayer` v11.7.8 (`versionCode=301178`) pulled from connected Android device (`4b973050`) to understand why it is widely considered the benchmark Android audiobook player, and to derive a prioritized feature roadmap for **VibeAudio**.

---

## 1. Executive Summary

Smart AudioBook Player (SABP) feels dated visually because it deliberately optimizes for **utility, predictability, zero bloat, and audiobook-specific edge cases** rather than modern visual flourish. Under a 4.82 MB APK shell sits a remarkably tight, ad-free, tracker-free codebase (~326 app smali classes) built around:

1. **A custom native audio engine** (`libbass.so` + 9 codec/FX/encoder plugins + **RNNoise** neural speech denoiser + `libtags.so`) instead of relying solely on Android's buggy OEM media stack.
2. **Obsessive real-world audiobook ergonomics**: dynamic pause-proportional auto-rewind, Bluetooth anti-word-clipping background noise (`background_noise.wav`), face-down/tilt accelerometer controls, subtle audio chimes for sleep fadeout & multi-click headset actions, inline audio preview inside the Edit Bookmark dialog, and a playback history rescue log for accidental taps.
3. **Zero lock-in, folder-first architecture**: local human-readable XML sidecars (`bookmarks.sabp.xml`, `characters.sabp.xml`, `statistics.xml`), `info.txt` descriptions, `.nomedia` hiding, USB drive incremental backup, and built-in **MP3 → 32 kbps Opus** compression.
4. **Power-user ecosystem integration**: 13 exported Tasker/automation service intents, Android Auto, Google Cast via an **embedded `NanoHTTPD` server** streaming live DSP-processed WAV audio, 3 home-screen widgets, and multi-press headset remapping.

---

## 2. Binary, Analysis & Privacy Footprint

| Attribute | Value |
| --- | --- |
| Package | `ak.alizandro.smartaudiobookplayer` |
| Version | `11.7.8` (`versionCode=301178`) |
| SDK Levels | `minSdk=30`, `targetSdk=37`, `compileSdk=37` |
| APK Size | `5,053,855` bytes (~4.82 MB), single `base.apk` (no splits) |
| SHA-256 | `a6439e6281f194c47808153adf0a19b3af4cef0bd5880cee49de2395d816e39c` |
| Archive Contents | `1,067` occurrences, `2` DEX files (`classes.dex`: 8 KB, `classes2.dex`: 4.35 MB), `12` ARM64 `.so` libraries, `1,109` decoded resource files |
| App Code Size | `326` smali files under `ak.alizandro.smartaudiobookplayer` |
| Locales | `46` locales (`af`, `ar`, `bg`, `bn`, `ca`, `cs`, `da`, `de`, `el`, `en`, `es`, `et`, `fa`, `fi`, `fr`, `he`, `hi`, `hr`, `hu`, `hy`, `in`, `is`, `it`, `iw`, `ja`, `ko`, `lt`, `lv`, `nb`, `nl`, `pl`, `pt`, `pt_br`, `ro`, `ru`, `sk`, `sl`, `sq`, `sr`, `sv`, `th`, `tr`, `uk`, `vi`, `zh`, `zh_tw`) |
| Signing Files | `META-INF/MANIFEST.MF`, `META-INF/MORPHE.SF`, `META-INF/MORPHE.RSA` *(note: non-original/re-signed key alias `MORPHE`)* |
| Backup Flag | `android:allowBackup="false"`, `android:largeHeap="true"`, `android:extractNativeLibs="false"` |
| Billing SKUs | `full_version`, `donate_1`, `donate_2`, `donate_3`, `donate_5` (one-time Play Billing `9.1.0`) |

### Permissions (Minimal & Purpose-Built)
- `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`
- `WAKE_LOCK`, `BLUETOOTH`
- `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_LOCAL_NETWORK` *(used for cover/description search & Google Cast local streaming)*
- `POST_NOTIFICATIONS`
- `com.android.vending.BILLING`
- Optional hardware features: `bluetooth` (`required=false`), `sensor.accelerometer` (`required=false`)

### Third-Party Dependencies & Tracker Audit
- **Audio / DSP:** `com.un4seen.bass` (`libbass*`, `libtags`), `org.xiph.rnnoise` (`librnnoise.so`), `com.mpatric.mp3agic` (ID3 tags)
- **Networking / Cast:** `org.nanohttpd` (embedded LAN HTTP server for Chromecast), `com.google.android.gms.cast`
- **Billing / UI:** `com.android.billingclient` (9.1.0), `androidx.*`, `com.google.android.material`
- **Trackers / Ads:** **NONE.** Zero ad SDKs, zero Firebase Analytics, zero Crashlytics, zero Sentry/Mixpanel/Amplitude. (`com.google.firebase` only contains 2 encoder annotation classes pulled transitively by Google's `datatransport` for Billing/Cast.)

> **Analysis Tooling Note:** Static inventory, application graph projection, manifest, and string extraction were executed via **REA** (`inspect_artifact`, `project_android_application_graph`, `decode_android_resources` backed by `apktool 2.11.0`). REA's JADX provider (`inspect_android_package`) could not run because the local JAR reports engine `0.7.1` while REA expects `0.8.0`; full XML/layout/menu/smali inspection was completed via local `apktool.jar` (`2.11.0`) into conversation scratch storage.

---

## 3. Native Stack & Audio Engine Architecture

### Bundled Native Libraries (`lib/arm64-v8a/`)
| Library | Size | Role |
| --- | --- | --- |
| `libbass.so` | 324 KB | Core Un4seen BASS audio decoding & output engine |
| `libbass_aac.so` | 226 KB | AAC / M4A / M4B / MP4 decoding plugin |
| `libbass_fx.so` | 104 KB | Pitch-preserved tempo (`BASS_FX_TempoCreate`) & audio effects |
| `libbassalac.so` | 22 KB | Apple Lossless (ALAC) decoding |
| `libbassenc.so` | 64 KB | Encoding pipeline core |
| `libbassenc_opus.so` | 231 KB | On-device Opus encoder for MP3→Opus conversion |
| `libbassflac.so` | 66 KB | FLAC decoding |
| `libbassopus.so` | 118 KB | Opus decoding |
| `libbasswebm.so` | 45 KB | WebM / WebA decoding |
| `libbasswv.so` | 66 KB | WavPack decoding |
| `librnnoise.so` | 130 KB | Real-time Xiph **RNNoise** neural network speech noise suppression |
| `libtags.so` | 230 KB | Audio metadata tag extraction |

### Audio Processing Pipeline (`x7.smali` + `z0.smali`)

```mermaid
flowchart LR
    File["Local Audio File\n(MP3/M4B/OPUS/FLAC/ALAC/WV/WEBM/WMA)"] --> Decoder["BASS_StreamCreateFile\n(+ loaded format plugins)"]
    Decoder --> Pull["BASS_StreamCreate Pull Stream\n(BASS_ChannelGetData)"]
    Pull --> RN["RNNoise JNI\nRnnoise.process(bytes, ...)"]
    RN --> Tempo["BASS_FX_TempoCreate\n(Speed + Pitch Shift)"]
    Tempo --> DSP["BASS_ChannelSetDSP\n(Live PCM Tap)"]
    Tempo --> FX["BASS_ChannelSetFX\n(5-Band EQ, Mono, Balance, Boost)"]
    FX --> Out["Speaker / Bluetooth / Wired Out"]
    DSP --> HTTP["Embedded NanoHTTPD (z0.smali)\nRange audio/wav stream"]
    HTTP --> Cast["Google Cast / Chromecast"]
    RawNoise["res/raw/background_noise.wav"] -.->|"Prevent word clipping"| Out
```

### Key Architectural Highlights
- **3 Selectable Decoders** (`decoder_v12`):
  - **`App 1`:** Primary BASS native engine (`SmartMediaPlayer$PlaybackMode.Bass`).
  - **`App 2`:** Alternate BASS config/device mode (workaround for OEM audio/Bluetooth quirks).
  - **`System`:** Android `MediaPlayer` + `android.media.audiofx.Equalizer` + `LoudnessEnhancer` fallback (`PlaybackMode.Normal`). *(Note: `x7.o()` maps `"System"` to `"App 1"` during BASS plugin initialization.)*
- **Real-time RNNoise Denoising:** `org.xiph.rnnoise.Rnnoise.process([BZI)V` runs directly on decoded PCM frames inside the BASS pull stream — dramatically cleans up hiss/hum on old LibriVox, cassette rips, or noisy recordings.
- **Live-Processed Chromecast Streaming:** Instead of casting raw files (which breaks speed/EQ/RNNoise), `v7.smali` taps `BASS_ChannelSetDSP` PCM and feeds it to `z0.smali` (`NanoHTTPD`), serving `audio/wav` with HTTP `Content-Range` (`bytes .../2000000000`) directly to Chromecast devices.
- **Runtime WMA Probe:** Ships `res/raw/test_wma.wma` (3.7 KB) to detect device WMA codec support (`wmaFilesSupport`).

---

## 4. Exhaustive Feature Catalog

### A. Core Audiobook Playback & Smart Micro-Features
- **Dynamic Auto-Rewind:** Automatically rewinds up to 30 seconds scaled by how long playback was paused (`autoRewind`).
- **Dual Seek Increments:** Configurable Small Rewind/FF and Big Rewind/FF durations, plus **long-press on Rew/FF** for very big jump (`ActionRewind300` / `ActionFwd120` supported internally).
- **Chapter / File Switching:** Long-press Prev/Next opens full file picker; dedicated Chapter selector dialog.
- **Playback History Rescue Log** (`HistoryActivity` / `history.dat`): Records every jump/seek/play/pause action with timestamp, filename, and position so an accidental pocket tap never destroys your spot.
- **Button Lock Mode:** One tap hides all seek/navigation buttons leaving only Play/Pause (long-press toggles rewind button placement).
- **A-B / Loop Repeat** (`dialog_repeat.xml`): Repeat **current file** (`2, 3, 4, 5, ∞`) or **entire book** (`2, 3, 4, 5, ∞`) — designed for language learning.
- **Skip Start & End** (`dialog_skip_start_end.xml`): Per-book trimming of repeating intros/outros on multi-file books.
- **End-of-Book Actions** (`dialog_end_of_book_action.xml`):
  1. Show list of New and Started books
  2. Switch to next queued book
  3. Switch to next book and auto-start playback
  4. Switch to next book and auto-start **preserving volume, equalizer, and playback speed**
- **ID3 Titles Toggle:** Per-book toggle between embedded ID3 titles and raw filenames (`mShowId3Titles`).
- **Call & Audio Focus Hygiene:** Pause during messages/nav commands (`pauseOnMessage`), resume at end of call (`resumePlaybackAtEndOfCall`), stop when other media players start (`stopWhenOthersPlaying`), auto-play on wired headset connect (`headsetConnectPlay`).
- **Safety Watchdogs:** `forceStop` (stop after long continuous playing) and `forceExit` (exit app after long inactivity).

### B. Audiophile DSP & Bluetooth Survival Tricks
- **Per-Book Playback Speed:** Slider + `+/-` buttons + instant chips (`1.0x`, `1.25x`, `1.5x`, `1.75x`, `2.0x`), plus `mSavedPlaybackSpeed` for **one-tap speed toggle** and long-press reset to default.
- **Skip Silence:** Per-book setting with configurable aggressiveness (`defaultSkipSilence_v2`).
- **5-Band Equalizer (`±15 dB`):** Fixed bands at **60 Hz, 230 Hz, 910 Hz, 4 kHz, 14 kHz** with **Load / Save / Reset presets** (`dialog_equalizer.xml`, `EqualizerLevels.smali`).
- **Voice Conditioning:** L/R **Balance**, **Mono** downmix, **Pitch** adjustment (independent of speed), and **RNNoise Noise Reduction** checkbox.
- **Volume Boost:** Per-book gain boost (`mBoostVolume`) for quiet recordings; long-press decreases volume.
- **Prevent Word Clipping** (`preventWordClippingLevel`: `0, 7, 14, 28, 56`): Plays subtle `res/raw/background_noise.wav` (88 KB) to keep Bluetooth speakers/earbuds awake so they don't chop off the first word after pauses!

### C. Sleep Timer, Accelerometer Gestures & Audio Cues
- **Sleep Timer Presets:** `5, 10, 15, 20, 30, 45, 60, 75, 90 min` + **End of file (chapter)** (`dialog_sleep_settings.xml`).
- **Shake-to-Reset** (`k6.smali`): Configurable `shakeForce_v2` and `trackMotion` window (e.g., *During fadeout* / *Always*).
- **Sleep Timer Schedule** (`dialog_sleep_schedule.xml`): Automatically turns sleep timer on/off by time of day.
- **Android Auto Sleep Guard:** `turnOffSleepTimerInAndroidAuto` disables sleep timer while connected to car head unit.
- **Tactile Audio Feedback (`res/raw/`):**
  - `fadeout_start.ogg` — gentle cue when sleep fadeout begins (`fadeoutNotificationVolume`)
  - `fadeout_stop.ogg` — confirmation cue when shake resets timer (`resetNotificationVolume`)
  - `headset_double_press.ogg`, `headset_triple_press.ogg`, `headset_quadruple_press.ogg` — distinct confirmation tones for blind multi-press actions
  - `silence.ogg` — audio-focus / session keepalive utility
- **Accelerometer Orientation Gestures (`i6.smali`):**
  - Flip phone **screen down** (`z < -8.0`) to pause, **screen up** (`z > 8.0`) to resume
  - Configurable **Rotate Left** and **Rotate Right** actions (`dialog_rotate_settings.xml`)

### D. Library, Formats, Chapters & Companion Files
- **Strict Folder-First Model:** Multiple root folders, 1 folder = 1 book (`Audiobooks/Author/Book/*.mp3`), automatic warning to move loose `.m4b` files into subfolders.
- **3-State Lifecycle:** `New` → `Started` → `Finished` tabs, plus **Started books quick-switcher** inside the Player Navigation Drawer (sortable by path or recently played).
- **Book Queue** (`BookQueueActivity`): Explicit up-next queue across New/Started books.
- **Folder View & Merge Folders:** Browse complex nested folders and merge multi-disc folders (`CD1`, `CD2`, `CD3`) into one book.
- **Sorting & Search:** Search + sort by *Path*, *Title*, *Recently Played*, *Length*, *Date Added* + edge **Quick Scroll** bar.
- **`.nomedia` Hiding:** Automatically hides audiobooks from gallery/music apps.
- **23+ Supported Audio Formats:**
  `*.mp3, *.ogg, *.oga, *.aac, *.mp4, *.m4a, *.m4b, *.opus, *.wav, *.flac, *.amr, *.awb, *.mpga, *.aiff, *.wv, *.mp3package, *.exo, *.3gp, *.3gpp, *.mka, *.mkv, *.avi, *.m4v, *.weba, *.webm, *.mp2` (+ runtime-probed `*.wma`)
- **Chapter Sources:** Embedded `*.m4a`, `*.m4b`, `*.mp4`, `*.mp3`, **OverDrive MediaMarkers** (`w3.smali`), `*.ogg`, `*.opus`, **`*.cue`**, **`openbook.json` (Libby)**, **`libby.txt`**.
- **Cover Art:** `*.jpg, *.jpeg, *.png, *.gif, *.webp`, embedded covers, in-app web search (**Google Images & Bing Images**), option to disable blur (`blackWithoutBlur`).
- **Book Descriptions:** Reads/saves `info.txt` + built-in **Goodreads** search (`SearchDescriptionActivity`).
- **Companion Documents & Subtitles:** Opens book PDF files (`open_pdf_file`, remembers `mLastOpenedTextFile`) and renders synchronized **`*.srt` subtitles** (`SubtitlesActivity`, 4-line overlay with search!).

### E. Story, Study & Maintenance Tools
- **Bookmarks** (`BookmarksActivity`): Searchable, toggle filename display, long-press quick bookmark, **inline mini-player inside Edit Bookmark dialog** (`Rew / Play-Pause / FF / timestamp`) for pinpoint editing.
- **Character List** (`CharactersActivity`): Per-book glossary of characters + **Import characters from Finished book** (gold for fantasy/sci-fi series!).
- **Safe File Cleanup** (`dialog_delete_files.xml`): Delete finished chapter files while keeping a safety checkbox **"Delete bookmarked files"** unchecked by default.
- **Built-in MP3 → Opus Converter** (`ConvertMp3ToOpusActivity`, `e1.smali`):
  - Re-encodes MP3s >50 kbps using `libbassenc_opus.so` with **`--bitrate 32, --complexity 10`**.
  - **Clever Compatibility Trick:** Keeps `.mp3` extension unchanged so other players/folder structures don't break.
  - Optional embedded cover preservation (`convertMp3ToOpusWithEmbeddedCover`), resumable state (`CurrentFolderIndex`, `CurrentFileIndex`), configurable minimum battery guard (`20%–80%`, pauses when unplugged below threshold), and tracks total **`Saved space`** (MB/GB).
- **Local-Only Playback Statistics** (`PlaybackStatisticsActivity`, `PlaybackStatisticsForBookActivity`): Monthly + per-book totals with search/sort, stored locally in `!Smart AudioBook Player Statistics/statistics.xml` (never uploaded).
- **USB Drive Incremental Backup:** Syncs audiobook library + metadata to external USB drive with strict folder-name safety validation.

### F. UI Customization & Ergonomics
- **6 Playback Control Layouts:** `above_cover`, `above_and_around_cover`, `below_cover`, `below_cover_2`, `below_and_around_cover`, `on_cover`.
- **Top Toolbar Density:** `1_row`, `2_rows`, or `3_rows` depending on how many optional buttons you enable (Bookmarks, EQ, Speed, Boost, Characters, Cast, Repeat, Rotate, ID3, Skip Start/End, Convert MP3→Opus).
- **Themes:** Light, Dark, **AMOLED Black**, **AMOLED Black without blur**, System Default.
- **Progress Display Formats:** `DoNotShow`, `Files`, `Time`, `TimePercent`, `TimeLeft`, `TimePercentLeft`.
- **Orientation & Car Mode:** `lockPortraitOrientation` (lying on your side), `keepScreenOnWhileCharging` (car dashboard, with AMOLED burn-in warning), configurable Back button (`Minimize` / `Exit` / `Library`).

### G. Automation, Car, Cast, Widgets & Headset Control
- **13 Exported Tasker / Automation Intents** (`PlayerService`):
  - `ActionPlayPause`, `ActionPlay`, `ActionPause`
  - `ActionRewindBig`, `ActionRewindSmall`, `ActionFwdSmall`, `ActionFwdBig`
  - `ActionPrevFile`, `ActionNextFile`
  - `ActionAddBookmark`, `ActionEnableSleepTimer`, `ActionDisableSleepTimer`, `ActionExit`
  - *(Plus internal granular intents: `ActionRewind05/10/15/20/30/45/60/300`, `ActionFwd10/15/20/30/45/60/120`, `ActionNextBookmark`, `ActionPrevBook`, `ActionToggleSpeed`, `AutoActionChangePlaybackSpeed`, `AutoActionPlayFromMediaId`, `AutoActionPlayFromSearch`.)*
- **Android Auto:** `MyMediaBrowserService` + `automotive_app_desc.xml` + `allowed_media_browser_callers.xml` + `MEDIA_PLAY_FROM_SEARCH` voice intent + customizable metadata display (author/title vs title/filename, book vs file position).
- **Google Cast / Chromecast:** `CastOptionsProvider` + live DSP `NanoHTTPD` WAV stream.
- **3 Home-Screen Widgets:** Micro (`40×40dp`), Small (`250×40dp` resizable), Large (resizable, `home_screen|keyguard`).
- **Headset Controls:** Remap **Bluetooth** Prev/Next + Swap buttons; remap **Wired** Double / Triple / Quadruple press; built-in `fixHeadsetControl` and `fixWearOSControl` toggles.

---

## 5. Data Model & Persistence Format

Zero SQLite/Room database — pure **Java serialization** for fast binary caches and **human-readable XML** for user-owned portable files:

| File / Class | Format | Key Fields / Contents |
| --- | --- | --- |
| `BookData` | Java Serialized | 32 fields: `mFolderUri`, `mBookState`, `mBookQueuePosition`, `mCurrentFileIndex`, `mFilePosition`, `mFileDuration`, `mPlaybackSpeed`, `mSavedPlaybackSpeed`, `mBoostVolume`, `mSkipSilence`, `mEqualizerLevels`, `mRepeatSettings`, `mSkipStartEndSettings`, `mShowId3Titles`, `mInfoTxtExists`, `mLastOpenedTextFile`, `mProcessedMp3Length`, `mLastPlaybackTime`, `mAddTime` |
| `EqualizerLevels` | Java Serialized | `mLevel0..4` (`60/230/910/4k/14k Hz`, `±15 dB`), `mBalance`, `mMono`, `mPitch`, `mDenoise` |
| `MetadataHolder` (`mh_v25.dat`) | Java Serialized | `mFileInfo[]`, `mChapterFileInfo[]`, `mSrtFileInfo[]`, `mTextFiles[]`, `mTotalPlaybackTime` |
| `position.sabp.dat` | Java Serialized | Sidecar backup of book position/state (`BookDataBackup`) |
| `history.dat` | Java Serialized | List of `BookHistoryNode` (`mAction`, `mFileName`, `mFilePosition`, `mTime`) |
| `bookmarks.sabp.xml` | XML | `Bookmark` (`mTitle`, `mDescription`, `mFileName`, `mFilePosition`) |
| `characters.sabp.xml` | XML | `CharacterDescription` (`mName`, `mDescription`) |
| `!Smart AudioBook Player Statistics/statistics.xml` | XML | `BookStatistics` (`mPathShort`, `mPathLong`, `mPlaybackTime` map, `mTotalTime`, `mNote`) + `statistics copy.xml` safety backup |
| `info.txt` | Plain Text | Book description (manually placed or saved from Goodreads search) |

---

## 6. Basic vs. Full Version Split (`k1.smali`)

- **Basic (Free):** Auto-rewind, Sleep timer & Schedule, Lock buttons, Playback History, Widgets, Search, Sort, Folder View, Book Queue, Merge Folders, Goodreads Description Search & `info.txt`, Android Auto, USB Backup.
- **Full (One-time purchase, 30-day trial):** Progress format customization, Volume Boost, 5-Band EQ, Pitch, RNNoise Noise Reduction, Playback Speed, Skip Silence, Character List, Bookmarks, Google Cast, Repeat, Rotate Gestures, ID3 Titles toggle, Skip Start/End, Rich Chapter parsing (MP3/M4B/OverDrive/Libby/CUE/OGG/Opus), `.srt` Subtitles, Started Books Drawer, Wired Multi-Press & BT Remapping, Cover Search, Auto-Switch Next Book, Book State Classification (New/Started/Finished), Playback Statistics, MP3→Opus Converter.

---

## 7. Gap Matrix: SABP v11.7.8 vs. VibeAudio (`apps/android`)

Inspected against VibeAudio's current native Android layer:
- [Media3AudioService.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/Media3AudioService.kt)
- [Media3AudioPlugin.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/Media3AudioPlugin.kt)
- [AudioDspManager.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/AudioDspManager.kt)
- [ShakeDetector.kt](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/src/main/java/com/vibeaudio/app/ShakeDetector.kt)

| Capability | SABP v11.7.8 | VibeAudio (current Android native) |
| --- | --- | --- |
| Core Engine | Native BASS + fallback `MediaPlayer` | Native Media3 `ExoPlayer` + `MediaSessionService` |
| 5-Band EQ (`±15 dB`) & Volume Boost | ✅ Per-book + Presets + Balance/Mono/Pitch | ✅ `AudioDspManager` (EQ + `LoudnessEnhancer`, no Mono/Balance/Pitch/Presets yet) |
| **Skip Silence** | ✅ Per-book level | ✅ Basic `skipSilenceEnabled` boolean in ExoPlayer |
| **Shake-to-Reset Sleep Timer** | ✅ Configurable force, window & audio cues | ✅ `ShakeDetector.kt` (fixed `2.25g`, no audio chime cues yet) |
| Home Screen Widget | ✅ 3 sizes (Micro/Small/Large) | ✅ `VibeAudioWidget` |
| **Dynamic Auto-Rewind** | ✅ Pause-duration scaled (up to 30s) | ❌ Missing in native service |
| **Playback History Log** | ✅ Full undo/rescue timeline | ❌ Missing |
| **RNNoise Neural Denoise** | ✅ Real-time `librnnoise.so` | ❌ Missing |
| **Prevent BT Word Clipping** | ✅ Subtle `background_noise.wav` | ❌ Missing |
| **Rotate / Flip-to-Pause** | ✅ Screen down/up + L/R tilt | ❌ Missing |
| **Sleep Fadeout Chimes** | ✅ `fadeout_start.ogg` / `fadeout_stop.ogg` | ❌ Missing |
| **Headset Multi-Press + Chimes** | ✅ BT remap + Wired 2x/3x/4x + cues | ❌ Missing |
| **Characters List + Series Import** | ✅ With import from finished book | ❌ Missing |
| **Skip Intro/Outro & A-B Repeat** | ✅ Per-book | ❌ Missing |
| **External Chapters (Libby/CUE/OverDrive)** | ✅ `openbook.json`, `libby.txt`, `.cue`, MediaMarkers | ⚠️ MP4/M4B parser in web layer |
| **Tasker Exported Service Intents** | ✅ 13 actions | ❌ Missing |
| **Google Cast (w/ DSP)** | ✅ Embedded `NanoHTTPD` WAV stream | ❌ Missing |
| **Android Auto** | ✅ `MyMediaBrowserService` + voice search | ❌ Missing |
| **Companion `.srt` / `.pdf` / `info.txt`** | ✅ Full support | ❌ Missing |
| **MP3 → Opus Transcoder** | ✅ Built-in, battery-guarded | ❌ Missing |

### High-ROI Roadmap for VibeAudio (Keeping VibeAudio's Superior Modern UI!)
1. **Quick Wins (1–2 days each, massive "wow" factor):**
   - **Dynamic Auto-Rewind** (scale 2s–30s based on pause duration inside `Media3AudioService`).
   - **Playback History Rescue Timeline** (ring buffer of last 50 seek/play/pause/chapter events per book).
   - **Sleep Fadeout Audio Cues + Shake Sensitivity** (add subtle chime tones in `res/raw/` + expose `gForce` threshold slider in `ShakeDetector.kt`).
   - **Flip Face-Down to Pause** (reuse `Sensor.TYPE_ACCELEROMETER` in a sibling `OrientationGestureDetector`).
   - **Bookmark Inline Preview Controls** (add `-5s / Play / +5s` inside the bookmark edit sheet).
   - **Prevent Bluetooth Word Clipping** (optional low-level noise floor toggle on BT output).
2. **Medium Wins (Audiobook Power Features):**
   - **Per-book Speed Toggle + Skip Intro/Outro + Repeat (File/Book)**.
   - **Characters Glossary** with "Import from another book" for series readers.
   - **Audio DSP Upgrades** in `AudioDspManager` / Media3 `AudioProcessor`: **Mono downmix**, **L/R Balance**, **Pitch**, and **EQ Presets**.
   - **External Chapter Parsers** (`.cue`, OverDrive MediaMarkers, Libby `openbook.json` / `libby.txt`).
   - **Sidecar XML/JSON Export** (`bookmarks`, `characters`, `stats`) so users own their data.
3. **Big Differentiators (Flagship Parity):**
   - **Android Auto** browsing via Media3 `MediaLibraryService`.
   - **Real-time RNNoise AudioProcessor** (Media3 `BaseAudioProcessor` + `librnnoise.so` JNI — tiny 130 KB library!).
   - **Tasker / MacroDroid exported intent actions** + **Multi-press headset remapping**.
   - **Google Cast** (optional LAN HTTP server) & **`.srt` synchronized transcript overlay**.

---

*Generated statically from `ak.alizandro.smartaudiobookplayer-11.7.8.apk` (SHA-256 `a6439e6281f194c47808153adf0a19b3af4cef0bd5880cee49de2395d816e39c`). No APK code was executed.*

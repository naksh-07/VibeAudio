# Smart AudioBook Player (SABP) v11.7.8 — Complete Technical Reference

> **Scope:** Exhaustive, evidence-grounded static reverse-engineering specification of **Smart AudioBook Player (`ak.alizandro.smartaudiobookplayer`) v11.7.8 (`versionCode=301178`)** across frontend UI/UX, backend services, native audio/DSP pipelines, data schemas/parsers, ecosystem integrations, and a phased porting blueprint for **VibeAudio**.

---

## 1. Executive Summary

Smart AudioBook Player (SABP) is a 4.82 MB, ad-free, tracker-free Android audiobook player built around ~326 application smali classes and a custom native audio stack. Rather than relying on Android's OEM-inconsistent media framework alone, SABP bundles **Un4seen BASS** (`libbass.so` + 9 codec/FX/encoding plugins + `libtags.so`) alongside **Xiph RNNoise** (`librnnoise.so`) and an embedded **NanoHTTPD** streaming server (`z0.smali`) to deliver uniform decoding, real-time neural speech denoising, pitch-preserved speed, 5-band equalization, and live DSP-processed Chromecast streaming across devices.

Its enduring reputation among audiobook listeners stems from **audiobook-first micro-ergonomics** and **zero lock-in persistence**:
- **Real-world listening resilience:** Dynamic pause-proportional auto-rewind (up to 30 s), Bluetooth anti-word-clipping background noise (`background_noise.wav`), flip-to-pause / tilt-to-seek accelerometer gestures (`i6.smali`), shake-to-reset sleep timer (`k6.smali`) with fadeout/reset audio cues, wired/Bluetooth headset multi-press remapping with confirmation chimes, and a playback history rescue log (`history.dat`).
- **Folder-first, portable storage:** No opaque SQLite/Room lock-in. Library structure mirrors filesystem folders (`Audiobooks/Author/Book/...`), while user-owned metadata lives in human-readable XML (`bookmarks.sabp.xml`, `characters.sabp.xml`, `statistics.xml`) and `info.txt`, backed by Java-serialized binary state caches (`BookData`, `mh_v25.dat`, `position.sabp.dat`).
- **On-device library maintenance:** Battery-guarded MP3 → 32 kbps Opus transcoder (`e1.smali`, `a6.smali`) that preserves `.mp3` filenames for player compatibility, USB drive incremental backup (`b.smali`), and multi-source chapter parsing (MP4 atoms, ID3/OverDrive MediaMarkers, Libby `openbook.json`/`libby.txt`, `.cue`, `.ogg`/`.opus`).

---

## 2. System Architecture

```mermaid
flowchart TB
    subgraph UI["Frontend Layer (20 Activities, Custom Views, 3 Widgets)"]
        PA["PlayerActivity\n(6 Cover Presets, 1-3 Row Top Bar, Nav Drawer)"]
        LA["LibraryActivity\n(New / Started / Finished + Folder View)"]
        AuxUI["Auxiliary Activities\n(Bookmarks, Characters, History, Subtitles, Stats, Queue, Help)"]
        SettingsUI["7 PreferenceActivities\n(Library, Player, Playback, Sleep, Full, Troubleshooting, Advanced)"]
        SearchUI["WebView Search\n(SearchCoverActivity, SearchDescriptionActivity)"]
        Widgets["AppWidgets (Micro, Small, Large) & Notifications"]
    end

    subgraph Core["Backend Service & Controller Layer"]
        PS["PlayerService\n(Foreground mediaPlayback, MediaSession, AudioFocus, 44+ Intents)"]
        Ctrl["r5.smali Controller & Watchdogs\n(forceStop, forceExit, Auto-Rewind)"]
        Sensors["Sensor Monitors\n(i6.smali Flip/Tilt, k6.smali Shake-to-Reset)"]
        Transcoder["a6.smali + e1.smali\n(Async MP3 -> Opus 32 kbps Transcoder)"]
        Backup["b.smali\n(USB Drive Incremental Sync)"]
    end

    subgraph Engine["Audio & Streaming Engine (x7.smali)"]
        BASS["libbass.so + 6 Loaded Codec Plugins\n(AAC/M4B, FLAC, Opus, ALAC, WebM, WV)"]
        RNN["librnnoise.so\n(Rnnoise.process JNI Pull Stream)"]
        FX["libbass_fx.so\n(Tempo, Pitch, 5-Band PEAKEQ, Mix Mono, Volume Boost)"]
        SysFallback["System Mode Fallback\n(MediaPlayer + Equalizer + LoudnessEnhancer)"]
        CastTap["v7.smali BASS_ChannelSetDSP\n-> z0.smali NanoHTTPD WAV Server"]
    end

    subgraph Storage["Persistence & Parsers"]
        Binary["Java Serialized Caches\n(BookData, mh_v25.dat, history.dat, position.sabp.dat)"]
        XML["Human-Readable Sidecars\n(bookmarks.sabp.xml, characters.sabp.xml, statistics.xml, info.txt)"]
        Parsers["Parsers (g7.smali, w3.smali, v3.smali, y7.smali)\n(MP4 Atoms, ID3/OverDrive, Libby, CUE, SRT)"]
        Prefs["SharedPreferences (9 Activity Key Domains)"]
    end

    subgraph External["External Ecosystem"]
        AA["MyMediaBrowserService\n(Android Auto + Voice Search)"]
        Cast["Google Cast SDK\n(CastOptionsProvider ID: F435344E)"]
        Tasker["13 Exported Tasker Intents"]
        Play["Play Billing 9.1.0\n(full_version + donate_1..5)"]
    end

    UI <-->|"Binder + Broadcast Bus"| PS
    Widgets -->|"PendingIntent"| PS
    Tasker -->|"startService / Intent"| PS
    AA <-->|"ServiceConnection"| PS
    PS --> Ctrl
    PS --> Sensors
    PS --> Transcoder
    PS --> Engine
    Engine --> BASS --> RNN --> FX
    FX --> CastTap --> Cast
    PS <--> Storage
    Transcoder -->|"libbassenc_opus.so"| Storage
    PS <--> Play
```

---

## 3. Binary, Privacy, Billing, Signing & Tooling Profile

| Attribute | Value / Evidence |
| --- | --- |
| **Package Name** | `ak.alizandro.smartaudiobookplayer` |
| **Version** | `11.7.8` (`versionCode=301178`) |
| **SDK Targets** | `minSdk=30`, `targetSdk=37`, `compileSdk=37` (`platformBuildVersionName="17"`) |
| **APK Size & Packaging** | `5,053,855` bytes (~4.82 MB), single `base.apk` (no APK splits) |
| **SHA-256** | `a6439e6281f194c47808153adf0a19b3af4cef0bd5880cee49de2395d816e39c` |
| **DEX & Native Footprint** | `2` DEX files (`classes.dex`: 8 KB, `classes2.dex`: 4.35 MB), `12` `arm64-v8a` `.so` libraries, `326` app smali files, `1,109` decoded resource files, `1,067` archive entries |
| **Locales** | `46` locales (`af`, `ar`, `bg`, `bn`, `ca`, `cs`, `da`, `de`, `el`, `en`, `es`, `et`, `fa`, `fi`, `fr`, `he`, `hi`, `hr`, `hu`, `hy`, `in`, `is`, `it`, `iw`, `ja`, `ko`, `lt`, `lv`, `nb`, `nl`, `pl`, `pt`, `pt_br`, `ro`, `ru`, `sk`, `sl`, `sq`, `sr`, `sv`, `th`, `tr`, `uk`, `vi`, `zh`, `zh_tw`) via `android:localeConfig="@xml/locales_config"` |
| **Application Flags** | `android:allowBackup="false"`, `android:largeHeap="true"`, `android:extractNativeLibs="false"`, `android:enableOnBackInvokedCallback="true"`, `appComponentFactory="androidx.core.app.CoreComponentFactory"` |
| **Signing Metadata** | `META-INF/MANIFEST.MF`, `META-INF/MORPHE.SF`, `META-INF/MORPHE.RSA` *(pulled device APK shows non-original/re-signed key alias `MORPHE`)* |
| **Billing & Trial** | Google Play Billing `9.1.0` (`com.android.billingclient.version`); SKUs: `full_version`, `donate_1`, `donate_2`, `donate_3`, `donate_5`; 30-day full-feature trial tracked via `trialStartTime` |
| **Privacy & Trackers** | **Zero** ad SDKs, **zero** analytics/crash reporters (no Firebase Analytics, Crashlytics, Sentry, Mixpanel, or Amplitude). `com.google.android.datatransport` is present only as a transitive dependency of Play Billing / Cast. Local playback statistics never leave the device (`!Smart AudioBook Player Statistics/statistics.xml`). |
| **Analysis Tooling** | Static inventory & manifest/string extraction via **REA** (`inspect_artifact`, `project_android_application_graph`, `decode_android_resources`) + full XML/layout/menu/smali inspection via **`apktool 2.11.0`**. *(Note: REA's JADX provider could not run due to JAR version `0.7.1` vs expected `0.8.0`; all code analysis is grounded directly in decoded XML and smali.)* |

---

## 4. High-Level Component Inventory

| Layer | Component Count / Scope | Key Artifacts |
| --- | --- | --- |
| **Activities** | 20 Activities (13 main + 7 PreferenceActivities) | `PlayerActivity`, `LibraryActivity`, `BookmarksActivity`, `CharactersActivity`, `HistoryActivity`, `SubtitlesActivity`, `BookQueueActivity`, `PlaybackStatisticsActivity`, `PlaybackStatisticsForBookActivity`, `HelpActivity`, `SearchCoverActivity`, `SearchDescriptionActivity`, `ConvertMp3ToOpusActivity`, plus 7 Settings activities |
| **Layouts & UI** | 14 Activity layouts, 17 Player control layouts, 10 Widget/Notification layouts, 23 Feature/Settings dialogs, 14 Tip dialogs, 8 Fragments, 20 List items | 6 playback control presets (`above_cover` .. `on_cover`), 3 top toolbar densities (`1_row` .. `3_rows`), 12 menus |
| **Custom Views** | 14+ UI widget classes + 13 custom `ListPreference` subclasses | `TopButtonsLayout`, `TitleAndFilenameLayout`, `MediaPlaybackControls`, `ProgressSeekBar`, `VerticalSeekBar`, `RecyclerViewWithFastScroll`, `SearchCoverWebView`, etc. |
| **Services & Receivers** | 2 exported services, 3 exported AppWidget providers, 1 non-exported internal `Application` (`SABPApplication`) | `PlayerService`, `MyMediaBrowserService`, `PlayerAppWidget{Micro,Small,Large}Provider`, `CastOptionsProvider` |
| **Native Stack** | 12 `arm64-v8a` shared libraries | `libbass.so`, 9 `libbass*` plugins, `librnnoise.so`, `libtags.so` |
| **Java Native Wrappers** | 6 JNI wrapper classes (177 total native methods) | `BASS` (123), `BASSenc` (26), `BASS_FX` (17), `TAGS` (5), `BASSenc_OPUS` (4), `Rnnoise` (2) |
| **Third-Party Libraries** | 6 core external packages | `com.un4seen.bass` (67 smali), `org.xiph.rnnoise` (1), `org.nanohttpd` (6), `com.mpatric.mp3agic` (4), `com.google.android.gms.cast` (88), `com.android.billingclient` (84) |
| **Persisted Sidecars & Caches** | 9 distinct file artifacts + 9 SharedPreferences key domains | `BookData`, `mh_v25.dat`, `position.sabp.dat`, `history.dat`, `bookmarks.sabp.xml`, `characters.sabp.xml`, `statistics.xml`, `info.txt`, `.nomedia` |

---

## 5. Documentation Reading Guide

| Document | Focus Area | Contents |
| --- | --- | --- |
| [**01-frontend-ui-ux.md**](./01-frontend-ui-ux.md) | **Frontend & UI/UX** | All 20 Activities & navigation graph, 6 playback control presets, 1–3 row toolbars, Light/Dark/AMOLED themes, colors/styles/dimens, all 23 feature dialogs, 14 tip dialogs, 8 fragments, 20 list items, 12 menus, 3 AppWidgets, notifications, accessibility & UX ergonomics |
| [**02-backend-architecture-and-services.md**](./02-backend-architecture-and-services.md) | **Backend & Control Flow** | Complete `AndroidManifest.xml` matrix, `PlayerService` lifecycle & `r5.smali` controller, 44+ action/broadcast Intent bus (Tasker, seek, widgets, Auto, pub/sub), domain state machines (`BookState`, `RepeatSettings`, Sleep/Fadeout), `i6`/`k6` accelerometer sensors, `res/raw/` assets, Play Billing `9.1.0` & 30-day trial |
| [**03-audio-engine-and-dsp.md**](./03-audio-engine-and-dsp.md) | **Audio Engine & DSP** | All 12 `arm64-v8a` `.so` libraries & 177 JNI signatures, `x7.smali` pipeline (`App 1` vs `App 2` vs `System`), real-time `RNNoise`, `BASS_FX` tempo/pitch/5-band EQ/mono/balance/boost & Android fallback, Prevent Word Clipping (`background_noise.wav`), `test_wma.wma` probe, MP3 → Opus 32 kbps converter (`e1`/`a6`) |
| [**04-data-storage-and-parsers.md**](./04-data-storage-and-parsers.md) | **Storage, Schemas & Parsers** | Folder-first storage & `.nomedia`, field-by-field schemas for all serialized models & XML sidecars, complete `SharedPreferences` dictionary, 38 scanned file extensions (`g7.smali`), MP4 atoms, ID3/OverDrive MediaMarkers (`w3.smali`), Libby, `.cue`, `.srt` (`y7.smali`), `.pdf`, USB incremental backup (`b.smali`) |
| [**05-integrations-and-vibeaudio-blueprint.md**](./05-integrations-and-vibeaudio-blueprint.md) | **Integrations & VibeAudio Plan** | Google Cast via `NanoHTTPD` (`z0.smali` + `v7.smali`), Android Auto (`MyMediaBrowserService`), Web cover/Goodreads search, Wired/BT headset remapping + Wear OS fixes, and a complete Gap Matrix + Phased Engineering Blueprint targeting VibeAudio's `Media3AudioService.kt`, `Media3AudioPlugin.kt`, `AudioDspManager.kt`, and `ShakeDetector.kt` |

---

*Grounded statically in `ak.alizandro.smartaudiobookplayer` v11.7.8 (`versionCode=301178`) decoded XML and smali artifacts. Where an obfuscated method body or threshold is not present in the extracted static dump, it is explicitly marked as unexposed.*

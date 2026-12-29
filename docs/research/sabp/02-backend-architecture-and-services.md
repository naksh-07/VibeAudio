# 02 — Backend Architecture, Services & Control Flow

> Exhaustive specification of Smart AudioBook Player's `AndroidManifest.xml` surface, `PlayerService` lifecycle, 44+ action/broadcast Intent bus, domain state machines, accelerometer sensor subsystems, `res/raw/` audio assets, Play Billing `9.1.0` gating, and background worker threads.

---

## 1. `AndroidManifest.xml` Component & Permission Matrix

### 1.1 Permissions, Hardware Features & `<queries>`

| Category | Declaration | Purpose / Notes |
| --- | --- | --- |
| **Foreground & Power** | `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `WAKE_LOCK` | Keeps audio service alive (`foregroundServiceType="mediaPlayback"`) and sensor wake locks active |
| **Audio & Connectivity** | `BLUETOOTH`, `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_LOCAL_NETWORK` | Bluetooth headset support; WebView cover/description search & Google Cast local LAN streaming |
| **Notifications & Billing** | `POST_NOTIFICATIONS`, `com.android.vending.BILLING` | Runtime media notifications (Android 13+) & Play Billing `9.1.0` |
| **Internal Security** | `ak.alizandro.smartaudiobookplayer.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` (`signature`) | Protects dynamic AndroidX receivers |
| **Optional Hardware** | `android.hardware.bluetooth` (`required=false`), `android.hardware.sensor.accelerometer` (`required=false`) | Allows installation on tablets/devices lacking BT or accelerometer |
| **`<queries>`** | `com.android.vending.billing.InAppBillingService.BIND`, `com.google.android.apps.play.billingtestcompanion.BillingOverrideService.BIND`, package `com.google.android.gms.policy_cast_dynamite` | Play Billing service binding & Google Cast dynamite module discovery |
| **`<application>` Flags** | `name="SABPApplication"`, `allowBackup="false"`, `largeHeap="true"`, `extractNativeLibs="false"`, `enableOnBackInvokedCallback="true"`, `localeConfig="@xml/locales_config"` | Disables ADB/cloud backup, increases heap for cover/metadata caching, enables predictive back |

### 1.2 Exported vs. Internal Component Matrix

| Component Type | Name | `exported` | Intent Filters / Metadata / Role |
| --- | --- | --- | --- |
| **Activity** | `PlayerActivity` | `true` | `MAIN`/`LAUNCHER`; `android.media.action.MEDIA_PLAY_FROM_SEARCH` (`DEFAULT`) |
| **Activities (×19)** | `LibraryActivity` .. `ConvertMp3ToOpusActivity` | `false` *(implicit)* | Internal screens & 7 `PreferenceActivity` classes |
| **Service** | `PlayerService` | `true` | `foregroundServiceType="mediaPlayback"`; 13 exported `ak.alizandro.smartaudiobookplayer.Action*` filters |
| **Service** | `MyMediaBrowserService` | `true` | `android.media.browse.MediaBrowserService` (Android Auto browse & playback) |
| **Receivers (×3)** | `PlayerAppWidget{Micro,Small,Large}Provider` | `true` | `android.appwidget.action.APPWIDGET_UPDATE` + `@xml/player_appwidget_*_info` |
| **Receiver** | `androidx.profileinstaller.ProfileInstallReceiver` | `true` | `INSTALL_PROFILE`, `SKIP_FILE`, `SAVE_PROFILE`, `BENCHMARK_OPERATION` (`permission="android.permission.DUMP"`) |
| **Billing Activities** | `ProxyBillingActivity`, `ProxyBillingActivityV2`, `PlayCoreDialogWrapperActivity`, `GoogleApiActivity` | `false` | Translucent Play Billing `9.1.0` & Play Core proxies |
| **Cast Components** | `MediaIntentReceiver`, `ReconnectionService` | `false` | Google Cast framework session/notification management |
| **Meta-data** | `com.google.android.gms.car.application` | — | `@xml/automotive_app_desc` |
| **Meta-data** | `com.google.android.gms.cast.framework.OPTIONS_PROVIDER_CLASS_NAME` | — | `ak.alizandro.smartaudiobookplayer.CastOptionsProvider` |
| **Meta-data** | `com.google.android.play.billingclient.version` | — | `9.1.0` |
| **Startup Provider** | `androidx.startup.InitializationProvider` | `false` | `EmojiCompatInitializer`, `ProcessLifecycleInitializer`, `ProfileInstallerInitializer` |
| **DataTransport** | `TransportBackendDiscovery`, `JobInfoSchedulerService`, `AlarmManagerSchedulerBroadcastReceiver` | `false` | Transitive Google Play Services transport (`cct`) |

---

## 2. `PlayerService` Architecture & Controller (`r5.smali`)

`PlayerService` (`8,812` smali lines) is the monolithic backend hub owning playback, state persistence, sensors, Cast HTTP streaming, notifications, widgets, and background maintenance.

### 2.1 System Services, Receivers & Audio Focus

`PlayerService.smali` registers and interacts with the following OS primitives:
- **Foreground & Notifications:** `NotificationChannel` (`notificationChannelId`, Cast channel `@string/media_notification_channel_name`), `MediaSessionCompat` (`o1()` returns `MediaSessionCompat$Token`), Wear OS custom action visibility flag (`android.support.wearable.media.extra.CUSTOM_ACTION_SHOW_ON_WEAR`).
- **Audio Focus & Telephony:** `AudioFocusRequest`, `requestAudioFocus`, `onAudioFocusChange(I)V`. Controlled by `PlayerSettingsPlaybackActivity` keys:
  - `pauseOnMessage` (default `true`): pause during incoming messages/navigation commands.
  - `stopWhenOthersPlaying` (default `true`): pause/stop when external media players acquire focus.
  - `resumePlaybackAtEndOfCall` (default `true`): resume after phone call ends.
- **System Broadcasts Monitored:**
  - `android.media.AUDIO_BECOMING_NOISY` (headphone/BT disconnect pause)
  - `android.intent.action.HEADSET_PLUG` (wired headset connect; triggers `headsetConnectPlay` auto-play if enabled)
  - `android.intent.action.BATTERY_CHANGED` & `android.intent.action.ACTION_POWER_CONNECTED` (drives MP3→Opus converter battery guard & `keepScreenOnWhileCharging`)
  - `android.intent.action.SCREEN_ON` & `android.intent.action.ACTION_SHUTDOWN` (state flush / sensor & watchdog scheduling)
- **Power Management:** `PowerManager` + `WakeLock` (used during active playback, sleep fadeout, and `k6.smali` shake wakeups).

### 2.2 Playback State Controller (`r5.smali`) & Watchdogs

- **`r5.smali` (`487` lines):** Implements `MediaPlayer$OnCompletionListener` and serves as the playback completion & transition controller bound to `PlayerService`. Checks sleep timer state (`PlayerSettingsSleepActivity.B(Context)` & `C(Context)`), handles file/chapter advances, repeat loops, end-of-book actions (`PlayerService$SwitchBookAction`), and emits `BookChangedIntent`, `BookmarksDownloadedIntent`, and `PositionDownloadedIntent`.
- **Auto-Rewind (`autoRewind`):** Configured in `PlayerSettingsPlaybackActivity` with options `"Off"`, `"Small"`, `"Medium"` (default `"Medium"`). User-facing documentation specifies *"Auto-rewind up to 30 seconds according to the length of the pause"*; the exact pause-duration-to-seconds step formula is inside an obfuscated method body not exposed in the extracted static dump.
- **Safety Watchdogs (`PlayerSettingsPlaybackActivity`):**
  - `forceStop`: Forces playback stop after continuous playing without interaction — options `"1"`, `"2"` (default, 2 hours), `"3"`, `"4"` hours, or `"0"` (never).
  - `forceExit`: Exits the service/app after prolonged inactivity — options `"15"`, `"30"`, `"45"`, `"60"`, `"120"`, `"180"`, `"240"` minutes, or `"0"` (default, never).

---

## 3. Complete Action & Internal Broadcast Intent Bus

Static analysis of `AndroidManifest.xml`, `PlayerService.smali`, `t3.smali` (MediaSession/headset/Auto dispatcher), `k1.smali`, and UI classes reveals **46 distinct `ak.alizandro.smartaudiobookplayer.*` intent actions**.

### 3.1 Exported Tasker / Automation Service Intents (13 Actions)

Declared in `<service android:name="...PlayerService" android:exported="true">` and documented in Help (`k1.smali`, `@string/tasker_target` = `"Target: Service"`):

| Action (`ak.alizandro.smartaudiobookplayer.*`) | Trigger Behavior |
| --- | --- |
| `ActionPlayPause` | Toggle Play/Pause |
| `ActionPlay` | Start playback |
| `ActionPause` | Pause playback |
| `ActionRewindBig` | Rewind by configured Big interval |
| `ActionRewindSmall` | Rewind by configured Small interval |
| `ActionFwdSmall` | Fast-forward by configured Small interval |
| `ActionFwdBig` | Fast-forward by configured Big interval |
| `ActionPrevFile` | Jump to previous file (or restart current) |
| `ActionNextFile` | Jump to next file |
| `ActionAddBookmark` | Add instant quick bookmark at current file & position |
| `ActionEnableSleepTimer` | Activate sleep timer |
| `ActionDisableSleepTimer` | Deactivate sleep timer |
| `ActionExit` | Stop playback, flush state, and exit `PlayerService` + all activities |

### 3.2 Granular Seek, Navigation & Speed Intents (16 Actions)

Used by `PlayerService.smali` and `t3.smali` (configurable wired/BT headset remapping, Wear OS, and long-press shortcuts):

- **Rewind:** `ActionRewind05` (5 s), `ActionRewind10` (10 s), `ActionRewind15` (15 s), `ActionRewind20` (20 s), `ActionRewind30` (30 s), `ActionRewind45` (45 s), `ActionRewind60` (60 s), `ActionRewind300` (300 s / 5 min — *"very big rewind"*)
- **Fast-Forward:** `ActionFwd10` (10 s), `ActionFwd15` (15 s), `ActionFwd20` (20 s), `ActionFwd30` (30 s), `ActionFwd45` (45 s), `ActionFwd60` (60 s), `ActionFwd120` (120 s / 2 min)
- **Navigation & Mode:** `ActionNextBookmark`, `ActionPrevBook`, `ActionToggleSpeed` (toggles `mPlaybackSpeed` <-> `mSavedPlaybackSpeed`), `ActionHeadsetPress`

### 3.3 App Widget & Android Auto Control Intents (5 Actions)

| Action | Participants | Role |
| --- | --- | --- |
| `ActionSetupAppWidgetStarted` | `PlayerService`, `PlayerAppWidget{Micro,Small,Large}Provider` | Synchronizes widget active/paused UI state |
| `AutoActionChangePlaybackSpeed` | `PlayerService` | Changes playback speed from Android Auto custom action |
| `AutoActionPlayFromMediaId` | `PlayerService`, `t3.smali` | Plays selected `mediaId` node from Android Auto browse tree |
| `AutoActionPlayFromSearch` | `PlayerService`, `t3.smali` | Executes `searchQuery` voice search from Android Auto |

*(Widgets also dispatch `ActionPlayPause`, `ActionRewindSmall`, `ActionRewindBig`, `ActionFwdSmall`, `ActionFwdBig`, and `ActionExit`.)*

### 3.4 Internal Pub/Sub Broadcast Intents (9 Actions)

| Broadcast Action | Publishers / Emitters | Subscribers / Receivers |
| --- | --- | --- |
| `BookChangedIntent` | `PlayerService`, `r5.smali` | `CharactersActivity` |
| `FileChangedIntent` | `PlayerService` | `SubtitlesActivity` |
| `BookmarksDownloadedIntent` | `PlayerService`, `r5.smali`, `d6.smali`, `i6.smali` | `BookmarksActivity` |
| `PositionDownloadedIntent` | `PlayerService`, `j5.smali`, `r5.smali` | `PlayerActivity` |
| `UpdateNumberOfFilesIntent` | `PlayerService` | `t4.smali` |
| `UpdateSleepViewIntent` | `PlayerService` | `PlayerActivity` |
| `EmbeddedCoverUpdatedIntent` | `c6.smali` | `PlayerActivity` |
| `ConvertMp3ToOpusStatusUpdatedIntent` | `a6.smali`, `j5.smali`, `k5.smali` | `ConvertMp3ToOpusActivity`, `PlayerActivity` |
| `ExitIntent` | `PlayerService` | All 14 player-branch activities (`PlayerActivity`, `BookmarksActivity`, `CharactersActivity`, `ConvertMp3ToOpusActivity`, `HelpActivity`, `HistoryActivity`, `PlayerSettings*Activity` ×6, `SearchCoverActivity`, `SubtitlesActivity`) |
| `ExitLibraryIntent` | `PlayerService` / `LibrarySettingsActivity` | All 9 library-branch activities (`BookQueueActivity`, `HelpActivity`, `LibraryActivity`, `LibrarySettingsActivity`, `PlaybackStatisticsActivity`, `PlaybackStatisticsForBookActivity`, `SearchCoverActivity`, `SearchDescriptionActivity`) |

---

## 4. Core Domain State Machines

### 4.1 Book Lifecycle (`BookData$BookState`)

`BookData$BookState` defines 6 enum constants: `New`, `Started`, `Finished`, `Unread`, `Read`, `Music` *(where `Unread`/`Read`/`Music` represent legacy or specialized states alongside the primary 3-tab UI states `New`, `Started`, `Finished`)*.

```mermaid
stateDiagram-v2
    [*] --> New : "Folder scanned (position == 0)"
    New --> Started : "Playback started or Mark as Started"
    Started --> Finished : "End of last file reached or Mark as Finished"
    Finished --> New : "Context menu -> Mark as New (rewinds to start)"
    Finished --> Started : "Context menu -> Mark as Started"
    Started --> New : "Context menu -> Mark as New"
```

### 4.2 Sleep Timer, Fadeout & Sensor Reset Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Inactive : "sleepActivated2 == false"
    Inactive --> CountingDown : "Tap SleepView / ActionEnableSleepTimer / Schedule On"
    CountingDown --> Fadeout : "Remaining time <= fadeout window (plays fadeout_start.ogg)"
    Fadeout --> CountingDown : "k6.smali Shake detected (plays fadeout_stop.ogg, resets timer)"
    CountingDown --> CountingDown : "trackMotion == Always & Shake detected (plays fadeout_stop.ogg)"
    Fadeout --> PausedBySleep : "Fadeout finishes -> Playback paused"
    PausedBySleep --> Inactive : "Manual resume or ActionDisableSleepTimer"
    CountingDown --> Inactive : "Android Auto connected (if turnOffSleepTimerInAndroidAuto) or ActionDisableSleepTimer"
```

*(Note: The exact fadeout window duration and volume ramp curve are not exposed in the extracted static dump.)*

### 4.3 Loop Repeat Modes (`RepeatSettings$Mode`)

`RepeatSettings$Mode` defines 10 discrete loop targets selectable in `dialog_repeat.xml`:
- **Per-File Loops:** `File2` (2×), `File3` (3×), `File4` (4×), `File5` (5×), `File1000` (`∞`)
- **Per-Book Loops:** `Book2` (2×), `Book3` (3×), `Book4` (4×), `Book5` (5×), `Book1000` (`∞`)

---

## 5. Sensor Subsystems & `res/raw/` Audio Assets

### 5.1 Flip & Tilt Accelerometer Controller (`i6.smali`, 733 lines)

- **Hardware:** `SensorManager.getDefaultSensor(1)` (`Sensor.TYPE_ACCELEROMETER`), registered with rate `3` (`SENSOR_DELAY_NORMAL`).
- **Low-Pass Gravity Filtering:** Uses complementary filter coefficients `0.85f` / `0.15f` (`0.14999998f`) and `0.8f` / `0.2f` (`0.19999999f`) across accelerometer axes.
- **Thresholds & Actions:**
  - Compares axis values against **`-8.0f`** (`-0x3f000000`) and **`+8.0f`** (`0x41000000`) to detect **screen down (pause)**, **screen up (resume)**, and **rotate left / rotate right** gestures (`dialog_rotate_settings.xml`).
  - Integrates discrete action constants (`10, 15, 20, 30, 45, 60` seconds / bookmark / `0x493e0` = 300,000 ms timeout) and can trigger `BookmarksDownloadedIntent` and `res/raw/silence.ogg`.
  - *(Note: The exact mapping between smali register indices in `i6.smali` and spinner option labels in `dialog_rotate_settings.xml` is only partially visible in the extracted dump.)*

### 5.2 Shake-to-Reset Sleep Timer (`k6.smali`, 645 lines)

- **Hardware:** `SensorManager.getDefaultSensor(1)` (`Sensor.TYPE_ACCELEROMETER`), `SENSOR_DELAY_NORMAL` (`3`).
- **WakeLock:** Acquires `PowerManager$WakeLock` with flags `0x10000006` (`SCREEN_DIM_WAKE_LOCK | ACQUIRE_CAUSES_WAKEUP`) to wake/sense reliably during fadeout.
- **Detection Mechanics:** Computes Euclidean vector magnitude via `Math.sqrt(...)`, checks `shakeForce_v2` (default `"6"`) and `trackMotion` (`"0"`/`"1"`/`"2"` — e.g., During fadeout / Always), enforces cooldowns (`2000` ms / `0x7d0`, `60000` ms / `0xea60`), and triggers `fadeout_start.ogg` / `fadeout_stop.ogg` audio feedback via `SoundPool`. *(Exact `shakeForce_v2` numeric-to-gForce lookup table is inside an obfuscated helper not printed in the dump.)*

### 5.3 Complete `res/raw/` Asset Inventory

| Resource Name | Resource ID | Known Size | Smali Callers | Purpose |
| --- | --- | --- | --- | --- |
| `background_noise` | `0x7f110000` | 88 KB | `j5.smali` | Loaded into `PlayerService` `SoundPool`; keeps BT speakers/earbuds awake (`preventWordClippingLevel`) |
| `fadeout_start` | `0x7f110003` | — | `k6.smali`, `PlayerSettingsSleepActivity.smali` | Gentle audio cue when sleep fadeout begins (`fadeoutNotificationVolume`) |
| `fadeout_stop` | `0x7f110004` | — | `k6.smali`, `PlayerSettingsSleepActivity.smali` | Confirmation chime when shake resets sleep timer (`resetNotificationVolume`) |
| `headset_double_press` | `0x7f110005` | — | `PlayerService.smali` | Audible confirmation for wired headset 2× click |
| `headset_triple_press` | `0x7f110007` | — | `PlayerService.smali` | Audible confirmation for wired headset 3× click |
| `headset_quadruple_press` | `0x7f110006` | — | `PlayerService.smali` | Audible confirmation for wired headset 4× click |
| `silence` | `0x7f110008` | — | `i6.smali`, `k1.smali` | Silent audio cue for session/sensor keepalive |
| `test_wma` | `0x7f110009` | 3.7 KB | `BookData.smali` | Runtime probe to verify device WMA codec support (`wmaFilesSupport`) |
| `com_android_billingclient_heterodyne_info` | `0x7f110001` | — | *(Play Billing library)* | Google Play Billing `9.1.0` internal config |
| `com_android_billingclient_registration_info` | `0x7f110002` | — | *(Play Billing library)* | Google Play Billing `9.1.0` internal config |

---

## 6. Play Billing `9.1.0`, 30-Day Trial & Feature Gating

- **Billing Library:** `com.android.billingclient` `9.1.0` (`84` smali files, `e.smali`).
- **One-Time & Donation SKUs (`e.smali`):** `full_version`, `donate_1`, `donate_2`, `donate_3`, `donate_5`.
- **Trial Tracking (`PlayerSettingsActivity.smali` & `PlayerActivity.smali`):**
  - Preference key `trialStartTime` is initialized in `PlayerSettingsActivity.y()` (`System.currentTimeMillis() + 0x48190800L`), and elapsed trial days are computed via `daysElapsedSinceTrialStarted` against a **30-day trial** window (`your_30_day_trial_is_over`).
  - `PlayerService.m1()` returns `Billings$LicenseType`; when expired/unlicensed (`LicenseType.f` = Basic), full-version actions redirect to the purchase/trial notice dialog (`Lle;->e2(...)`).
- **Basic vs. Full Split (`k1.smali`):**
  - **Basic (Free forever):** Auto-rewind, Sleep timer & Schedule, Button lock, Playback history, Home-screen widgets, Library Search/Sort/Folder View, Book Queue, Merge Folders, Goodreads description search & `info.txt`, Android Auto, USB Backup.
  - **Full (One-time purchase after 30-day trial):** Playback position format, Volume Boost, 5-Band EQ, Pitch, RNNoise Noise Reduction, Playback Speed, Skip Silence, Character List, Bookmarks, Google Cast, Repeat (File/Book), Rotate Gestures, ID3 Titles toggle, Skip Start/End, Rich chapter formats (MP3/M4B/OverDrive/Libby/CUE/OGG/Opus), `.srt` Subtitles, Started Books Drawer, Wired Multi-Press & BT Remapping, Cover Search, Auto-Switch Next Book, Book State Classification (New/Started/Finished), Playback Statistics, MP3 → Opus Converter.

---

## 7. Background Worker & Async Thread Architecture

| Worker Class | Base / Pattern | Responsibility |
| --- | --- | --- |
| `w7.smali` | `AsyncTask<Void, Void, Void>` | Offloads `BASS_StreamCreateFile` duration/attribute probing (`BASS_ChannelGetAttributeEx(..., 0xa, ...)`) & `BASS_ChannelSetAttributeEx` onto background thread for `x7.smali` |
| `a6.smali` | `AsyncTask<Void, Object, Long>` | Drives batch MP3 → Opus conversion inside `PlayerService`, reads battery state, invokes `e1.d(...)`, emits `ConvertMp3ToOpusStatusUpdatedIntent` |
| `b.smali` | `AsyncTask<Void, String, Void>` | Executes USB drive incremental backup (`PowerManager` wake lock, `ProgressDialog`, file diffing & SAF copy) |
| `j5.smali` / `k5.smali` | `PlayerService` workers / runnables | `j5.smali` loads `background_noise` into `SoundPool` and dispatches `PositionDownloadedIntent` & `ConvertMp3ToOpusStatusUpdatedIntent`; `k5.smali` updates MP3→Opus conversion status |
| `c6.smali` / `d6.smali` / `g6.smali` / `l6.smali` | `PlayerService` async helpers | Handle background embedded cover extraction (`EmbeddedCoverUpdatedIntent`), bookmark loading (`BookmarksDownloadedIntent`), and service scan/state tasks |

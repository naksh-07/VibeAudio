# VibeAudio v4 — Full DeepADB Live Debug & Multi-Subagent Audit Report

> **Target:** `com.vibeaudio.app` v2.0.0 (`versionCode 20001`, 9.52 MB Debug APK, branch `feat/v4-prototype`)
> **Live Device:** Poco F5 (`23049PCD8I` / `marblein`, **Android 15 SDK 35**, **HyperOS 3 `OS3.0.2.0.VMRINXM`**, `1080×2400 @ 450dpi` / `sw384dp`, non-root, SELinux Enforcing)
> **Audit Inputs:** Live DeepADB MCP telemetry + `./gradlew lintDebug` + 5 parallel specialized subagents (`debugger-detective`, `security-auditor`, `test-engineer`, `architect-planner`, `code-janitor`)
> **Verdict:** **HOLD Phase 2 (`sherpa-onnx`). Ship a lean `v4.0.1` stabilization & hardening patch first.**

*(Full live screenshots stored locally in `C:\Users\Suraj\AppData\Local\Temp\deepadb\audit_01..07_*.png`. Complete master artifact synced in conversation brain directory.)*

---

## 1. Executive Health Scorecard

| Dimension | Grade | Live / Verified Snapshot |
| --- | --- | --- |
| **Core Streaming & Screen-Off** | **A-** | Live Cloud audio (`Umrao Jaan Ada`) plays smoothly, `active=true`, `state=PLAYING(3)`, **survives 15s screen-off** on HyperOS 3 (`position=45690`, `buffered=131056`), drives BT AVRCP metadata cleanly. |
| **Crash-Free / Android 15 FGS** | **D (P0)** | **Live fatal crash reproduced:** Cold-start Tasker/widget `startForegroundService` throws `ForegroundServiceDidNotStartInTimeException` after 5s (`PID 27821`). |
| **UI Layout & Edge-to-Edge (`sw384dp`)** | **C (P0)** | `.liquid-glass { position: relative }` breaks **4 overlays** (`CC` pill, scrubber bubble, grid `⋮`, global Toast); `NowPlayingView` footer clipped under 3-button nav bar (`9dp` tall); `HomeView` icon buttons squish to `34dp`; landscape collides mini-player over `Continue`. |
| **Interaction & Controls** | **C (P0)** | `MiniPlayerDock` subtitle steals center tap; `HomeView` sorts Started **oldest-first**; wide widget double-seeks; `sleepTimer` is JS-only (dies in Doze); `ShakeDetector` leaks accelerometer after timer ends. |
| **Audio DSP (`Media3 1.8.0`)** | **B-** | Limiter turns off when `!voiceBoost`; mono books skip BT keepalive; `applyEffects` resets speed to `1.0×`; `skipOutroSec` never enforced natively; `TactileChimes` can leak `AudioTrack`. |
| **Security & Privacy** | **D (Crit)** | **1 Critical** (`restorePortableBackup` scrubs `syncPasskey` but **NOT `syncApiUrl`**) + **7 High** (`VibeDownloaderPlugin` `..` path traversal & SSRF, exported `Media3AudioService` w/o permission, unused `allowed_media_browser_callers.xml`, `allowBackup=true`, `SafLibraryPlugin` unvalidated delete URI, `npm audit` High in `zod` & `file-type`/`music-metadata`). |
| **Performance & Memory** | **C** | **PSS: `200.5 MB`** (RSS `374.9 MB`), **Graphics: `64.8 MB`**, **Jank: `6.51%`** (`25.00%` cold-start burst, `99th pct 53–129ms`, `2204` high input latency frames). Single **`943.26 kB`** Vite chunk. |
| **Accessibility (`adb_a11y_audit`)** | **C-** | `Listen`: **1 error, 16 warnings**; `Now Playing`: **2 errors, 21 warnings** (unlabeled `SeekBar`s, nested `role="button"`, pinch-to-zoom disabled, zero `:focus-visible`, many `< 48dp` targets). |
| **Android Lint (`lintDebug`)** | **C** | **14 errors, 37 warnings** (`10× UnsafeOptInUsageError`, `4× UseAppTint` — suppress on `RemoteViews`, do NOT switch to `app:tint`). |
| **Test Coverage** | **C** | `packages/core`: **13/13 PASS**. `apps/web`: **0 tests**. `ExampleInstrumentedTest` asserts wrong package (`com.getcapacitor.app`). |

---

## 2. Deduplicated P0 → P3 Action Backlog (`v4.0.1` Stabilization Packs)

### Pack A — Critical Security, Data-Loss & Crash Fixes
1. **P0 Security (`sync-client.ts:138-167`):** Scrub `syncApiUrl` on both backup export & import + enforce HTTPS + schema validation.
2. **P0 Live Crash (`Media3AudioService.kt:214-239`, `VibeAudioWidgets.kt:169-174`, `Media3AudioPlugin.kt:108-114`):** Call `startForeground(...)` immediately on `onStartCommand` (incl. before `stopSelf()`); stop premature `startForegroundService()` in plugin `load()`.
3. **P0 Hang (`Media3AudioPlugin.kt:166-175`):** Cap `loadAndPlay` retries (20×), reject on timeout/destroy, guard with sequence ID.
4. **P0 Leak (`Media3AudioPlugin.kt:59,419-426`):** Clear static `Media3AudioService.eventListener` + `controllerFuture`/`controller` in `handleOnDestroy()`.
5. **P0 Android 15 (`MainActivity.java`):** Request `POST_NOTIFICATIONS` at runtime on API 33+.
6. **P1 Security (`VibeDownloaderPlugin.kt:25-112`):** Reject `.`/`..`, enforce `canonicalFile.startsWith(offlineRoot)`, HTTPS + IP/host allowlist + timeouts + size cap + `If-Range` + `renameTo()` check.
7. **P1 Security (`AndroidManifest.xml:11,42-52`, `Media3AudioService.kt:265-376`):** Guard `AutoLibraryCallback.onConnect` with `allowed_media_browser_callers.xml`; restrict exported Tasker actions & `WIDGET_ACTION`; set `allowBackup="false"` (or exclude IndexedDB/prefs); move passkey to `EncryptedSharedPreferences`.
8. **P1 Data Loss (`SafLibraryPlugin.kt:129-193`, `useVibeStore.ts:1299`):** Fix `deleteFinishedFiles` URI decoding + native allowlist; fix `writeTextSidecar`/`readTextSidecar` subfolder URI + null-stream return + move SAF I/O to `Dispatchers.IO`.
9. **P1 Deps (`packages/sync-api`, `apps/web`):** Upgrade `zod` (+ `.max()` array caps) and `music-metadata` (patches `file-type` DoS).

### Pack B — Live Mobile UI, Layout & Interaction Fixes (`sw384dp`)
1. **P0 CSS (`tokens.css:188-194`):** Wrap `.liquid-glass` inside `@layer components` (fixes `CC` pill, `RulerScrubber` bubble, `LibraryView` `⋮`, and global `App.tsx` Toast).
2. **P0 Layout (`NowPlayingView.tsx:123-127,398-421`, `HardcoverJacket.tsx:43`):** Responsive cover (`max-h-[34dvh]`) + `overflow-y-auto` + `WindowInsetsCompat` bottom padding (unclips `CHAPTERS · FILES · PAGE MATCH`, `History`, `Drive`).
3. **P0 UX (`MiniPlayerDock.tsx:51-94`):** Remove nested `<span role="button">` `e.stopPropagation()` stealing center tap.
4. **P0 UX (`HomeView.tsx:51-58`):** Remove `.reverse()` on `startedLocal`/`startedAll` (was oldest-first!).
5. **P1 UI/A11y:** Add `shrink-0` on `HomeView` Continue/Bookmark/AI buttons; pass `bm.id` from `NotesView` Quote Card; fix `Page Match` jump to use cumulative chapter durations; add `@capacitor/app` hardware Back listener; add `aria-label` to 4 range `SeekBar`s + selects/inputs; add `onClick`/`onKeyDown` on Rew/Fwd; add `role="dialog"` + `:focus-visible`; fix unipolar Pitch/Balance sliders; raise `--glass-chrome` opacity slightly; add optional `lockPortraitOrientation`.

### Pack C — Native Audio DSP, Sleep, Auto & Widgets
1. **P0 Sleep (`useVibeStore.ts:1321-1356`, `Media3AudioService.kt`):** Move sleep countdown, fadeout, pause, `shakeWindow`, `sleepSchedule`, `skipOutroSec`, and `ACTION_SLEEP_ON/OFF` into `Media3AudioService`.
2. **P1 DSP (`AudioDspManager.kt`, `VibeAudioProcessor.kt`, `TactileChimes.kt`):** `@Synchronized`, keep limiter ON whenever `boostDb > 0`, mono BT keepalive support, immutable config snapshot + XorShift32, `AudioTrack` `try/finally { release() }`, override `onPlayerError`.
3. **P1 Speed & Sensor (`capacitor-native-adapter.ts:331-335`, `useVibeStore.ts:1309-1348`):** Separate `setPitch` (stop resetting speed to `1.0×`); unregister `ShakeDetector` when grace window expires.
4. **P1 Auto & Widgets (`Media3AudioService.kt`, `VibeAudioWidgets.kt`):** Add `setSessionActivity()`, `MediaButtonReceiver`, `setCustomLayout()`, `onAddMediaItems`/`onSetMediaItems`; fix Wide widget double-seek & receiver class; add `LruCache` + `inJustDecodeBounds` + diff-gate updates.

### Pack D — Frame-Time, Bundle, Lint Zero & Hygiene
1. **P0 Perf:** Atomic Zustand selectors (split `usePlaybackStore` for `positionMs`/`isPlaying`); replace Aurora `blur(52–60px)` with radial gradients; unmount `GrainOverlay` in AMOLED; drop `backdrop-filter` on grid card buttons.
2. **P0 Bundle:** Dynamic `import()` for `chapter-parser.ts` (`mp4box` + `music-metadata`); `React.lazy` for tabs/sheets; `manualChunks` in `vite.config.ts`.
3. **P1 Lint & Build:** Fix 10× `UnsafeOptInUsageError` (extract `ACTION_*` constants) + 4× `tools:ignore="UseAppTint"` on widget XMLs; fix `npm run v2:android:sync` path; fix `ExampleInstrumentedTest` package assertion (`com.vibeaudio.app`).
4. **P2 Wiring & Cleanup:** Wire `parseCueSheet`/`parseOverDriveMarkers`/`parseLibbyChapters`; remove orphaned `OnDeviceView.tsx` & dead `ambientGlow`; clean unused Android resources & literal internal dev strings; update `docs/README.md` & root `README.md`.


---

## 6. `v4.0.1` Stabilization & Live DeepADB Re-Audit Results (2026-12-29)

**Status:** **ALL P0 & P1 Stabilization Fixes Applied, Built, Installed, & Re-Audited on Poco F5 (`4b973050`). Ready for Phase 2 (`sherpa-onnx`).**

| Check | Before (`v4.0.0`) | After (`v4.0.1`) | Evidence |
| --- | --- | --- | --- |
| **Cold-Start Tasker FGS Crash** | **CRASH** (`ForegroundServiceDidNotStartInTimeException`, `PID 27821`) | **PASS (0 crashes)** | Tested cold `force-stop` → `ACTION_PLAY_PAUSE` (6s wait), `ACTION_SLEEP_ON`, `ACTION_EXIT` — zero crash log entries |
| **Backup `syncApiUrl` Exfil (Critical)** | Scrubbed `syncPasskey` only | **FIXED** | `sync-client.ts` strips both `syncPasskey` & `syncApiUrl` on export/import + enforces public HTTPS-only origins (`sync-client.test.ts` 2/2 PASS) |
| **`.liquid-glass` Overlay Breakage** | Unlayered CSS broke 4 overlays (`CC`, scrubber, `⋮`, Toast) | **FIXED & VERIFIED** | Wrapped in `@layer components`; `CC` pill sits cleanly inside bottom-right of 3D cover (`final_02_np.png`) |
| **`NowPlayingView` Footer Clipping** | Clipped to `9dp` under 3-button nav bar | **FIXED & VERIFIED** | `WindowInsetsCompat` forwarded to CSS `--android-safe-top`/`--android-safe-bottom` + responsive `player` cover + `overflow-y-auto` (`final_02_np.png`) |
| **`MiniPlayerDock` Center Tap** | Nested `<span role="button">` stole taps | **FIXED & VERIFIED** | Tapping center (`x=400, y=1980`) opens Now Playing immediately |
| **`HomeView` Started Sort & Hero Row** | Reversed (oldest first) + right-edge squish | **FIXED & VERIFIED** | Removed `.reverse()`, `w-[112px]` cover, crisp `Continue`/`Bookmark`/`AI` spacing (`final_01_listen.png`) |
| **`Audio Studio` Chips & Pitch Slider** | `2×` chip clipped + unipolar Pitch/Balance | **FIXED & VERIFIED** | All 6 speed chips fit (`0.75×`–`2×`), center-zero bipolar Pitch & Balance sliders, inline EQ preset save (`final_03_studio.png`) |
| **Floating Glass Readability** | Text bled through at `0.64` alpha | **FIXED & VERIFIED** | Tuned `--glass-chrome` to `0.94` light / `0.92` dark (`final_01_listen.png`) |
| **Native Sleep Timer & Sensors** | JS `setInterval` only (dies in Doze) | **FIXED** | Moved countdown, 15s fadeout, chimes, & 60s shake grace window into `Media3AudioService`; neutral hysteresis on `OrientationGestureDetector` |
| **Media3 Notification & Auto** | `launchIntent=null`, `mediaButtonReceiver=null`, no caller check | **FIXED & VERIFIED** | `launchIntent=PendingIntent{com.vibeaudio.app}`, `MediaButtonReceiver` wired, `onConnect` allowlist (`allowed_media_browser_callers.xml`), `onAddMediaItems`/`onSetMediaItems`, `onPlayerError`, custom Rew/Fwd buttons |
| **Downloader & SAF Hardening** | `..` traversal, SSRF, wrong subfolder URI, blocking thread | **FIXED** | Canonical path guard, HTTPS-only + private IP/redirect SSRF guard, timeouts/2 GB cap/`If-Range`, `DocumentsContract` subfolder resolution, IO coroutine scope, `deleteFinishedFiles` persisted SAF grant check |
| **DSP / Audio Processor / Chimes** | Limiter off when `!voiceBoost`, mono skipped BT keepalive, `AudioTrack` leak | **FIXED** | `@Synchronized` `AudioDspManager` keeps limiter on whenever `boostDb > 0`; immutable config + mono/stereo XorShift32 in `VibeAudioProcessor`; `try/finally` in `TactileChimes` |
| **Bundle & Performance** | `943.26 kB` single chunk, `200.5 MB` PSS, `64.8 MB` Graphics, `2204` high-latency frames | **IMPROVED** | Main JS chunk **`369.13 kB` (`108.56 kB` gzip, -61%)**; `TOTAL PSS` **`178.6 MB` (-21.9 MB)**; `Graphics` **`54.7 MB` (-10.1 MB)**; **GPU 99th pct `3ms`**, **high input latency `2`** |
| **Gradle `lintDebug` & Kotlin** | **14 errors, 37 warnings** + 1 Kotlin warning | **0 errors, 23 warnings, 0 Kotlin warnings** | `VibeServiceActions` + `@OptIn` + `tools:ignore="UseAppTint"` on RemoteViews + extracted `strings.xml` + `allowBackup="false"` |
| **Unit Tests & Tooling** | `v2:android:sync` broken; `13/13` Vitest; wrong pkg in `ExampleInstrumentedTest` | **FIXED** | `tools/sync-android-assets.mjs` working; **`15/15` Vitest PASS**; `ExampleInstrumentedTest` asserts `com.vibeaudio.app`; orphaned `OnDeviceView.tsx` removed |
| **Android Back Button & Lock Portrait** | No `backButton` listener; accidental landscape collision | **FIXED & VERIFIED** | `@capacitor/app` hierarchy (`Drive → Sheet → Player → Tab → Exit`) verified live; `Lock Portrait Orientation` toggle added (default ON) |

*(Note: Legacy v1 test `tests/player-lifecycle-token.test.mjs` line 172 has a pre-existing unrelated timer assertion failure in the archived v1 `frontend/` suite. Remaining 23 Android lint warnings are non-blocking `GradleDependency` updates, unused Capacitor boilerplate resources, and splash PNG density suggestions.)*

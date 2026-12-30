# VibeAudio v4 — Build, Test & Release Playbook

This guide documents verified build commands, Windows PowerShell 5.1 conventions, CI workflows, asset/ebook preparation scripts, Poco F5 (Android 15) live QA verification, and release checks.

---

## 1. Verified Toolchain & Environment

| Component | Requirement / Verified Version | Source / Notes |
| --- | --- | --- |
| Shell (Workstation) | Windows PowerShell 5.1 | Use `;` to chain commands (PS 5.1 rejects `&&`). |
| JDK | **JDK 17** (`JAVA_HOME` set) | Required by `gradlew.bat`, `JavaVersion.VERSION_17`, `jvmTarget = '17'`. |
| Node.js | **Node 22** in CI; **Node 20+** locally | `.github/workflows/ci.yml` runs `node-version: '22'`. `apps/web/package.json` pins `pdfjs-dist: ^6.5.438` (which ships ESM `.mjs` builds); Node 22 avoids engine/ESM friction if regenerating PDFs or running Vitest/Vite, while Node 20 works with `--experimental-strip-types` caveats noted in `tools/`. |
| Gradle / AGP / Kotlin | `8.2.1` / `8.2.1` / `1.9.22` | `apps/android/gradle/wrapper/gradle-wrapper.properties` (`gradle-8.2.1-all.zip`). |
| Android SDK | `compileSdk 35`, `targetSdk 35`, `minSdk 24` | `apps/android/variables.gradle`; ABI filtered strictly to `arm64-v8a`. |

### PowerShell 5.1 Command Chaining

In Windows PowerShell 5.1, `&&` is a syntax error. Always chain commands with `;` (or check `$LASTEXITCODE`):

```powershell
Set-Location C:\Users\Suraj\Documents\Antigravity\VibeAudio
$env:JAVA_HOME = "C:\Program Files\Java\jdk-17"
npm --prefix apps/web run typecheck; if ($LASTEXITCODE -eq 0) { npm --prefix apps/web run build }
```

---

## 2. NPM Scripts & CI Pipeline

### Root [`package.json`](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/package.json)

| Script | Command | Purpose |
| --- | --- | --- |
| `test` | `node --test tests/` | Runs root Node test suite |
| `test:all` | `node tools/run-tests.mjs` | Sequential consolidated runner (`tests/`, `tools/test-reliability.mjs`, `tools/test-phase2-pwa.mjs`) |
| `v2:dev` | `npm --prefix apps/web run dev` | Starts Vite dev server on port `5173` |
| `v2:build` | `npm --prefix apps/web run build` | Typechecks + builds `apps/web/dist` |
| `v2:test` | `npm --prefix apps/web run test:unit` | Runs Vitest unit tests (`happy-dom` + `node` for `packages/core`) |
| `v2:typecheck` | `npm --prefix apps/web run typecheck && npm --prefix packages/sync-api run typecheck` | Typechecks web app and Cloudflare Worker API |
| `v2:android:sync` | `node tools/sync-android-assets.mjs` | Builds `apps/web` and syncs into Android `assets/public` |

> [!NOTE]
> `v2:typecheck` uses `&&` inside `cmd.exe` (via `npm run`), which works inside npm scripts on Windows, whereas direct PowerShell 5.1 prompts require `;`.

### Web App [`apps/web/package.json`](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/web/package.json)

| Script | Command | Notes |
| --- | --- | --- |
| `dev` | `vite --port 5173` | Dev server (`host: true`) |
| `build` | `tsc --noEmit && vite build` | Outputs ES2022 bundle to `apps/web/dist` (`sourcemap: false`) |
| `preview` | `vite preview --port 4173` | Serves built `dist` locally |
| `typecheck` | `tsc --noEmit` | Covers `src` and `../../packages/core/src` (excludes `*.test.ts`) |
| `test:unit` | `vitest run` | Matches `src/**/*.test.ts` and `../../packages/core/src/**/*.test.ts` |
| `test:e2e` | `playwright test` | Playwright E2E runner |

### Sync API [`packages/sync-api/package.json`](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/packages/sync-api/package.json)

| Script | Command | Notes |
| --- | --- | --- |
| `dev` | `wrangler dev` | Local Cloudflare Worker (`hono`, `zod`) |
| `deploy` | `wrangler deploy` | Deploys sync API Worker |
| `typecheck` | `tsc --noEmit` | Checks `src` against `@cloudflare/workers-types` |

### GitHub Actions CI ([`.github/workflows/ci.yml`](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/.github/workflows/ci.yml))

Triggered on `push` (`main`, `feat/**`) and `pull_request` (`main`, `feat/**`) using `ubuntu-latest`:
1. **`check-and-build` (Node 22):** `packages/sync-api` typecheck → `apps/web` typecheck, Vitest (`11/11`, `59/59`), build → `packages/sync-api` Vitest (`1/1`, `10/10`) → upload `vibeaudio-web-dist` artifact (7-day retention).
2. **`android-check` (Node 22 + JDK 17 Temurin):** web build + `npx cap sync android` → `./gradlew --no-daemon :app:testDebugUnitTest :app:lintDebug :app:assembleRelease` (`3/3` JUnit classes, `4/4` tests) → Python ELF `PT_LOAD p_align` report across all `14` `arm64-v8a` `.so` libraries (all verified `0x4000` / 16 KB aligned on 2026-12-30).

---

## 3. Asset & Ebook Preparation Tooling

### 3.1 [`tools/copy-pdfjs-assets.mjs`](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/tools/copy-pdfjs-assets.mjs)
Copies `cmaps/` and `standard_fonts/` from `apps/web/node_modules/pdfjs-dist` into `apps/web/public/pdfjs/` (removing stale copies first) so offline PDF rendering works inside the Capacitor WebView without external CDN fetches:

```powershell
node tools/copy-pdfjs-assets.mjs
```

### 3.2 [`tools/sync-android-assets.mjs`](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/tools/sync-android-assets.mjs)
1. Executes `npm --prefix apps/web run build` (`tsc --noEmit && vite build`).
2. Verifies `apps/web/dist` exists.
3. Cleans `apps/android/app/src/main/assets/public` while **preserving** Capacitor/Cordova runtime shims (`cordova.js`, `cordova_plugins.js`, `plugins`).
4. Recursively copies `apps/web/dist` into `apps/android/app/src/main/assets/public`.

```powershell
npm run v2:android:sync
```

### 3.3 [`tools/prepare-harry-potter-ebooks.mjs`](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/tools/prepare-harry-potter-ebooks.mjs)
1. Compiles `packages/core/src/kruti-dev.ts` and `packages/core/src/ebook-sync.ts` on the fly via `apps/web/node_modules/esbuild` (removing `.tmp_*.mjs` in `finally`).
2. Imports `apps/web/node_modules/pdfjs-dist/legacy/build/pdf.mjs` (`pdfjs-dist@6.5.438`).
3. Extracts text pages (deduplicating faux-bold stacked text layers by `(x, y, text)`), detects Kruti Dev 010 legacy Hindi encoding via `looksLikeKrutiDev` -> `krutiDevToUnicode`, splits sentences with `splitIntoSentences`, and writes `docs/ebooks-generated/harry-potter-1-en.ebook.json` (`book_1:en`) and `harry-potter-1-hi.ebook.json` (`book_1:hi`) when the source PDFs are present.

---

## 4. Building Android APKs (Windows)

```powershell
# 1. Build web bundle & sync into Android assets
npm run v2:android:sync

# 2. Build Debug APK (unsigned/debug-signed for ADB QA)
Set-Location C:\Users\Suraj\Documents\Antigravity\VibeAudio\apps\android
.\gradlew.bat assembleDebug

# 3. Build Release APK (or run unit tests)
.\gradlew.bat testDebugUnitTest
.\gradlew.bat assembleRelease
```

### Output Paths & APK Size Characteristics

- **Debug APK**: `apps/android/app/build/outputs/apk/debug/app-debug.apk`
- **Release APK**: `apps/android/app/build/outputs/apk/release/app-release.apk`
- **Size Notes**:
  - `abiFilters 'arm64-v8a'` strips `armeabi-v7a`, `x86`, and `x86_64` native binaries (`sherpa-onnx`, `ffmpeg-kit-audio`), keeping the APK compact for Poco F5 (`SM7475-AB`) and modern 64-bit devices.
  - **Zero AI weights** are bundled in `assets/` or `jniLibs/` — `Silero VAD`, `GTCRN`, `DPDFNet`, `Whisper`, and `IndicConformer` download on demand into `filesDir/models/`.
  - `buildTypes.release` enables **R8 minification + resource shrinking** (`minifyEnabled true`, `shrinkResources true`) in [apps/android/app/build.gradle](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/build.gradle) with keep rules in `apps/android/app/proguard-rules.pro` (`62.90 MB` release APK vs `75.87 MB` debug APK for `arm64-v8a`).
  - **Optional release signing (zero committed secrets):** Set `VIBEAUDIO_KEYSTORE_PATH` (along with the matching keystore/key password & alias env vars configured in `apps/android/app/build.gradle`) to attach `signingConfigs.release`; otherwise Gradle outputs `app-release-unsigned.apk`.

---

## 5. Poco F5 / Android 15 Live QA & Logcat Verification Playbook

Target device profile: **Xiaomi Poco F5 (`SM7475-AB`, `arm64-v8a`, HyperOS / Android 15)**. Perform these checks via `adb` (or DeepADB MCP tools) after installing `app-debug.apk`:

### Step 1: Install & Cold-Start Timing

```powershell
adb install -r apps/android/app/build/outputs/apk/debug/app-debug.apk
adb shell am force-stop com.vibeaudio.app
adb shell am start -W -n com.vibeaudio.app/.MainActivity
```

Verify `Status: ok` and inspect `TotalTime` / `WaitTime` in `am start -W` output. Confirm `--android-safe-top` and `--android-safe-bottom` clear the status/3-button nav bars.

### Step 2: Memory & Native Heap Profiling (`meminfo`)

```powershell
adb shell dumpsys meminfo com.vibeaudio.app
```

Check:
- **Baseline idle**: Java Heap + Native Heap remain modest with no ONNX recognizer resident.
- **During Live Lookahead ASR**: Native Heap climbs while `OfflineRecognizer` (`Whisper` / `IndicConformer`) is active.
- **After ASR finishes (`keepRecognizerLoaded == false`)**: Confirm `OfflineRecognizer.release()` drops Native Heap back down (~250–350 MB freed).

### Step 3: UI Frame & Jank Audit (`gfxinfo`)

```powershell
adb shell dumpsys gfxinfo com.vibeaudio.app reset
# Scroll library, scrub chapter timeline, toggle AI subtitle drawer
adb shell dumpsys gfxinfo com.vibeaudio.app
```

Inspect `Janky frames`, `50th/90th/95th/99th percentile` frame render times, and verify zero WebView layout stalls during `playbackState` 750 ms ticks.

### Step 4: Media3 Session & Android 15 FGS Notification Check

Start audiobook playback, background the app, lock the screen, and run:

```powershell
adb shell dumpsys media_session
adb shell dumpsys notification --noredact
```

Verify:
- `Media3AudioService` holds an active `MediaSession` with `PlaybackState` (`PLAYING`), metadata (`title`, `artist`, `album`), and custom Rewind/Forward `CommandButton`s.
- Exactly **one** notification exists under channel `vibeaudio_playback` with ID **`1001`** (no duplicate notification and no `ForegroundServiceDidNotStartInTimeException`).

### Step 5: Filtered `adb logcat` Verification

```powershell
adb logcat -c
adb logcat -v time *:E Media3AudioService:D VibeAiPlugin:D VibeToolsPlugin:D VibeDownloader:D SafLibrary:D AudioDspManager:D
```

Confirm zero uncaught exceptions or `FATAL EXCEPTION` lines across:
- SAF folder scan (`SafLibrary`), fingerprint generation, and `.nomedia` / sidecar writes.
- Resumable chapter downloads (`VibeDownloader`) and cache cap eviction.
- Live Lookahead ASR (`VibeAi`) + Silero VAD + `RagIndexManager` SQLite WAL queries.
- `VibeAudioProcessor` / `NeuralDenoiserEngine` mode toggles (`off` -> `light` -> `studio` -> `off`) without `SIGSEGV` or sustained audio-thread underruns.
- Widget tap actions (`VibeWidgetActionReceiver`) and `LocalCastHttpServer` HTTP `206` Range requests.

---

## 6. Release Checklist

- [ ] Run `npm run v2:typecheck` and `npm run v2:test` (covers `apps/web`, `packages/core`, and `packages/sync-api` Vitest suites).
- [ ] Run `npm run test:all` (root consolidated suite green).
- [ ] Run `node tools/copy-pdfjs-assets.mjs` if `pdfjs-dist` was updated.
- [ ] Run `npm run v2:android:sync` so `apps/android/app/src/main/assets/public` matches `apps/web/dist`.
- [ ] Verify `versionCode` and `versionName` in [apps/android/app/build.gradle](file:///c:/Users/Suraj/Documents/Antigravity/VibeAudio/apps/android/app/build.gradle).
- [ ] Verify zero secrets, API keys, hardware serials, or private LAN IPs in staged files (`git status` / `git diff`).
- [ ] Run `./gradlew :app:lintDebug :app:assembleDebug :app:assembleRelease` (`release` enables R8 `minifyEnabled true` + `shrinkResources true`; verified at `62.90 MB` vs `75.87 MB` debug) and complete the Poco F5 live QA + `logcat` pass above.

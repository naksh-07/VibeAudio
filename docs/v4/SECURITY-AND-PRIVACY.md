# VibeAudio v4 — Security Architecture, Threat Model & Privacy Posture

> **Scope:** Code-verified security audit across Native Android (`apps/android`), Web/CSP (`apps/web`), Cloudflare Worker (`packages/sync-api`), and Remote Connectors (`apps/web/src/adapters/servers`). Mapped to OWASP Top 10 categories.
> **Dependency audit:** Fresh live `npm audit` executed against root, `apps/web`, and `packages/sync-api` lockfiles (2026-12-30).

---

## 1. Threat Model & Verified Security Controls (OWASP Top 10)

### 1.1 Native Android Layer (`com.vibeaudio.app`, `minSdk 24`, `targetSdk 35`)

| Surface | OWASP Category | Verified Control | Source |
| --- | --- | --- | --- |
| App backup & device transfer | A02 / A05 | `android:allowBackup="false"`, `android:fullBackupContent="false"`, and `data_extraction_rules.xml` excluding `root`, `file`, `database`, `sharedpref`, and `external` from both `<cloud-backup>` and `<device-transfer>` | `AndroidManifest.xml:12-14`, `res/xml/data_extraction_rules.xml` |
| Cleartext / TLS trust | A02 / A05 | `cleartextTrafficPermitted="false"` with system CA anchors only; cleartext allowed solely for `localhost` and `127.0.0.1`. Capacitor sets `allowMixedContent: false`, `androidScheme: 'https'`, `cleartext: false` | `res/xml/network_security_config.xml`, `apps/web/capacitor.config.ts` |
| `FileProvider` exposure | A01 / A05 | `exported="false"`, `grantUriPermissions="true"`, paths narrowed strictly to `<cache-path name="clips" path="clips/" />` | `AndroidManifest.xml:126-133`, `res/xml/file_paths.xml` |
| Widget & service IPC | A01 / A04 | `VibeAudioWidgetCompact`/`Wide`/`Micro` listen only for `APPWIDGET_UPDATE`; clicks route through non-exported `VibeWidgetActionReceiver` (`exported="false"`) using `FLAG_IMMUTABLE` explicit `PendingIntent`s + `internal_widget_secret` | `AndroidManifest.xml:81-124`, `VibeAudioWidgets.kt:238-252,337-357` |
| `Media3AudioService` auth | A01 / A07 | `isAuthorizedServiceAction()` compares `internal_widget_secret` and `tasker_token` with constant-time `MessageDigest.isEqual()`. Fails closed for `ACTION_EXIT` when `tasker_token` is unset *(see Backlog for non-`ACTION_EXIT` note)* | `Media3AudioService.kt:737-760` |
| Android Auto caller check | A01 | `readAllowedCallersFromXml()` checks `com.google.android.projection.gearhead` and `com.android.car.media` *(package-name only; cert SHA-256 pinning deferred)* | `res/xml/allowed_media_browser_callers.xml`, `Media3AudioService.kt:580-597` |
| Canonical path & SAF confinement | A01 (Path Traversal) | `SafeUriResolver` restricts `file://` access strictly to canonical `filesDir/offline`, `filesDir/imported_books`, `cacheDir/clips`, `cacheDir/opus_work`, and `cacheDir/covers` (`resolveAllowedCoverFile`). `isUnderPersistedSafTree()` validates `authority`, persisted read/write grant, and `:`-safe root document IDs | `SafeUriResolver.kt:13-118` |
| Offline downloader SSRF & DoS | A10 (SSRF) / A04 | `VibeDownloaderPlugin` & `VibeAudioWidgets`: shared `SafeNetGuard.publicOnlyDns` blocks `localhost`, `.local`, loopback, `0.0.0.0/8`, RFC 1918 (`10/8`, `172.16/12`, `192.168/16`), CGNAT (`100.64/10`), link-local (`169.254/16`), multicast, IPv6 ULA (`fc00::/7`), 6to4 (`2002::/16`), Teredo (`2001::/32`), NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), IPv4-mapped & IPv4-compatible IPv6 right at connect time (eliminates DNS rebinding TOCTOU). Manual HTTPS-only redirects (max 5), `2 GB` cap, `Content-Range` check, HTML response rejection, `StatFs` + `32 MB` headroom, stem-only 96-char filename truncation, mutex + cancel support | `SafeNetGuard.kt`, `VibeDownloaderPlugin.kt`, `VibeAudioWidgets.kt` |
| FFmpeg clip export & share | A03 (Injection) / A01 | `VibeToolsPlugin.exportAudioClip()` uses `FFmpegKit.executeWithArguments(args)` (no shell string parsing), `-protocol_whitelist file`, `-map_metadata -1`, UUID temp filenames in `cacheDir/clips/`, `SafeUriResolver` / persisted SAF guard, blocks own `.fileprovider` authority, `finally` temp cleanup, `ClipData.newRawUri` for Android 15 `ChooserPreview` | `VibeToolsPlugin.kt:71-190` |
| LAN HTTP 206 cast server | A01 / A07 / A04 | `LocalCastHttpServer` (`NanoHTTPD 2.3.1`): 128-bit `SecureRandom` token checked via `MessageDigest.isEqual()`, RFC 1918/loopback/link-local/IPv6-ULA client filter, `Semaphore(6)` concurrency cap (released in `InputStream.close()`), 30-min idle auto-shutdown daemon, `SafeUriResolver` + persisted-SAF check (blocks own `fileprovider`), `ALLOWED_MIMES` allowlist, RFC 9110 single-range parser (`416` on multi/inverted/OOB ranges), `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` | `LocalCastHttpServer.kt:28-311` |
| Overnight SRT scheduling | A01 | `VibeToolsPlugin.scheduleOvernightSrt()` validates `file://` via `SafeUriResolver`, restricts to charging + battery-not-low + `NetworkType.NOT_REQUIRED`, and resets persisted offset on replacement | `VibeToolsPlugin.kt:381-422` |
| Widget cover fetch | A10 (SSRF) | `VibeAudioWidgets.scheduleCoverFetch()` fetches HTTPS-only URLs via `OkHttpClient` pinned to `SafeNetGuard.publicOnlyDns` (no DNS-rebinding TOCTOU; blocks CGNAT/ULA/NAT64/mapped-IPv4), `followRedirects(false)`, `image/` MIME check, `2 MB` cap, SHA-256 hashed filenames, and true LRU pruning (`20` files) in `cacheDir/widget_covers/` | `VibeAudioWidgets.kt`, `SafeNetGuard.kt` |

### 1.2 Web & Content Security Policy (`apps/web/index.html`)

- **Strict CSP directives:**
  - `default-src 'self' https: data: blob: capacitor:`
  - `script-src 'self'` (no `'unsafe-inline'`, no `'unsafe-eval'`)
  - `worker-src 'self' blob:` (offline PDF.js worker bundled locally)
  - `style-src 'self' 'unsafe-inline'`
  - `font-src 'self' data:`
  - `img-src` / `media-src` / `connect-src`: `'self'`, `https:`, private LAN ranges (`10.*`, `192.168.*`, `172.16.*`–`172.31.*` — narrowed away from wildcard `172.*` and excluding `169.254.*`), plus loopback `127.0.0.1:*` / `localhost:*` for `media-src` and `connect-src`, and `capacitor:` / `content:` / `file:` / `blob:` where required.
  - `object-src 'none'; base-uri 'self'; form-action 'self'`
- **Source maps:** Disabled in production build (`sourcemap: false` in `apps/web/vite.config.ts`).

### 1.3 Cloudflare Worker (`packages/sync-api/src/index.ts`)

- **Authentication (A07):** Fail-closed `503` when `SYNC_PASSKEY` missing; SHA-256 constant-time XOR comparison (`timingSafeEqualText()`).
- **Injection & Isolation (A01/A03):** Parameterized D1 prepared statements everywhere; `ON CONFLICT(id)` guarded by `WHERE user_id = excluded.user_id AND book_id = excluded.book_id`; strict `zod` v4 schemas with length, range, count, and canonical UTC ISO bounds.
- **SSRF (A10):** `/v1/proxy` requires HTTPS, empty port, no username/password, exact hostname allowlist (or `*.archive.org`), `redirect: 'manual'`, `isAllowedAudioMime()`, and cancels rejected upstream bodies.
- **CORS & Headers (A05):** Exact `ALLOWED_ORIGINS` match; `http://localhost` excluded from prod; `Vary: Origin`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- **Resource Exhaustion (A04):** `readJsonLimited()` 256 KB streaming cap, `MAX_BATCH_STMTS = 100`, `LIMIT 501` (`/v1/sessions`), `LIMIT 2001` (`/v1/backup`), `7s` metadata / `15s` proxy `AbortSignal.timeout()`.

### 1.4 Client Host Guard (`sync-client.ts` `classifyHost`) & Remote Connectors

- **`isValidHttpsOriginUrl()`:** Requires `https:` + `classifyHost() === 'public'` (blocks `localhost`, `.local`, loopback, RFC 1918, `169.254.0.0/16`, `0.0.0.0`, `::`, `::ffff:`, IPv4-compat, NAT64 `64:ff9b::`, multicast `ff00::/8`, ULA `fc00::/7`, link-local `fe80::/10`, trailing dots, invalid octets).
- **`isValidServerUrl(raw, allowLanHttp)`:** Allows `https:` for `public` or `private_lan` (never `blocked_special`), and `http:` **only** when `allowLanHttp === true` AND host classifies as `private_lan` (public HTTP is always rejected).
- **Backup credential isolation:** `SENSITIVE_SETTINGS_KEYS` stripped on export and import; server origin change / `allowLanHttp` escalation blocked on `merge` and wipes `serverTokens[id]` on `replace`.
- **Connectors:** `redirect: 'manual'` + `opaqueredirect` detection; `5 MB` streaming XML/JSON byte caps (OPDS, WebDAV); `stripUrlToken()` + origin-checked `attachAbsToken()` (ABS); safe href & path-segment validation (`opds-client.ts`, `webdav-client.ts`).

> **Code-Verified Finding (`sync-client.ts:73-79`):** Inside `classifyHost()`, the second IPv4 check block (`v4Check`) for CGNAT (`100.64.0.0/10`) and multicast/reserved (`>= 224.0.0.0`) is **unreachable dead code** because line 48 returns `'public'` for every valid IPv4 address not caught earlier. Move those two checks above line 48 before release.

---

## 2. Verified `npm audit` Posture (Live Audit, 2026-12-30)

### Summary Table

| Package Scope | Total | Critical | High | Moderate | Low | Runtime Risk |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| **`packages/sync-api`** | 8 | 0 | 7 | 1 | 0 | **Low (0 direct runtime vulns)** — `hono@4.13.28` & `zod@4.6.7` clean; all 8 findings are dev-only `wrangler@3.114.17` transitive deps |
| **`apps/web`** | 13 | 4 | 2 | 7 | 0 | **Moderate–High** — `music-metadata@10.9.1` (direct runtime) + `file-type@19.6.0`; remaining 11 are build/test devDeps (`vitest`, `vite`, `@capacitor/cli`) |
| **Root (legacy v1)** | 2 | 1 | 1 | 0 | 0 | **Legacy v1 only** — unused by v4 Android/Web/Worker builds (`node_modules` not installed at root) |

### Detailed Findings

- **`packages/sync-api` (dev-only chain under `wrangler@3.114.17` → `miniflare@3.20250718.3`):**
  - `zod` (`<4.6.6`, **high**, transitive `zod@3.22.3` inside `miniflare`; direct `zod@4.6.7` is patched)
  - `wrangler` (`<=4.60.0`, **high**, direct devDep), `miniflare` (**high**), `undici` (`<=6.29.0`, **high**), `@fastify/busboy` (`<=3.2.1`, **high**), `sharp` (`<=0.35.5-rc.1`, **high**), `ws` (`8.0.0 - 8.22.2`, **high**), `esbuild` (`<=0.24.2`, **moderate**)
  - *Fix path:* Major bump `wrangler@4.86.0`.
- **`apps/web`:**
  - *Runtime (2):* `music-metadata@10.9.1` (`<=11.15.0`, **high**, direct) → `file-type@19.6.0` (`13.0.0 - 21.3.0`, **moderate**, transitive). *Fix path:* Breaking major bump to `music-metadata@13.11.0`.
  - *Dev / CLI (11):* `vitest@2.1.9` (**critical**, direct) → `tinypool` (**critical**), `vite@5.4.21` (**critical**; top-level `vite@6.4.6` is outside `<=6.4.5`), `vite-node` (**moderate**), `@vitest/mocker` (**moderate**), `esbuild` (**moderate**); `@capacitor/cli@6.2.4` (**high**, direct) → `tar` (**critical**), `rimraf` (**moderate**), `glob` (**moderate**), `minimatch` (**moderate**). *Fix path:* `vitest@4.1.12` (major), `@capacitor/cli@7.6.11` (major).
- **Root legacy v1 (`package-lock.json`):**
  - `fast-xml-parser@5.2.5` (`<=5.12.0`, **critical**, transitive) via `@aws-sdk/xml-builder@3.972.1` (`3.894.0 - 3.972.2`, **high**, transitive) pulled by `@aws-sdk/client-dynamodb@3.975.0`. *Fix path:* `npm audit fix` (non-major).

---

## 3. Known Deferred Hardening Backlog

Honest inventory of items **not yet implemented** in v4 (`versionName "4.2.0"`, `versionCode 20002`):

1. **Android Keystore encryption** for `syncPasskey` and `serverTokens` (currently stored in WebView IndexedDB / Dexie `settings`, mitigated partially by `allowBackup="false"` and `data_extraction_rules.xml`, not yet hardware-backed `EncryptedSharedPreferences` / Keystore).
2. **R8 `minifyEnabled` & ProGuard rules** *(Resolved in Sprint 2/3)*: Enabled in `apps/android/app/build.gradle` with keep rules for Capacitor, Media3, `sherpa-onnx`, `kotlin.Metadata`, Coroutines, and `okhttp3.**` plus optional env-driven `signingConfigs.release` (`VIBEAUDIO_KEYSTORE_PATH`).
3. **AGP / Gradle upgrade** (`com.android.tools.build:gradle:8.2.1`, Gradle wrapper `8.2.1`, Kotlin `1.9.22` → target AGP `8.6+` / Gradle `8.7+`).
4. **Kotlin JUnit / Robolectric unit test suite** (only Capacitor template stubs exist under `src/test/` and `src/androidTest/`).
5. **Cloudflare Rate Limiting bindings** on `packages/sync-api` (no Worker `ratelimit` binding yet on `/v1/auth/verify` or `/api/metadata/*`).
6. **Miniflare D1 integration test pool** (`packages/sync-api/src/index.test.ts` currently uses an in-memory `createFakeD1()` mock rather than real SQLite/D1).
7. **Certificate SHA-256 pinning in `allowed_media_browser_callers.xml`** (currently checks package names only for Android Auto / Automotive).
8. **Playwright E2E suite** (`test:e2e` script exists in `apps/web/package.json`, no E2E spec suite executed in v4 CI).
9. **`music-metadata` v13 major upgrade** (`10.9.1` → `13.11.0`, resolves 1 high + 1 moderate runtime audit item in `apps/web`).
10. **`VibeAudioWidgets` HTTPS cover fetch private-IP check** (`VibeAudioWidgets.kt:154` uses `HttpURLConnection` without a `safeDns` / private-IP filter).
11. **`sync-client.ts` `classifyHost()` dead code** (lines 73–79 unreachable CGNAT `100.64.0.0/10` and multicast `224+` IPv4 guards — see Section 1.4).
12. **`Media3AudioService.isAuthorizedServiceAction()`** (lines 751–752 permit non-`ACTION_EXIT` exported Tasker actions when `tasker_token` is unset; consider fail-closed opt-in toggle).
13. **`/api/metadata/asin/:asin` streaming body cap** (`index.ts:232` buffers `upstream.text()` before checking 256 KB; align with `/api/metadata/search`'s `readStreamTextLimited()`).

---

## 4. Privacy Guarantees

- **Guest-first, local-only default:** Playback, SAF local library scanning, bookmarks, characters, statistics, immersion ebook reading, Whisper/Conformer ASR, Silero VAD, GTCRN/DPDFNet denoising, and Ask Book RAG all run **100% locally on device** with zero account creation required. Cloud sync is strictly opt-in via user-supplied HTTPS URL + passkey.
- **Zero bundled telemetry or analytics SDKs:** Repository grep across `apps/android/app/src`, `apps/web/src`, `packages/core/src`, and `packages/sync-api/src` confirms zero Sentry, Firebase/Crashlytics, Mixpanel, PostHog, or Amplitude integrations. (`google-services` Gradle plugin in `apps/android/app/build.gradle` is applied only if a user places a local `google-services.json`.)
- **Zero secrets in portable backup JSON:** `buildPortableBackup()` explicitly strips all 7 keys in `SENSITIVE_SETTINGS_KEYS` and omits remote server tokens; `restorePortableBackup()` refuses to import those keys or hijack existing server origins.
- **`.nomedia` gallery-hiding support:** `SafLibraryPlugin.kt:232-233` creates `.nomedia` files in user-selected SAF root folders via Settings (`StatsSettingsView.tsx:388`) so audiobook cover images and audio files stay hidden from Android media galleries.
- **No cloud backup extraction:** Android OS cloud backup and device-to-device transfer are completely disabled via `allowBackup="false"`, `fullBackupContent="false"`, and `data_extraction_rules.xml`.
- **On-device AI & clip metadata hygiene:** Model packs download on demand (`NetworkType` / user action), run offline on CPU (`arm64-v8a`), and `exportAudioClip()` strips container metadata via `-map_metadata -1`.
- **Sprint 2 security defaults:**
  - `Media3AudioService` exported Tasker intents **fail closed by default** (`tasker_require_token = true`) until a token is configured or the user explicitly opts into open mode; home-screen widgets continue using `internal_widget_secret`.
  - Gemini BYOK keys travel in the `x-goog-api-key` HTTP header (never query string); custom OpenAI `baseUrl` values must pass `classifyHost(hostname) === 'public'`.
  - `packages/sync-api` clamps client `updatedAt` timestamps to `now + 5m` to prevent LWW poisoning and enforces sliding-window `429` rate limits on `/v1/auth/*` and `/api/metadata/*`.
  - `saveAndShareFile()` validates MIME/filename, caps exports at `12 MB`, launches `ACTION_SEND` on `mainHandler`, and prunes `cacheDir/exports/` (`>24h` or `>5` files).
  - Release builds ship with **R8 minification + resource shrinking** (`minifyEnabled true`, `shrinkResources true`) using keep rules in `apps/android/app/proguard-rules.pro`.
  - `DEFAULT_SYNC_API_URL` is configured via `VITE_SYNC_API_URL` (no hardcoded personal `workers.dev` subdomains in source or `/v1/proxy` allowlist).
- **Sprint 3 security & privacy hardening:**
  - `packages/sync-api` clamps `maxIsoTimestamp()` (`PUT /v1/annotations/:bookId`) to `Date.now() + MAX_FUTURE_SKEW_MS` (`REG-07`), applies failed-auth `429` rate limiting inside the `/v1/*` bearer-auth middleware (`v1authfail:${clientIp}`), caps `rateBuckets` at `MAX_RATE_BUCKETS = 5000` with oldest-key eviction, and trusts `X-Forwarded-For` only when `env.ENV === 'dev'` (`REG-08`).
  - `sync-client.ts` `authedFetch()` fails closed when `!apiUrl || !isValidHttpsOriginUrl(apiUrl)` so `Authorization: Bearer <passkey>` is never sent to relative `/v1/...` on the static origin (`REG-09`).
  - `restorePortableBackup()` uses an explicit `ALLOWED_BACKUP_SETTINGS_KEYS` allowlist instead of a denylist and clears optional tables (`ebooks`, `ebookSyncMaps`, `subtitles`, `bookRules`, `history`) only when `length > 0` (`REG-10`).
  - `VibeAudioWidgets.kt` enforces `isPublicHttpsCoverUrl()` (HTTPS-only + DNS private-IP rejection) and caps `cacheDir/widget_covers/` at 20 LRU files (`BUG-07`).
  - Self-hosted connectors on Android disable the `Allow local LAN HTTP` toggle in `PowerToolsSheet.tsx` and surface explicit HTTPS guidance (aligning with `network_security_config.xml` and `VibeDownloaderPlugin` `safeDns`, `BUG-02`).
  - `proguard-rules.pro` retains `kotlin.Metadata`, `MainDispatcherFactory`, `CoroutineExceptionHandler`, and `okhttp3.**`; `apps/android/app/build.gradle` supports optional env-driven `signingConfigs.release` via `VIBEAUDIO_KEYSTORE_PATH` (`REG-05`, zero committed secrets).
- **Sprint 4 security & integrity hardening:**
  - `SafeNetGuard.kt` unifies SSRF DNS blocking for both `VibeDownloaderPlugin` and `VibeAudioWidgets` (eliminates DNS-rebinding TOCTOU and adds CGNAT/ULA/NAT64/IPv4-mapped IPv6 blocking on widgets, verified by `SafeNetGuardTest.kt`, `REG-04`).
  - `packages/sync-api` verifies Bearer tokens **before** failed-auth `429` counting (prevents shared-NAT lockout of valid users) and switches `rateBuckets` eviction to true LRU (`REG-03`).
  - `PcmLookaheadDecoder.kt` validates `content://` URIs via `SafeUriResolver.isUnderPersistedSafTree()` before `MediaExtractor.setDataSource()` (`NAT-02`).
  - `Media3AudioService.kt` checks `sourceKind != "cloud"` + `SafeUriResolver.resolveAllowedCoverFile()` for Android Auto `file://` artwork (`NAT-03`).
  - `ModelPackDownloader.kt` synchronizes `deletePack()` on `packMutexes[packId]` and raises `maxPackFileBytes` to `2048 MB`; `ModelPackCatalogTest.kt` locks all 14 hashes to exact 64-char hex + HTTPS (`NAT-01`).
  - `apps/web/index.html` adds `http://127.0.0.1:* http://localhost:*` to CSP `img-src` (`SEC-01`).

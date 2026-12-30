# VibeAudio v4 — Sync API, Portable Backup & Remote Connectors

> **Scope:** Authoritative code-verified reference for `packages/sync-api` (Cloudflare Worker + Hono + D1), `apps/web/src/adapters/sync-client.ts`, and the self-hosted connectors (`abs-client.ts`, `opds-client.ts`, `webdav-client.ts`).
> **Verification baseline:** Direct inspection of `src/index.ts` (757 lines), `wrangler.toml`, `migrations/0001_init.sql`, `migrations/0002_v4_audit_fixes.sql`, `sync-client.ts` (672 lines), `abs-client.ts` (281 lines), `opds-client.ts` (204 lines), and `webdav-client.ts` (165 lines).

---

## 1. Cloudflare Worker Configuration & Runtime

**Config file:** `packages/sync-api/wrangler.toml` · **Entry:** `packages/sync-api/src/index.ts` · **Service version (`/health`):** `2.2.0`

| Setting | Value |
| --- | --- |
| Worker name | `vibeaudio-sync-api` |
| Compatibility date | `2026-12-01` |
| Compatibility flags | `["nodejs_compat"]` |
| Observability / Traces | `enabled = true` |
| D1 binding | `DB` → `vibeaudio_v2_db` (UUID stored in `wrangler.toml`, omitted here) |
| Secret binding | `SYNC_PASSKEY` (Cloudflare Worker secret; fail-closed `503` if unset) |
| Vars | `ALLOWED_ORIGINS`, `DEFAULT_OWNER_ID` (fallback `'owner_suraj'`), optional `ENV` |
| Runtime dependencies | `hono@^4.7.0` (locked `4.13.28`), `zod@^4.6.7` (locked `4.6.7`) |
| Dev dependencies | `@cloudflare/workers-types@^4.20250109.0`, `typescript@^5.7.2`, `wrangler@^3.99.0` (locked `3.114.17`) |

### CORS & Security Headers Middleware (`app.use('*', ...)`)

- **`DEFAULT_ORIGINS` / `wrangler.toml` `ALLOWED_ORIGINS`:**
  - `https://vibeaudio-d6a.pages.dev`
  - `https://vibeaudio.pages.dev`
  - `capacitor://localhost`
  - `https://localhost`
- **Production hygiene:** `http://localhost` is **excluded** from production `ALLOWED_ORIGINS` and `DEFAULT_ORIGINS`. `DEV_ORIGIN_RE` (`/^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?$/`) is allowed **only** when `env.ENV === 'dev'`.
- **Origin resolution (`resolveCorsOrigin`):** Missing `Origin` header returns `allowlist[0]`; exact allowlist match echoes `Origin`; disallowed origins omit `Access-Control-Allow-Origin` (`null`).
- **Response headers added to every response (incl. `OPTIONS` `204`):**
  - `Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS`
  - `Access-Control-Allow-Headers: Authorization, Content-Type, Range, X-Client-Version`
  - `Access-Control-Expose-Headers: Content-Length, Content-Range, ETag`
  - `Access-Control-Max-Age: 86400`
  - `Vary: Origin`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
- **Immutable Cache-Hit Safety:** Middleware reconstructs `new Response(c.res.body, { status, statusText, headers: new Headers(c.res.headers) })` before setting headers, preventing Cloudflare's `TypeError: Can't modify immutable headers` on `caches.default` hits.
- **Global error handler (`app.onError`):** Emits structured JSON log `{ level: 'error', msg, path }` and returns generic `500 { error: 'Internal Server Error' }`.

---

## 2. D1 SQLite Schema

Applied via `migrations/0001_init.sql` and `migrations/0002_v4_audit_fixes.sql`.

### Tables & Columns

| Table | Columns (`PK` bold) | Added in `0002_v4_audit_fixes.sql` |
| --- | --- | --- |
| `users` | **`id` TEXT**, `name` TEXT NOT NULL, `token_hash` TEXT, `last_seen_at` TEXT NOT NULL | *(Schema table present; `/v1/*` currently uses single-owner passkey + `DEFAULT_OWNER_ID`)* |
| `book_progress` | **`user_id` TEXT**, **`book_id` TEXT**, `source_kind` TEXT (`'cloud'`), `chapter_index` INTEGER (`0`), `position_ms` INTEGER (`0`), `duration_ms` INTEGER (`0`), `total_chapters` INTEGER (`0`), `status` TEXT (`'started'`), `playback_speed` REAL (`1.0`), `updated_at` TEXT NOT NULL | `file_fingerprint` TEXT, `manual_status` TEXT, `active_audio_lang` TEXT |
| `bookmarks` | **`id` TEXT**, `user_id` TEXT NOT NULL, `book_id` TEXT NOT NULL, `chapter_index` INTEGER NOT NULL, `position_ms` INTEGER NOT NULL, `label` TEXT NOT NULL, `note` TEXT (`''`), `created_at` TEXT NOT NULL, `deleted_at` TEXT | `file_name` TEXT, `quote_text` TEXT, `updated_at` TEXT |
| `characters` | **`id` TEXT**, `user_id` TEXT NOT NULL, `book_id` TEXT NOT NULL, `name` TEXT NOT NULL, `role_note` TEXT (`''`), `updated_at` TEXT NOT NULL | `first_heard_chapter_index` INTEGER, `first_heard_ms` INTEGER, `series_tag` TEXT, `deleted_at` TEXT |
| `listening_sessions` | **`id` TEXT**, `user_id` TEXT NOT NULL, `book_id` TEXT NOT NULL, `day_iso` TEXT NOT NULL, `listened_ms` INTEGER NOT NULL, `updated_at` TEXT NOT NULL | `saved_by_speed_ms` INTEGER (`0`), `saved_by_silence_ms` INTEGER (`0`) |

### Indexes

- `idx_progress_user_updated` on `book_progress(user_id, updated_at DESC)`
- `idx_progress_user_fp` on `book_progress(user_id, file_fingerprint)` (`0002`)
- `idx_bookmarks_user_book` on `bookmarks(user_id, book_id)`
- `idx_characters_user_book` on `characters(user_id, book_id)`
- `idx_sessions_user_day` on `listening_sessions(user_id, day_iso DESC)`

---

## 3. Sync API Constants, Auth & Conflict-Resolution Mechanics

### Limits & Validation

| Constant | Value | Purpose |
| --- | --- | --- |
| `MAX_JSON_BODY_BYTES` | `262144` (256 KB) | Streaming request-body cap (`readJsonLimited`) and metadata response cap |
| `MAX_BATCH_STMTS` | `100` | Chunk size for `DB.batch()` (`runBatchChunked`) |
| `MAX_MS_VALUE` | `100_000_000_000` | Upper bound for millisecond fields (~3.17 years) |
| `MAX_BACKUP_ROWS` | `2000` | Per-table row cap on `GET /v1/backup` |
| `MAX_SESSIONS_LIMIT` | `500` | Row cap on `GET /v1/sessions` |
| `isValidBookId` | `1..200` chars | Rejects ASCII control chars `[\x00-\x1F\x7F]` |
| `UTC_ISO_RE` | `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/` | Canonical UTC ISO-8601 datetime (`min(20).max(32)`) |

### Passkey Authentication (`/v1/*`)

- Missing/blank `env.SYNC_PASSKEY` → **`503 { error: 'Sync passkey is not configured on Worker' }`** (fail-closed).
- Requires `Authorization: Bearer <passkey>` header (case-insensitive `bearer ` prefix).
- Compares SHA-256 digests via constant-time XOR loop (`timingSafeEqualText()`) to avoid timing leaks on length or byte mismatch.
- Sets `userId = env.DEFAULT_OWNER_ID?.trim() || 'owner_suraj'`.

### Fixed-Width `.xxxZ` ISO Normalization & Tombstone-Wins SQL

SQLite compares `TEXT` timestamps lexicographically; variable fractional precision (`...00Z` vs `...00.5Z`) would misorder rows.

- **`normalizeUtcIso(raw)`:** Parses via `Date.parse(raw)` and emits fixed-width `new Date(ms).toISOString()` (`YYYY-MM-DDTHH:mm:ss.xxxZ`), or `null`.
- **`isoDateSchema`:** Validates against `UTC_ISO_RE` + finite `Date.parse`, then `.transform()`s to `.xxxZ`.
- **`maxIsoTimestamp(...candidates)`:** Returns the chronologically latest finite candidate formatted as `.xxxZ` (fallback `1970-01-01T00:00:00.000Z`).
- **Progress LWW (`PUT /v1/progress/:bookId`):** `ON CONFLICT(user_id, book_id) DO UPDATE ... WHERE`:
  - `excluded.updated_at > book_progress.updated_at`, OR
  - equal `updated_at` and strictly greater `chapter_index`, OR
  - equal `updated_at` and equal `chapter_index` and `excluded.position_ms >= book_progress.position_ms`.
  - Preserves existing `file_fingerprint` and `active_audio_lang` via `COALESCE(excluded.*, book_progress.*)`.
  - Returns `{ ok: true, applied: false, reason: 'stale_write' }` when `meta.changes === 0`.
- **Bookmark & Character Tombstone-Wins + Cross-Book Isolation:**
  - `ON CONFLICT(id) DO UPDATE ... WHERE <table>.user_id = excluded.user_id AND <table>.book_id = excluded.book_id` prevents cross-tenant/cross-book `id` hijacking.
  - Bookmarks compare `MAX(COALESCE(updated_at,''), COALESCE(deleted_at,''), COALESCE(created_at,''))` against `excluded.updated_at` (`maxIsoTimestamp(b.updatedAt, b.deletedAt, b.createdAt)`).
  - Characters compare `MAX(COALESCE(updated_at,''), COALESCE(deleted_at,''))` against `excluded.updated_at` (`maxIsoTimestamp(ch.updatedAt, ch.deletedAt)`).
  - **Equal-timestamp tie-break:** `(excluded.deleted_at IS NOT NULL OR <table>.deleted_at IS NULL)` — deletions (`deleted_at IS NOT NULL`) always win so tombstones cannot resurrect.
- **Sessions Monotonic Merge (`PUT /v1/sessions`):** Guarded by `listening_sessions.user_id = excluded.user_id AND listening_sessions.updated_at <= excluded.updated_at`, keeping `MAX(listened_ms)`, `MAX(saved_by_speed_ms)`, and `MAX(saved_by_silence_ms)`.

---

## 4. Complete Route Reference

| Method & Path | Auth | Limits / Caps / Validation | Response Shape & Notes |
| --- | --- | --- | --- |
| `OPTIONS *` | Public | — | `204` empty body + CORS headers |
| `GET /health` | Public | — | `200 { ok: true, service: 'vibeaudio-sync-api', version: '2.2.0' }` |
| `GET /api/metadata/asin/:asin` | Public | ASIN regex `/^[A-Z0-9]{10}$/`; 7s timeout; 256 KB check via `upstream.text().length` | `200 { source: 'audnexus', book }` (`Cache-Control: public, max-age=86400`, cached in `caches.default`); `400` invalid ASIN; `404` upstream miss; `502` oversized/non-object JSON |
| `GET /api/metadata/search` | Public | `title` req (max 140), `author` opt (max 100), lowercased, `limit=3`; 7s timeout; `Content-Length` + streaming `readStreamTextLimited(256 KB)` | `200 { source: 'openlibrary', docs: [{ title, author, publishYear, coverUrl, subjects (≤6), workKey }] }` (24h edge cache); returns `{ source: 'openlibrary', docs: [] }` on upstream non-OK; `400` missing title; `502` oversized/invalid JSON |
| `POST /v1/auth/verify` | Bearer | Passkey middleware | `200 { ok: true, userId }` |
| `GET /v1/progress` | Bearer | Ordered `updated_at DESC` (unbounded) | `200 { progress: BookProgress[] }` |
| `PUT /v1/progress/:bookId` | Bearer | `isValidBookId`; `readJsonLimited` 256 KB (`400`/`413`); `progressSchema` (`chapterIndex`/`totalChapters` `0..5000`, `playbackSpeed` `0.5..3.0`, ms `0..1e11`, `activeAudioLang` `'hi'\|'en'`) | `200 { ok: true, applied: true, bookId }` or `{ ok: true, applied: false, reason: 'stale_write' }` |
| `GET /v1/annotations/:bookId` | Bearer | `isValidBookId`; bookmarks include `updatedAt` | `200 { bookmarks, characters }` |
| `PUT /v1/annotations/:bookId` | Bearer | `isValidBookId`; 256 KB; `bookmarks` `max(500)`, `characters` `max(500)`; `label` `1..160`, `note` `≤2000`, `quoteText` `≤4000`, `fileName` `≤260`, `name` `1..120`, `roleNote` `≤1000`, `seriesTag` `≤120`; D1 batches of `100` | `200 { ok: true, savedBookmarks, savedCharacters }` |
| `GET /v1/sessions` | Bearer | `LIMIT 501` (`MAX_SESSIONS_LIMIT + 1`), `day_iso DESC` | `200 { sessions, truncated: boolean }` |
| `PUT /v1/sessions` | Bearer | 256 KB; `sessions` `max(500)`; `dayIso` `/^\d{4}-\d{2}-\d{2}$/`; batches of `100` | `200 { ok: true, savedSessions }` |
| `GET /v1/backup` | Bearer | `LIMIT 2001` (`MAX_BACKUP_ROWS + 1`) per table | `200 { schemaVersion: 3, exportedAt, truncated: boolean, progress, bookmarks, characters, listeningSessions, settings: {} }` |
| `GET /v1/proxy?url=` | Bearer | Strict HTTPS-only allowlist (see below), no custom port/userinfo, `redirect: 'manual'`, 15s timeout | Streams upstream status + body with `content-type`, `content-length`, `content-range`, `accept-ranges`, `etag`, `cache-control`, `nosniff`; `400` missing/bad URL; `403` disallowed target; `502` redirect or bad MIME |

### `/v1/proxy` Allowlist & Body Cancellation

- **Exact allowed hostnames:** `raw.githack.com`, `rawcdn.githack.com`, `cdn.jsdelivr.net`, `maniashi.github.io`, `github.com`, `archive.org`, `audio-proxy.namrawanshi96.workers.dev`
- **Suffix match:** `*.archive.org` (wildcards for R2/arbitrary CDNs are intentionally **not** permitted).
- **Forwarded request headers only:** `range`, `if-range`, `if-none-match`, `if-modified-since`, `accept`.
- **Allowed MIME types (`isAllowedAudioMime`):** `audio/*`, `application/ogg`, `application/octet-stream` (missing MIME rejected).
- **Stream safety:** On `300..399` redirects or disallowed `2xx` content types, calls `await upstream.body?.cancel().catch(() => {})` before returning `502`.

> **Minor inconsistency noted:** `/api/metadata/asin/:asin` buffers `await upstream.text()` before checking `MAX_JSON_BODY_BYTES`, whereas `/api/metadata/search` enforces streaming `readStreamTextLimited()`.

---

## 5. Web Sync Client (`apps/web/src/adapters/sync-client.ts`)

### Configuration & Auth

- **`DEFAULT_SYNC_API_URL`:** Public Cloudflare Worker origin constant (`sync-client.ts:18`).
- **`getSyncConfig()`:** Reads `syncApiUrl` (falls back to `DEFAULT_SYNC_API_URL` if `!isValidHttpsOriginUrl()`) and `syncPasskey` from Dexie `settings`, trimming trailing slashes.
- **`saveSyncConfig(config)`:** Rejects non-public or non-HTTPS `apiUrl`; stores trimmed `syncPasskey`.
- **`verifySyncPasskey(apiUrl, passkey)`:** Validates `isValidHttpsOriginUrl(cleaned)`, sends `POST /v1/auth/verify` with `Authorization: Bearer <passkey>`, `redirect: 'manual'`, 8s timeout; returns boolean `res.ok`.
- **`authedFetch(path, init)`:** Injects Bearer passkey, `Content-Type: application/json` if `body` present, `redirect: 'manual'`, default 10s timeout.

### Push / Pull & Queue Semantics

| Function | Behavior |
| --- | --- |
| `pushProgressToCloud(progress)` | `PUT /v1/progress/:bookId` with rounded `positionMs`/`durationMs`. Offline or non-`400`/`413` failure enqueues `progress:<bookId>` into `db.syncQueue`. Success deletes queue entry. |
| `pullProgressFromCloud()` | `GET /v1/progress`; throws on non-OK. |
| `pullAnnotationsFromCloud(bookId)` | `GET /v1/annotations/:bookId`; throws on non-OK. |
| `pushAnnotationsToCloud(bookId, bookmarks, characters)` | Filters blank IDs/labels/names and truncates fields to Worker schema limits. Splits payload via **`chunkAnnotations()`** (single-pass `O(N)` UTF-8 byte sizing: **`MAX_ANNOTATION_CHUNK_BYTES = 190 KB`**, **`MAX_ANNOTATION_ITEMS_PER_CHUNK = 500`** per entity type). On failure at chunk `i`, enqueues only `chunks.slice(i)` (unless `400`/`413`). |
| `pushSessionsToCloud(sessions)` | Sorts newest-first by `updatedAt`, slices to **200**, `PUT /v1/sessions`. Returns `false` if offline, unconfigured, or request fails (does **not** use `syncQueue`). |
| `pullSessionsFromCloud()` | `GET /v1/sessions`, filters rows with `isValidSessionRow`. |
| `flushSyncQueue()` | Iterates `db.syncQueue`: **`ok`** → delete & increment `flushed`; **`401`/`403`** → stop immediately and return `{ authFailed: true }`; **`400`/`413`** (or malformed annotation payload) → **delete permanently & increment `dropped`** (prevents permanent queue deadlock); **`5xx`/network/offline** → retain row & mark `transientError: true`. |

### Portable Backup (`buildPortableBackup` / `restorePortableBackup`)

- **Export (`schemaVersion: 3`):** Exports `progress`, `bookmarks`, `characters`, `listeningSessions`, `bookRules`, `subtitles` (serialized as `srtText` via `formatSrt()`), `ebooks`, `ebookSyncMaps`, `history` (capped at 50), `servers` (`{ id, kind, label, baseUrl, allowLanHttp, username }` — **tokens stripped**), and `settings` minus `SENSITIVE_SETTINGS_KEYS`:
  `syncPasskey`, `syncApiUrl`, `servers`, `serverTokens`, `absToken`, `webdavPassword`, `opdsPassword`.
- **Restore (`mode: 'merge' | 'replace'`):**
  - Accepts only `schemaVersion === 2 || schemaVersion === 3`.
  - Validates rows with `isValidProgressRow`, `isValidBookmarkRow`, `isValidCharacterRow`, `isValidSessionRow`, `isValidServerUrl`, and `parseSrt`.
  - Runs atomically inside a single `db.transaction('rw', [...12 tables])`.
  - `replace` clears 10 data tables (`progress`, `bookmarks`, `characters`, `sessions`, `bookRules`, `subtitles`, `ebooks`, `ebookSyncMaps`, `history`, `syncQueue`) before bulk insert.
  - `merge` merges progress with **`mergeProgress(cur, row)`**, annotations with **`shouldApplyAnnotationRow(cur, row)`** (timestamp LWW, **tombstone wins on equal timestamps**), and sessions via `Math.max` for listened/saved durations.
  - **Origin-scrubbing anti-exfiltration guard (servers):** In `merge` mode, skips any incoming server whose `id` matches an existing server if `origin` changed or `allowLanHttp` escalated `false → true`. In `replace` mode, if `origin` changed or `allowLanHttp` escalated, deletes the stored `serverTokens[srv.id]` credential.
  - Always skips every key in `SENSITIVE_SETTINGS_KEYS` during settings import.

> **Note:** `restorePortableBackup()` does not enforce a byte-size limit internally; callers reading JSON files enforce upload caps at the UI layer.

---

## 6. Remote Server Connectors (`apps/web/src/adapters/servers/`)

All three connectors validate `baseUrl` via `isValidServerUrl(url, cfg.allowLanHttp)` (public HTTPS required unless per-server `allowLanHttp` is enabled for private LAN), enforce `redirect: 'manual'`, and detect both HTTP `300..399` and Fetch opaque redirects (`res.type === 'opaqueredirect'`).

| Connector | Auth Method | Pagination / Bounds | Key Guards & Helpers |
| --- | --- | --- | --- |
| **Audiobookshelf** (`abs-client.ts`) | `POST /login` (JSON `{username, password}`, 8s) → Bearer token (`Authorization: Bearer <token>`) on API calls; ephemeral `?token=` only for audio streams | `absListItems`: `limit` clamped `1..200` (default `50`); `maxPages` clamped `1..50` (default `10`); stops when `results.length < pageSize` or `out.length >= data.total` | **`joinAbsUrl(base, rel)`** preserves reverse-proxy subpaths (`/abs/`); **`stripUrlToken()`** strips case-insensitive `?token=` before persistence; **`attachAbsToken()`** attaches token strictly in-memory only when `target.origin === base.origin` and protocol matches `allowLanHttp`; `absFetchItemTracks()` sorts by `index`, drops cross-origin tracks, strips `token` query params. |
| **OPDS 1.2 & 2.0** (`opds-client.ts`) | Optional token header: `Basic` (UTF-8 Base64) if token contains `:`, else `Bearer` | Single feed request, 9s timeout, **`MAX_OPDS_BYTES = 5 MB`** streaming cap (`readTextWithByteCap`) | Checks `Content-Length` + streaming byte total (cancels body on overflow); `DOMParser` checks `parsererror` and matches elements by `localName` (handles default & `atom:` namespaces); `resolveHref()` rejects any link failing `isValidServerUrl()`; prioritizes `audio/*` links over generic `acquisition` links. |
| **WebDAV** (`webdav-client.ts`) | HTTP `Basic` (UTF-8 Base64 `username:password`) | `PROPFIND` `Depth: 1`, 9s timeout, **`MAX_WEBDAV_BYTES = 5 MB`** streaming cap; `PUT` 10s timeout | `DOMParser` `parsererror` check + `localName` matching (`d:`/`D:`/default); **`isSafeWebDavHref()`** allows only relative paths or `http:`/`https:` schemes (blocks `javascript:`/`file:`/`content:`); `webDavPutText()` normalizes `\`, splits segments, rejects empty / `.` / `..` / `/` / `\`, URI-encodes each segment, and verifies `targetUrl.origin === baseOrigin`. |

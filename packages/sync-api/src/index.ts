import { Hono } from 'hono';
import { z } from 'zod';

interface Env {
  DB: D1Database;
  SYNC_PASSKEY?: string;
  ALLOWED_ORIGINS?: string;
  DEFAULT_OWNER_ID?: string;
  ENV?: string;
}

type Variables = {
  userId: string;
};

const app = new Hono<{ Bindings: Env; Variables: Variables }>();

const DEFAULT_ORIGINS = [
  'https://vibeaudio-d6a.pages.dev',
  'https://vibeaudio.pages.dev',
  'capacitor://localhost',
  'https://localhost'
];

const DEV_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?$/;
const MAX_JSON_BODY_BYTES = 256 * 1024;
const MAX_BATCH_STMTS = 100;
const MAX_MS_VALUE = 100_000_000_000;
const MAX_BACKUP_ROWS = 2000;
const MAX_SESSIONS_LIMIT = 500;
const MAX_FUTURE_SKEW_MS = 5 * 60_000;
const UTC_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;

// Isolate-local sliding-window rate limiter (pair with Cloudflare Rate Limiting binding in prod for multi-POP limits)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

const MAX_RATE_BUCKETS = 5000;

function checkRateLimit(key: string, maxRequests: number, windowMs: number, nowMs = Date.now()): { ok: boolean; retryAfterSec: number } {
  const cur = rateBuckets.get(key);
  if (cur) {
    // True LRU touch: move active key to Map tail
    rateBuckets.delete(key);
    rateBuckets.set(key, cur);
  }
  if (!cur && rateBuckets.size >= MAX_RATE_BUCKETS) {
    for (const [k, v] of rateBuckets) {
      if (v.resetAt <= nowMs) rateBuckets.delete(k);
    }
    while (rateBuckets.size >= MAX_RATE_BUCKETS) {
      const lruKey = rateBuckets.keys().next().value;
      if (lruKey === undefined) break;
      rateBuckets.delete(lruKey);
    }
  }
  if (!cur || cur.resetAt <= nowMs) {
    rateBuckets.set(key, { count: 1, resetAt: nowMs + windowMs });
    return { ok: true, retryAfterSec: 0 };
  }
  cur.count += 1;
  if (cur.count > maxRequests) {
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((cur.resetAt - nowMs) / 1000)) };
  }
  return { ok: true, retryAfterSec: 0 };
}

function clampServerTimestamp(raw: string | null | undefined, nowMs = Date.now()): string {
  const ms = raw ? Date.parse(raw) : NaN;
  const ceiling = nowMs + MAX_FUTURE_SKEW_MS;
  if (!Number.isFinite(ms)) return new Date(nowMs).toISOString();
  return new Date(Math.min(ms, ceiling)).toISOString();
}

function normalizeUtcIso(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(Math.min(ms, Date.now() + MAX_FUTURE_SKEW_MS)).toISOString() : null;
}

function maxIsoTimestamp(...candidates: Array<string | null | undefined>): string {
  const ceiling = Date.now() + MAX_FUTURE_SKEW_MS;
  let bestMs = -Infinity;
  let bestIso = '';
  for (const raw of candidates) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) {
      const clamped = Math.min(ms, ceiling);
      if (clamped > bestMs) {
        bestMs = clamped;
        bestIso = new Date(clamped).toISOString();
      }
    }
  }
  return bestIso || new Date(0).toISOString();
}

async function readStreamTextLimited(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number
): Promise<{ ok: true; text: string } | { ok: false; tooLarge: boolean }> {
  if (!body) return { ok: false, tooLarge: false };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, tooLarge: true };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    merged.set(ch, offset);
    offset += ch.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}
const isoDateSchema = z
  .string()
  .min(20)
  .max(32)
  .refine((s) => UTC_ISO_RE.test(s) && !Number.isNaN(Date.parse(s)), 'Invalid canonical UTC ISO datetime')
  .transform((s) => new Date(Date.parse(s)).toISOString());

function isValidBookId(bookId: string): boolean {
  return bookId.length >= 1 && bookId.length <= 200 && !/[\x00-\x1F\x7F]/.test(bookId);
}

function resolveCorsOrigin(originHeader: string | undefined, env: Env): string | null {
  const configured = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowlist = configured.length ? configured : DEFAULT_ORIGINS;

  if (!originHeader) return allowlist[0];
  if (allowlist.includes(originHeader)) return originHeader;
  if (env.ENV === 'dev' && DEV_ORIGIN_RE.test(originHeader)) return originHeader;
  return null;
}

function corsHeadersFor(originHeader: string | undefined, env: Env): Record<string, string> {
  const origin = resolveCorsOrigin(originHeader, env);
  const out: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range, X-Client-Version',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, ETag',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  };
  if (origin) {
    out['Access-Control-Allow-Origin'] = origin;
  }
  return out;
}

async function readJsonLimited(c: {
  req: { header: (name: string) => string | undefined; raw: Request };
}): Promise<{ ok: true; data: unknown } | { ok: false; status: 400 | 413; error: string }> {
  const lenHeader = Number(c.req.header('Content-Length') || '0');
  if (Number.isFinite(lenHeader) && lenHeader > MAX_JSON_BODY_BYTES) {
    return { ok: false, status: 413, error: 'Payload too large (max 256 KB)' };
  }
  const stream = c.req.raw.body;
  if (!stream) {
    return { ok: false, status: 400, error: 'Malformed JSON body' };
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_JSON_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, error: 'Payload too large (max 256 KB)' };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    merged.set(ch, offset);
    offset += ch.byteLength;
  }
  try {
    return { ok: true, data: JSON.parse(new TextDecoder().decode(merged)) };
  } catch {
    return { ok: false, status: 400, error: 'Malformed JSON body' };
  }
}

async function runBatchChunked(db: D1Database, stmts: D1PreparedStatement[]): Promise<number> {
  let applied = 0;
  for (let i = 0; i < stmts.length; i += MAX_BATCH_STMTS) {
    const res = await db.batch(stmts.slice(i, i + MAX_BATCH_STMTS));
    for (const r of res) {
      if (typeof r?.meta?.changes === 'number') applied += r.meta.changes;
    }
  }
  return applied;
}

/** Constant-time byte comparison to prevent timing side-channels on passkey checks. */
async function timingSafeEqualText(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b))
  ]);
  const viewA = new Uint8Array(hashA);
  const viewB = new Uint8Array(hashB);
  if (viewA.length !== viewB.length) return false;
  let diff = 0;
  for (let i = 0; i < viewA.length; i += 1) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0;
}

app.use('*', async (c, next) => {
  const headers = corsHeadersFor(c.req.header('Origin'), c.env);
  if (c.req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }
  await next();
  // Clone cached/immutable Response objects before mutating headers (prevents TypeError 500 on cache hits)
  const mutable = new Response(c.res.body, {
    status: c.res.status,
    statusText: c.res.statusText,
    headers: new Headers(c.res.headers)
  });
  for (const [k, v] of Object.entries(headers)) {
    mutable.headers.set(k, v);
  }
  c.res = mutable;
});

app.get('/health', (c) => {
  return c.json({ ok: true, service: 'vibeaudio-sync-api', version: '2.2.0' });
});

function clientIp(c: { req: { header: (name: string) => string | undefined }; env: Env }): string {
  return (
    c.req.header('CF-Connecting-IP') ||
    (c.env.ENV === 'dev' ? c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() : undefined) ||
    'unknown'
  );
}

/** Edge-cached public metadata enrichment (Audnexus by ASIN + OpenLibrary search fallback, 24h TTL). */
app.use('/api/metadata/*', async (c, next) => {
  const rl = checkRateLimit(`meta:${clientIp(c)}`, 60, 60_000);
  if (!rl.ok) {
    c.header('Retry-After', String(rl.retryAfterSec));
    return c.json({ error: 'Metadata rate limit exceeded' }, 429);
  }
  await next();
});

app.get('/api/metadata/asin/:asin', async (c) => {
  const asin = c.req.param('asin').trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(asin)) {
    return c.json({ error: 'Invalid ASIN' }, 400);
  }
  const cache = caches.default;
  const origin = new URL(c.req.url).origin;
  const cacheKey = new Request(`${origin}/api/metadata/asin/${asin}`, { method: 'GET' });
  const hit = await cache.match(cacheKey);
  if (hit) {
    return new Response(hit.body, { status: hit.status, headers: new Headers(hit.headers) });
  }

  const upstream = await fetch(`https://api.audnex.us/books/${asin}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(7000)
  }).catch(() => null);
  if (!upstream || !upstream.ok) {
    return c.json({ error: 'Metadata not found' }, 404);
  }
  const upstreamLen = Number(upstream.headers.get('Content-Length') || '0');
  if (Number.isFinite(upstreamLen) && upstreamLen > MAX_JSON_BODY_BYTES) {
    await upstream.body?.cancel().catch(() => {});
    return c.json({ error: 'Upstream metadata too large' }, 502);
  }
  const rawRes = await readStreamTextLimited(upstream.body, MAX_JSON_BODY_BYTES);
  if (!rawRes.ok) {
    return c.json({ error: rawRes.tooLarge ? 'Upstream metadata too large' : 'Invalid upstream metadata' }, 502);
  }
  let data: unknown;
  try {
    data = JSON.parse(rawRes.text);
  } catch {
    return c.json({ error: 'Invalid upstream metadata' }, 502);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return c.json({ error: 'Invalid upstream metadata' }, 502);
  }
  const res = c.json({ source: 'audnexus', book: data });
  res.headers.set('Cache-Control', 'public, max-age=86400');
  c.executionCtx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
});

app.get('/api/metadata/search', async (c) => {
  const title = (c.req.query('title') || '').trim().slice(0, 140);
  const author = (c.req.query('author') || '').trim().slice(0, 100);
  if (!title) return c.json({ error: 'Missing title' }, 400);

  const params = new URLSearchParams({ title: title.toLowerCase(), limit: '3' });
  if (author) params.set('author', author.toLowerCase());

  const cache = caches.default;
  const origin = new URL(c.req.url).origin;
  const cacheKey = new Request(`${origin}/api/metadata/search?${params.toString()}`, { method: 'GET' });
  const hit = await cache.match(cacheKey);
  if (hit) {
    return new Response(hit.body, { status: hit.status, headers: new Headers(hit.headers) });
  }

  const upstream = await fetch(`https://openlibrary.org/search.json?${params.toString()}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(7000)
  }).catch(() => null);
  if (!upstream || !upstream.ok) {
    return c.json({ source: 'openlibrary', docs: [] });
  }
  const upstreamLen = Number(upstream.headers.get('Content-Length') || '0');
  if (Number.isFinite(upstreamLen) && upstreamLen > MAX_JSON_BODY_BYTES) {
    await upstream.body?.cancel().catch(() => {});
    return c.json({ error: 'Upstream metadata too large' }, 502);
  }
  const rawRes = await readStreamTextLimited(upstream.body, MAX_JSON_BODY_BYTES);
  if (!rawRes.ok) {
    return c.json({ error: rawRes.tooLarge ? 'Upstream metadata too large' : 'Invalid upstream metadata' }, 502);
  }
  let body: {
    docs?: Array<{ title?: string; author_name?: string[]; first_publish_year?: number; cover_i?: number; subject?: string[]; key?: string }>;
  };
  try {
    const parsed = JSON.parse(rawRes.text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return c.json({ error: 'Invalid upstream metadata' }, 502);
    }
    body = parsed as typeof body;
  } catch {
    return c.json({ error: 'Invalid upstream metadata' }, 502);
  }
  const docs = (body.docs || []).slice(0, 3).map((d) => ({
    title: d.title,
    author: d.author_name?.[0],
    publishYear: d.first_publish_year,
    coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : undefined,
    subjects: d.subject?.slice(0, 6),
    workKey: d.key
  }));
  const res = c.json({ source: 'openlibrary', docs });
  res.headers.set('Cache-Control', 'public, max-age=86400');
  c.executionCtx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
});

// Require valid Bearer Personal Sync Passkey on all /v1/* endpoints.
// Verify the Bearer token FIRST so legitimate users behind shared NAT/CGNAT are never locked out
// by an attacker flooding bad tokens; only failed auth attempts increment/enforce the IP 429 bucket.
app.use('/v1/*', async (c, next) => {
  const configured = c.env.SYNC_PASSKEY?.trim();
  if (!configured) {
    return c.json({ error: 'Sync passkey is not configured on Worker' }, 503);
  }
  const authHeader = c.req.header('Authorization') || '';
  const candidate = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  if (candidate && (await timingSafeEqualText(candidate, configured))) {
    c.set('userId', c.env.DEFAULT_OWNER_ID?.trim() || 'owner_suraj');
    await next();
    return;
  }
  const ipKey = `v1authfail:${clientIp(c)}`;
  const lim = checkRateLimit(ipKey, 20, 60_000);
  if (!lim.ok) {
    c.header('Retry-After', String(lim.retryAfterSec));
    return c.json({ error: 'Too many authentication attempts' }, 429);
  }
  return c.json({ error: 'Unauthorized' }, 401);
});

app.post('/v1/auth/verify', (c) => {
  return c.json({ ok: true, userId: c.get('userId') });
});

const progressSchema = z.object({
  sourceKind: z.enum(['cloud', 'local']).default('cloud'),
  fileFingerprint: z.string().max(128).optional().nullable(),
  chapterIndex: z.number().int().min(0).max(5000),
  positionMs: z.number().int().min(0).max(MAX_MS_VALUE),
  durationMs: z.number().int().min(0).max(MAX_MS_VALUE),
  totalChapters: z.number().int().min(0).max(5000).default(0),
  status: z.enum(['new', 'started', 'finished']).default('started'),
  manualStatus: z.enum(['new', 'started', 'finished']).optional().nullable(),
  activeAudioLang: z.enum(['hi', 'en']).optional().nullable(),
  playbackSpeed: z.number().min(0.5).max(3.0).default(1.0),
  updatedAt: isoDateSchema
});

app.get('/v1/progress', async (c) => {
  const userId = c.get('userId');
  const { results } = await c.env.DB.prepare(
    `SELECT book_id AS bookId, source_kind AS sourceKind, file_fingerprint AS fileFingerprint,
            chapter_index AS chapterIndex, position_ms AS positionMs, duration_ms AS durationMs,
            total_chapters AS totalChapters, status, manual_status AS manualStatus,
            active_audio_lang AS activeAudioLang, playback_speed AS playbackSpeed, updated_at AS updatedAt
     FROM book_progress WHERE user_id = ? ORDER BY updated_at DESC`
  )
    .bind(userId)
    .all();
  return c.json({ progress: results });
});

app.put('/v1/progress/:bookId', async (c) => {
  const userId = c.get('userId');
  const bookId = c.req.param('bookId').trim();
  if (!isValidBookId(bookId)) {
    return c.json({ error: 'Invalid bookId' }, 400);
  }

  const bodyRes = await readJsonLimited(c);
  if (!bodyRes.ok) return c.json({ error: bodyRes.error }, bodyRes.status);
  const parsed = progressSchema.safeParse(bodyRes.data);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
  }
  const p = parsed.data;

  const result = await c.env.DB.prepare(
    `INSERT INTO book_progress (user_id, book_id, source_kind, file_fingerprint, chapter_index, position_ms, duration_ms, total_chapters, status, manual_status, active_audio_lang, playback_speed, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, book_id) DO UPDATE SET
       source_kind = excluded.source_kind,
       file_fingerprint = COALESCE(excluded.file_fingerprint, book_progress.file_fingerprint),
       chapter_index = excluded.chapter_index,
       position_ms = excluded.position_ms,
       duration_ms = excluded.duration_ms,
       total_chapters = excluded.total_chapters,
       status = excluded.status,
       manual_status = excluded.manual_status,
       active_audio_lang = COALESCE(excluded.active_audio_lang, book_progress.active_audio_lang),
       playback_speed = excluded.playback_speed,
       updated_at = excluded.updated_at
     WHERE excluded.updated_at > book_progress.updated_at
        OR (excluded.updated_at = book_progress.updated_at
            AND (excluded.chapter_index > book_progress.chapter_index
                 OR (excluded.chapter_index = book_progress.chapter_index
                     AND excluded.position_ms >= book_progress.position_ms)))`
  )
    .bind(
      userId,
      bookId,
      p.sourceKind,
      p.fileFingerprint ?? null,
      p.chapterIndex,
      p.positionMs,
      p.durationMs,
      p.totalChapters,
      p.status,
      p.manualStatus ?? null,
      p.activeAudioLang ?? null,
      p.playbackSpeed,
      clampServerTimestamp(p.updatedAt)
    )
    .run();

  const changes = Number((result as { meta?: { changes?: number } }).meta?.changes ?? 1);
  if (changes === 0) {
    return c.json({ ok: true, applied: false, reason: 'stale_write' });
  }
  return c.json({ ok: true, applied: true, bookId });
});

const bookmarkSchema = z.object({
  id: z.string().min(1).max(128),
  chapterIndex: z.number().int().min(0).max(5000),
  positionMs: z.number().int().min(0).max(MAX_MS_VALUE),
  fileName: z.string().max(260).optional().nullable(),
  label: z.string().min(1).max(160),
  note: z.string().max(2000).default(''),
  quoteText: z.string().max(4000).optional().nullable(),
  createdAt: isoDateSchema,
  updatedAt: isoDateSchema.optional(),
  deletedAt: isoDateSchema.nullable().optional()
});

const characterSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  roleNote: z.string().max(1000).default(''),
  firstHeardChapterIndex: z.number().int().min(0).max(5000).optional().nullable(),
  firstHeardMs: z.number().int().min(0).max(MAX_MS_VALUE).optional().nullable(),
  seriesTag: z.string().max(120).optional().nullable(),
  updatedAt: isoDateSchema,
  deletedAt: isoDateSchema.nullable().optional()
});

const sessionSchema = z.object({
  id: z.string().min(1).max(128),
  bookId: z.string().min(1).max(200),
  dayIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  listenedMs: z.number().int().min(0).max(MAX_MS_VALUE),
  savedBySpeedMs: z.number().int().min(0).max(MAX_MS_VALUE).default(0),
  savedBySilenceMs: z.number().int().min(0).max(MAX_MS_VALUE).default(0),
  updatedAt: isoDateSchema
});

app.get('/v1/annotations', async (c) => {
  const userId = c.get('userId');
  const [bm, ch] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, book_id AS bookId, chapter_index AS chapterIndex, file_name AS fileName,
              position_ms AS positionMs, label, note, quote_text AS quoteText,
              created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt
       FROM bookmarks WHERE user_id = ? ORDER BY updated_at DESC LIMIT 5000`
    )
      .bind(userId)
      .all(),
    c.env.DB.prepare(
      `SELECT id, book_id AS bookId, name, role_note AS roleNote,
              first_heard_chapter_index AS firstHeardChapterIndex, first_heard_ms AS firstHeardMs,
              series_tag AS seriesTag, updated_at AS updatedAt, deleted_at AS deletedAt
       FROM characters WHERE user_id = ? ORDER BY updated_at DESC LIMIT 5000`
    )
      .bind(userId)
      .all()
  ]);
  return c.json({ bookmarks: bm.results, characters: ch.results });
});

app.get('/v1/annotations/:bookId', async (c) => {
  const userId = c.get('userId');
  const bookId = c.req.param('bookId').trim();
  if (!isValidBookId(bookId)) return c.json({ error: 'Invalid bookId' }, 400);
  const [bm, ch] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, book_id AS bookId, chapter_index AS chapterIndex, file_name AS fileName,
              position_ms AS positionMs, label, note, quote_text AS quoteText,
              created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt
       FROM bookmarks WHERE user_id = ? AND book_id = ? ORDER BY chapter_index ASC, position_ms ASC`
    )
      .bind(userId, bookId)
      .all(),
    c.env.DB.prepare(
      `SELECT id, book_id AS bookId, name, role_note AS roleNote,
              first_heard_chapter_index AS firstHeardChapterIndex, first_heard_ms AS firstHeardMs,
              series_tag AS seriesTag, updated_at AS updatedAt, deleted_at AS deletedAt
       FROM characters WHERE user_id = ? AND book_id = ? ORDER BY name ASC`
    )
      .bind(userId, bookId)
      .all()
  ]);
  return c.json({ bookmarks: bm.results, characters: ch.results });
});

app.put('/v1/annotations/:bookId', async (c) => {
  const userId = c.get('userId');
  const bookId = c.req.param('bookId').trim();
  if (!isValidBookId(bookId)) return c.json({ error: 'Invalid bookId' }, 400);

  const bodyRes = await readJsonLimited(c);
  if (!bodyRes.ok) return c.json({ error: bodyRes.error }, bodyRes.status);
  const bodySchema = z.object({
    bookmarks: z.array(bookmarkSchema).max(500).default([]),
    characters: z.array(characterSchema).max(500).default([])
  });
  const parsed = bodySchema.safeParse(bodyRes.data);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
  }

  const bmStmts: D1PreparedStatement[] = [];
  const chStmts: D1PreparedStatement[] = [];
  for (const b of parsed.data.bookmarks) {
    const bmUpdatedAt = maxIsoTimestamp(b.updatedAt, b.deletedAt, b.createdAt);
    bmStmts.push(
      c.env.DB.prepare(
        `INSERT INTO bookmarks (id, user_id, book_id, chapter_index, file_name, position_ms, label, note, quote_text, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           chapter_index = excluded.chapter_index,
           file_name = excluded.file_name,
           position_ms = excluded.position_ms,
           label = excluded.label,
           note = excluded.note,
           quote_text = excluded.quote_text,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at
         WHERE bookmarks.user_id = excluded.user_id
           AND bookmarks.book_id = excluded.book_id
           AND (
             MAX(COALESCE(bookmarks.updated_at, ''), COALESCE(bookmarks.deleted_at, ''), COALESCE(bookmarks.created_at, '')) < excluded.updated_at
             OR (
               MAX(COALESCE(bookmarks.updated_at, ''), COALESCE(bookmarks.deleted_at, ''), COALESCE(bookmarks.created_at, '')) = excluded.updated_at
               AND (excluded.deleted_at IS NOT NULL OR bookmarks.deleted_at IS NULL)
             )
           )`
      ).bind(
        b.id,
        userId,
        bookId,
        b.chapterIndex,
        b.fileName ?? null,
        b.positionMs,
        b.label,
        b.note,
        b.quoteText ?? null,
        normalizeUtcIso(b.createdAt) ?? bmUpdatedAt,
        bmUpdatedAt,
        normalizeUtcIso(b.deletedAt)
      )
    );
  }
  for (const ch of parsed.data.characters) {
    const chUpdatedAt = maxIsoTimestamp(ch.updatedAt, ch.deletedAt);
    chStmts.push(
      c.env.DB.prepare(
        `INSERT INTO characters (id, user_id, book_id, name, role_note, first_heard_chapter_index, first_heard_ms, series_tag, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           role_note = excluded.role_note,
           first_heard_chapter_index = excluded.first_heard_chapter_index,
           first_heard_ms = excluded.first_heard_ms,
           series_tag = excluded.series_tag,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at
         WHERE characters.user_id = excluded.user_id
           AND characters.book_id = excluded.book_id
           AND (
             MAX(COALESCE(characters.updated_at, ''), COALESCE(characters.deleted_at, '')) < excluded.updated_at
             OR (
               MAX(COALESCE(characters.updated_at, ''), COALESCE(characters.deleted_at, '')) = excluded.updated_at
               AND (excluded.deleted_at IS NOT NULL OR characters.deleted_at IS NULL)
             )
           )`
      ).bind(
        ch.id,
        userId,
        bookId,
        ch.name,
        ch.roleNote,
        ch.firstHeardChapterIndex ?? null,
        ch.firstHeardMs ?? null,
        ch.seriesTag ?? null,
        chUpdatedAt,
        normalizeUtcIso(ch.deletedAt)
      )
    );
  }
  let savedBookmarks = 0;
  let savedCharacters = 0;
  if (bmStmts.length) savedBookmarks = await runBatchChunked(c.env.DB, bmStmts);
  if (chStmts.length) savedCharacters = await runBatchChunked(c.env.DB, chStmts);
  return c.json({ ok: true, savedBookmarks, savedCharacters });
});

app.get('/v1/sessions', async (c) => {
  const userId = c.get('userId');
  const { results } = await c.env.DB.prepare(
    `SELECT id, book_id AS bookId, day_iso AS dayIso, listened_ms AS listenedMs,
            saved_by_speed_ms AS savedBySpeedMs, saved_by_silence_ms AS savedBySilenceMs, updated_at AS updatedAt
     FROM listening_sessions WHERE user_id = ? ORDER BY day_iso DESC LIMIT ${MAX_SESSIONS_LIMIT + 1}`
  )
    .bind(userId)
    .all();
  const truncated = results.length > MAX_SESSIONS_LIMIT;
  return c.json({ sessions: truncated ? results.slice(0, MAX_SESSIONS_LIMIT) : results, truncated });
});

app.put('/v1/sessions', async (c) => {
  const userId = c.get('userId');
  const bodyRes = await readJsonLimited(c);
  if (!bodyRes.ok) return c.json({ error: bodyRes.error }, bodyRes.status);
  const parsed = z.object({ sessions: z.array(sessionSchema).max(500) }).safeParse(bodyRes.data);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
  }
  const stmts = parsed.data.sessions.map((s) =>
    c.env.DB.prepare(
      `INSERT INTO listening_sessions (id, user_id, book_id, day_iso, listened_ms, saved_by_speed_ms, saved_by_silence_ms, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         listened_ms = MAX(listening_sessions.listened_ms, excluded.listened_ms),
         saved_by_speed_ms = MAX(listening_sessions.saved_by_speed_ms, excluded.saved_by_speed_ms),
         saved_by_silence_ms = MAX(listening_sessions.saved_by_silence_ms, excluded.saved_by_silence_ms),
         updated_at = excluded.updated_at
       WHERE listening_sessions.user_id = excluded.user_id AND listening_sessions.book_id = excluded.book_id AND listening_sessions.updated_at <= excluded.updated_at`
    ).bind(s.id, userId, s.bookId, s.dayIso, s.listenedMs, s.savedBySpeedMs, s.savedBySilenceMs, clampServerTimestamp(s.updatedAt))
  );
  if (stmts.length) await runBatchChunked(c.env.DB, stmts);
  return c.json({ ok: true, savedSessions: stmts.length });
});

app.get('/v1/backup', async (c) => {
  const userId = c.get('userId');
  const limitPlusOne = MAX_BACKUP_ROWS + 1;
  const [progress, bookmarks, characters, sessions] = await Promise.all([
    c.env.DB.prepare(
      `SELECT book_id AS bookId, source_kind AS sourceKind, file_fingerprint AS fileFingerprint,
              chapter_index AS chapterIndex, position_ms AS positionMs, duration_ms AS durationMs,
              total_chapters AS totalChapters, status, manual_status AS manualStatus,
              active_audio_lang AS activeAudioLang, playback_speed AS playbackSpeed, updated_at AS updatedAt
       FROM book_progress WHERE user_id = ? ORDER BY updated_at DESC LIMIT ${limitPlusOne}`
    )
      .bind(userId)
      .all(),
    c.env.DB.prepare(
      `SELECT id, book_id AS bookId, chapter_index AS chapterIndex, file_name AS fileName,
              position_ms AS positionMs, label, note, quote_text AS quoteText,
              created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt
       FROM bookmarks WHERE user_id = ? ORDER BY COALESCE(updated_at, created_at) DESC LIMIT ${limitPlusOne}`
    )
      .bind(userId)
      .all(),
    c.env.DB.prepare(
      `SELECT id, book_id AS bookId, name, role_note AS roleNote,
              first_heard_chapter_index AS firstHeardChapterIndex, first_heard_ms AS firstHeardMs,
              series_tag AS seriesTag, updated_at AS updatedAt, deleted_at AS deletedAt
       FROM characters WHERE user_id = ? ORDER BY updated_at DESC LIMIT ${limitPlusOne}`
    )
      .bind(userId)
      .all(),
    c.env.DB.prepare(
      `SELECT id, book_id AS bookId, day_iso AS dayIso, listened_ms AS listenedMs,
              saved_by_speed_ms AS savedBySpeedMs, saved_by_silence_ms AS savedBySilenceMs, updated_at AS updatedAt
       FROM listening_sessions WHERE user_id = ? ORDER BY day_iso DESC LIMIT ${limitPlusOne}`
    )
      .bind(userId)
      .all()
  ]);

  const truncated =
    progress.results.length > MAX_BACKUP_ROWS ||
    bookmarks.results.length > MAX_BACKUP_ROWS ||
    characters.results.length > MAX_BACKUP_ROWS ||
    sessions.results.length > MAX_BACKUP_ROWS;

  return c.json({
    schemaVersion: 3,
    exportedAt: new Date().toISOString(),
    truncated,
    progress: progress.results.slice(0, MAX_BACKUP_ROWS),
    bookmarks: bookmarks.results.slice(0, MAX_BACKUP_ROWS),
    characters: characters.results.slice(0, MAX_BACKUP_ROWS),
    listeningSessions: sessions.results.slice(0, MAX_BACKUP_ROWS),
    settings: {}
  });
});

// Optional streaming Range proxy strictly allowlisted to known direct-audio hosts (prevents SSRF)
const ALLOWED_PROXY_HOSTS = [
  'raw.githack.com',
  'rawcdn.githack.com',
  'cdn.jsdelivr.net',
  'maniashi.github.io',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'archive.org'
];

function isAllowedProxyHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (ALLOWED_PROXY_HOSTS.includes(h)) return true;
  if (h.endsWith('.archive.org')) return true;
  return false;
}

function isAllowedAudioMime(rawMime: string | null): boolean {
  if (!rawMime) return false;
  const m = rawMime.toLowerCase().split(';')[0].trim();
  return m.startsWith('audio/') || m === 'application/ogg' || m === 'application/octet-stream';
}

app.get('/v1/proxy', async (c) => {
  const rl = checkRateLimit(`proxy:${clientIp(c)}`, 120, 60_000);
  if (!rl.ok) return c.json({ error: 'Rate limit exceeded' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
  const targetRaw = c.req.query('url');
  if (!targetRaw) return c.json({ error: 'Missing url parameter' }, 400);

  let target: URL;
  try {
    target = new URL(targetRaw);
  } catch {
    return c.json({ error: 'Invalid URL' }, 400);
  }
  if (
    target.protocol !== 'https:' ||
    target.port !== '' ||
    target.username ||
    target.password ||
    !isAllowedProxyHost(target.hostname)
  ) {
    return c.json({ error: 'Forbidden proxy target' }, 403);
  }

  const forwarded = new Headers();
  for (const h of ['range', 'if-range', 'if-none-match', 'if-modified-since', 'accept']) {
    const val = c.req.header(h);
    if (val) forwarded.set(h, val);
  }

  const upstream = await fetch(target.toString(), {
    headers: forwarded,
    redirect: 'manual',
    signal: AbortSignal.timeout(15000)
  });

  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel().catch(() => {});
    return c.json({ error: 'Upstream redirect blocked' }, 502);
  }
  const ct = upstream.headers.get('content-type');
  if (upstream.ok && !isAllowedAudioMime(ct)) {
    await upstream.body?.cancel().catch(() => {});
    return c.json({ error: 'Disallowed upstream content type' }, 502);
  }

  const outHeaders = new Headers();
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'cache-control']) {
    const val = upstream.headers.get(h);
    if (val) outHeaders.set(h, val);
  }
  outHeaders.set('X-Content-Type-Options', 'nosniff');

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders
  });
});

app.onError((err, c) => {
  console.error(JSON.stringify({ level: 'error', msg: err.message, path: c.req.path }));
  return c.json({ error: 'Internal Server Error' }, 500);
});

export default app;

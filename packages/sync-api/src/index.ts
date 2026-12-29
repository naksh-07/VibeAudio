import { Hono } from 'hono';
import { z } from 'zod';

interface Env {
  DB: D1Database;
  SYNC_PASSKEY?: string;
  ALLOWED_ORIGINS?: string;
  DEFAULT_OWNER_ID?: string;
}

type Variables = {
  userId: string;
};

const app = new Hono<{ Bindings: Env; Variables: Variables }>();

const DEFAULT_ORIGINS = [
  'https://vibeaudio-d6a.pages.dev',
  'https://vibeaudio.pages.dev',
  'capacitor://localhost',
  'https://localhost',
  'http://localhost'
];

const DEV_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?$/;

function resolveCorsOrigin(originHeader: string | undefined, env: Env): string {
  const configured = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowlist = configured.length ? configured : DEFAULT_ORIGINS;

  if (!originHeader) return allowlist[0];
  if (allowlist.includes(originHeader) || DEV_ORIGIN_RE.test(originHeader)) {
    return originHeader;
  }
  return allowlist[0];
}

function corsHeadersFor(originHeader: string | undefined, env: Env): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': resolveCorsOrigin(originHeader, env),
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range, X-Client-Version',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, ETag',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  };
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
  for (const [k, v] of Object.entries(headers)) {
    c.res.headers.set(k, v);
  }
});

app.get('/health', (c) => {
  return c.json({ ok: true, service: 'vibeaudio-sync-api', version: '2.1.0' });
});

/** Edge-cached public metadata enrichment (Audnexus by ASIN + OpenLibrary search fallback, 24h TTL). */
app.get('/api/metadata/asin/:asin', async (c) => {
  const asin = c.req.param('asin').trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(asin)) {
    return c.json({ error: 'Invalid ASIN' }, 400);
  }
  const cache = caches.default;
  const cacheKey = new Request(c.req.url, { method: 'GET' });
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const upstream = await fetch(`https://api.audnex.us/books/${asin}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(7000)
  }).catch(() => null);
  if (!upstream || !upstream.ok) {
    return c.json({ error: 'Metadata not found' }, 404);
  }
  const data = await upstream.json();
  const res = c.json({ source: 'audnexus', book: data });
  res.headers.set('Cache-Control', 'public, max-age=86400');
  c.executionCtx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
});

app.get('/api/metadata/search', async (c) => {
  const title = (c.req.query('title') || '').trim().slice(0, 140);
  const author = (c.req.query('author') || '').trim().slice(0, 100);
  if (!title) return c.json({ error: 'Missing title' }, 400);

  const cache = caches.default;
  const cacheKey = new Request(c.req.url, { method: 'GET' });
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const params = new URLSearchParams({ title, limit: '3' });
  if (author) params.set('author', author);
  const upstream = await fetch(`https://openlibrary.org/search.json?${params.toString()}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(7000)
  }).catch(() => null);
  if (!upstream || !upstream.ok) {
    return c.json({ source: 'openlibrary', docs: [] });
  }
  const body = (await upstream.json()) as {
    docs?: Array<{ title?: string; author_name?: string[]; first_publish_year?: number; cover_i?: number; subject?: string[]; key?: string }>;
  };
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

// Require valid Bearer Personal Sync Passkey on all /v1/* endpoints
app.use('/v1/*', async (c, next) => {
  const configured = c.env.SYNC_PASSKEY?.trim();
  if (!configured) {
    return c.json({ error: 'Sync passkey is not configured on Worker' }, 503);
  }
  const authHeader = c.req.header('Authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  const candidate = authHeader.slice(7).trim();
  if (!candidate || !(await timingSafeEqualText(candidate, configured))) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  c.set('userId', c.env.DEFAULT_OWNER_ID?.trim() || 'owner_suraj');
  await next();
});

app.post('/v1/auth/verify', (c) => {
  return c.json({ ok: true, userId: c.get('userId') });
});

const progressSchema = z.object({
  sourceKind: z.enum(['cloud', 'local']).default('cloud'),
  chapterIndex: z.number().int().min(0).max(5000),
  positionMs: z.number().int().min(0),
  durationMs: z.number().int().min(0),
  totalChapters: z.number().int().min(0).max(5000).default(0),
  status: z.enum(['new', 'started', 'finished']).default('started'),
  playbackSpeed: z.number().min(0.5).max(3.0).default(1.0),
  updatedAt: z.string().datetime()
});

app.get('/v1/progress', async (c) => {
  const userId = c.get('userId');
  const { results } = await c.env.DB.prepare(
    `SELECT book_id AS bookId, source_kind AS sourceKind, chapter_index AS chapterIndex,
            position_ms AS positionMs, duration_ms AS durationMs, total_chapters AS totalChapters,
            status, playback_speed AS playbackSpeed, updated_at AS updatedAt
     FROM book_progress WHERE user_id = ? ORDER BY updated_at DESC`
  )
    .bind(userId)
    .all();
  return c.json({ progress: results });
});

app.put('/v1/progress/:bookId', async (c) => {
  const userId = c.get('userId');
  const bookId = c.req.param('bookId').trim();
  if (!bookId || bookId.length > 200) {
    return c.json({ error: 'Invalid bookId' }, 400);
  }

  const parsed = progressSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
  }
  const p = parsed.data;

  // LWW guard: never overwrite a newer timestamp with an older offline write
  const existing = await c.env.DB.prepare(
    `SELECT updated_at AS updatedAt FROM book_progress WHERE user_id = ? AND book_id = ?`
  )
    .bind(userId, bookId)
    .first<{ updatedAt: string }>();

  if (existing && Date.parse(existing.updatedAt) > Date.parse(p.updatedAt)) {
    return c.json({ ok: true, applied: false, reason: 'stale_write', serverUpdatedAt: existing.updatedAt });
  }

  await c.env.DB.prepare(
    `INSERT INTO book_progress (user_id, book_id, source_kind, chapter_index, position_ms, duration_ms, total_chapters, status, playback_speed, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, book_id) DO UPDATE SET
       source_kind = excluded.source_kind,
       chapter_index = excluded.chapter_index,
       position_ms = excluded.position_ms,
       duration_ms = excluded.duration_ms,
       total_chapters = excluded.total_chapters,
       status = excluded.status,
       playback_speed = excluded.playback_speed,
       updated_at = excluded.updated_at`
  )
    .bind(
      userId,
      bookId,
      p.sourceKind,
      p.chapterIndex,
      p.positionMs,
      p.durationMs,
      p.totalChapters,
      p.status,
      p.playbackSpeed,
      p.updatedAt
    )
    .run();

  return c.json({ ok: true, applied: true, bookId });
});

const bookmarkSchema = z.object({
  id: z.string().min(1).max(128),
  chapterIndex: z.number().int().min(0),
  positionMs: z.number().int().min(0),
  label: z.string().min(1).max(120),
  note: z.string().max(2000).default(''),
  createdAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable().optional()
});

const characterSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  roleNote: z.string().max(1000).default(''),
  updatedAt: z.string().datetime()
});

app.get('/v1/annotations/:bookId', async (c) => {
  const userId = c.get('userId');
  const bookId = c.req.param('bookId').trim();
  const [bm, ch] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, book_id AS bookId, chapter_index AS chapterIndex, position_ms AS positionMs,
              label, note, created_at AS createdAt, deleted_at AS deletedAt
       FROM bookmarks WHERE user_id = ? AND book_id = ? ORDER BY chapter_index ASC, position_ms ASC`
    )
      .bind(userId, bookId)
      .all(),
    c.env.DB.prepare(
      `SELECT id, book_id AS bookId, name, role_note AS roleNote, updated_at AS updatedAt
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
  const bodySchema = z.object({
    bookmarks: z.array(bookmarkSchema).default([]),
    characters: z.array(characterSchema).default([])
  });
  const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
  }

  const stmts: D1PreparedStatement[] = [];
  for (const b of parsed.data.bookmarks) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO bookmarks (id, user_id, book_id, chapter_index, position_ms, label, note, created_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           label = excluded.label,
           note = excluded.note,
           deleted_at = excluded.deleted_at`
      ).bind(b.id, userId, bookId, b.chapterIndex, b.positionMs, b.label, b.note, b.createdAt, b.deletedAt ?? null)
    );
  }
  for (const ch of parsed.data.characters) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO characters (id, user_id, book_id, name, role_note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           role_note = excluded.role_note,
           updated_at = excluded.updated_at`
      ).bind(ch.id, userId, bookId, ch.name, ch.roleNote, ch.updatedAt)
    );
  }
  if (stmts.length) {
    await c.env.DB.batch(stmts);
  }
  return c.json({ ok: true, savedBookmarks: parsed.data.bookmarks.length, savedCharacters: parsed.data.characters.length });
});

app.get('/v1/backup', async (c) => {
  const userId = c.get('userId');
  const [progress, bookmarks, characters, sessions] = await Promise.all([
    c.env.DB.prepare(
      `SELECT book_id AS bookId, source_kind AS sourceKind, chapter_index AS chapterIndex,
              position_ms AS positionMs, duration_ms AS durationMs, total_chapters AS totalChapters,
              status, playback_speed AS playbackSpeed, updated_at AS updatedAt
       FROM book_progress WHERE user_id = ?`
    )
      .bind(userId)
      .all(),
    c.env.DB.prepare(
      `SELECT id, book_id AS bookId, chapter_index AS chapterIndex, position_ms AS positionMs,
              label, note, created_at AS createdAt, deleted_at AS deletedAt
       FROM bookmarks WHERE user_id = ?`
    )
      .bind(userId)
      .all(),
    c.env.DB.prepare(
      `SELECT id, book_id AS bookId, name, role_note AS roleNote, updated_at AS updatedAt
       FROM characters WHERE user_id = ?`
    )
      .bind(userId)
      .all(),
    c.env.DB.prepare(
      `SELECT id, book_id AS bookId, day_iso AS dayIso, listened_ms AS listenedMs, updated_at AS updatedAt
       FROM listening_sessions WHERE user_id = ?`
    )
      .bind(userId)
      .all()
  ]);

  return c.json({
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    progress: progress.results,
    bookmarks: bookmarks.results,
    characters: characters.results,
    listeningSessions: sessions.results,
    settings: {}
  });
});

// Optional streaming Range proxy strictly allowlisted to known direct-audio hosts (prevents SSRF)
const ALLOWED_PROXY_HOSTS = [
  'raw.githack.com',
  'rawcdn.githack.com',
  'cdn.jsdelivr.net',
  'maniashi.github.io',
  'github.com',
  'archive.org',
  'audio-proxy.namrawanshi96.workers.dev'
];

function isAllowedProxyHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (ALLOWED_PROXY_HOSTS.includes(h)) return true;
  if (h.endsWith('.archive.org')) return true;
  if (h.endsWith('.r2.cloudflarestorage.com')) return true;
  return false;
}

app.get('/v1/proxy', async (c) => {
  const targetRaw = c.req.query('url');
  if (!targetRaw) return c.json({ error: 'Missing url parameter' }, 400);

  let target: URL;
  try {
    target = new URL(targetRaw);
  } catch {
    return c.json({ error: 'Invalid URL' }, 400);
  }
  if (target.protocol !== 'https:' || target.username || target.password || !isAllowedProxyHost(target.hostname)) {
    return c.json({ error: 'Forbidden proxy target' }, 403);
  }

  const forwarded = new Headers();
  for (const h of ['range', 'if-range', 'if-none-match', 'if-modified-since', 'accept']) {
    const val = c.req.header(h);
    if (val) forwarded.set(h, val);
  }

  const upstream = await fetch(target.toString(), {
    headers: forwarded,
    redirect: 'manual'
  });

  const outHeaders = new Headers();
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'cache-control']) {
    const val = upstream.headers.get(h);
    if (val) outHeaders.set(h, val);
  }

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

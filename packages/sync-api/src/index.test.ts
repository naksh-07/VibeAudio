import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import app from './index.js';

function createFakeD1() {
  const progress = new Map<string, Record<string, unknown>>();
  const bookmarks = new Map<string, Record<string, unknown>>();
  const characters = new Map<string, Record<string, unknown>>();
  const sessions = new Map<string, Record<string, unknown>>();

  const makeStmt = (sql: string, params: unknown[] = []) => ({
    bind(...args: unknown[]) {
      return makeStmt(sql, args);
    },
    async first<T>() {
      if (sql.includes('FROM book_progress')) {
        const key = `${params[0]}:${params[1]}`;
        return (progress.get(key) as T | undefined) ?? null;
      }
      return null;
    },
    async all() {
      if (sql.includes('FROM book_progress')) {
        return {
          results: [...progress.values()].filter((r) => r.userId === params[0])
        };
      }
      if (sql.includes('FROM bookmarks')) {
        return {
          results: [...bookmarks.values()].filter((r) => r.userId === params[0] && (params[1] === undefined || r.bookId === params[1]))
        };
      }
      if (sql.includes('FROM characters')) {
        return {
          results: [...characters.values()].filter((r) => r.userId === params[0] && (params[1] === undefined || r.bookId === params[1]))
        };
      }
      if (sql.includes('FROM listening_sessions')) {
        return {
          results: [...sessions.values()].filter((r) => r.userId === params[0])
        };
      }
      return { results: [] };
    },
    async run() {
      if (sql.includes('INSERT INTO book_progress')) {
        const [userId, bookId, sourceKind, fileFingerprint, chapterIndex, positionMs, durationMs, totalChapters, status, manualStatus, activeAudioLang, playbackSpeed, updatedAt] = params;
        const key = `${userId}:${bookId}`;
        const existing = progress.get(key);
        if (existing) {
          const exTs = String(existing.updatedAt);
          const inTs = String(updatedAt);
          const stale =
            inTs < exTs ||
            (inTs === exTs &&
              (Number(chapterIndex) < Number(existing.chapterIndex) ||
                (Number(chapterIndex) === Number(existing.chapterIndex) && Number(positionMs) < Number(existing.positionMs))));
          if (stale) return { success: true, meta: { changes: 0 } };
        }
        progress.set(key, {
          userId, bookId, sourceKind, fileFingerprint, chapterIndex, positionMs, durationMs, totalChapters, status, manualStatus, activeAudioLang, playbackSpeed, updatedAt
        });
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes('INSERT INTO bookmarks')) {
        const [id, userId, bookId, chapterIndex, fileName, positionMs, label, note, quoteText, createdAt, updatedAt, deletedAt] = params;
        const existing = bookmarks.get(String(id));
        if (existing) {
          if (existing.userId !== userId || existing.bookId !== bookId) return { success: true };
          if (String(existing.updatedAt || existing.createdAt) > String(updatedAt)) return { success: true };
        }
        bookmarks.set(String(id), { id, userId, bookId, chapterIndex, fileName, positionMs, label, note, quoteText, createdAt, updatedAt, deletedAt });
      }
      if (sql.includes('INSERT INTO characters')) {
        const [id, userId, bookId, name, roleNote, firstHeardChapterIndex, firstHeardMs, seriesTag, updatedAt, deletedAt] = params;
        const existing = characters.get(String(id));
        if (existing && (existing.userId !== userId || existing.bookId !== bookId || String(existing.updatedAt) > String(updatedAt))) {
          return { success: true };
        }
        characters.set(String(id), { id, userId, bookId, name, roleNote, firstHeardChapterIndex, firstHeardMs, seriesTag, updatedAt, deletedAt });
      }
      if (sql.includes('INSERT INTO listening_sessions')) {
        const [id, userId, bookId, dayIso, listenedMs, savedBySpeedMs, savedBySilenceMs, updatedAt] = params;
        sessions.set(String(id), { id, userId, bookId, dayIso, listenedMs, savedBySpeedMs, savedBySilenceMs, updatedAt });
      }
      return { success: true };
    }
  });

  return {
    prepare(sql: string) {
      return makeStmt(sql);
    },
    async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
      for (const s of stmts) await s.run();
      return [];
    },
    _store: { progress, bookmarks, characters, sessions }
  };
}

describe('@vibeaudio/sync-api Worker', () => {
  const originalCaches = (globalThis as { caches?: unknown }).caches;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    const cacheMap = new Map<string, Response>();
    (globalThis as { caches?: unknown }).caches = {
      default: {
        async match(req: Request) {
          const hit = cacheMap.get(req.url);
          if (!hit) return undefined;
          // Simulate Cloudflare immutable cached Response
          const immutable = hit.clone();
          Object.defineProperty(immutable.headers, 'set', {
            value() {
              throw new TypeError("Can't modify immutable headers.");
            }
          });
          return immutable;
        },
        async put(req: Request, res: Response) {
          cacheMap.set(req.url, res.clone());
        }
      }
    };
  });

  afterEach(() => {
    (globalThis as { caches?: unknown }).caches = originalCaches;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('returns health and omits ACAO for disallowed origins in prod', async () => {
    const env = { DB: createFakeD1() as never, SYNC_PASSKEY: 'secret-pass' };
    const res = await app.request('/health', { headers: { Origin: 'https://evil.example' } }, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('fails closed with 503 when SYNC_PASSKEY is absent and 401 on wrong token', async () => {
    const noKeyEnv = { DB: createFakeD1() as never };
    const r503 = await app.request('/v1/progress', {}, noKeyEnv);
    expect(r503.status).toBe(503);

    const env = { DB: createFakeD1() as never, SYNC_PASSKEY: 'correct-pass' };
    const r401 = await app.request('/v1/progress', { headers: { Authorization: 'Bearer wrong' } }, env);
    expect(r401.status).toBe(401);
  });

  it('enforces LWW on progress and preserves manualStatus + fileFingerprint', async () => {
    const db = createFakeD1();
    const env = { DB: db as never, SYNC_PASSKEY: 'pw' };
    const auth = { Authorization: 'Bearer pw', 'Content-Type': 'application/json' };

    const r1 = await app.request(
      '/v1/progress/book-1',
      {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          sourceKind: 'local',
          fileFingerprint: 'fp-abc',
          chapterIndex: 2,
          positionMs: 5000,
          durationMs: 20000,
          totalChapters: 10,
          status: 'finished',
          manualStatus: 'finished',
          playbackSpeed: 1.5,
          updatedAt: '2026-12-29T10:00:00.000Z'
        })
      },
      env
    );
    expect(r1.status).toBe(200);
    expect((await r1.json() as { applied: boolean }).applied).toBe(true);

    const rStale = await app.request(
      '/v1/progress/book-1',
      {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          sourceKind: 'local',
          chapterIndex: 0,
          positionMs: 100,
          durationMs: 20000,
          totalChapters: 10,
          status: 'started',
          playbackSpeed: 1.0,
          updatedAt: '2026-12-28T10:00:00.000Z'
        })
      },
      env
    );
    expect((await rStale.json() as { applied: boolean }).applied).toBe(false);
  });

  it('prevents cross-book bookmark overwrite on ON CONFLICT(id)', async () => {
    const db = createFakeD1();
    const env = { DB: db as never, SYNC_PASSKEY: 'pw' };
    const auth = { Authorization: 'Bearer pw', 'Content-Type': 'application/json' };

    await app.request(
      '/v1/annotations/book-A',
      {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          bookmarks: [{ id: 'bm-1', chapterIndex: 0, positionMs: 1000, label: 'Original', note: '', createdAt: '2026-12-29T01:00:00.000Z' }]
        })
      },
      env
    );

    await app.request(
      '/v1/annotations/book-B',
      {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          bookmarks: [{ id: 'bm-1', chapterIndex: 3, positionMs: 9000, label: 'Spoofed', note: '', createdAt: '2026-12-29T02:00:00.000Z' }]
        })
      },
      env
    );

    const saved = db._store.bookmarks.get('bm-1');
    expect(saved?.bookId).toBe('book-A');
    expect(saved?.label).toBe('Original');
  });

  it('syncs listening sessions via PUT/GET /v1/sessions', async () => {
    const db = createFakeD1();
    const env = { DB: db as never, SYNC_PASSKEY: 'pw' };
    const auth = { Authorization: 'Bearer pw', 'Content-Type': 'application/json' };

    const putRes = await app.request(
      '/v1/sessions',
      {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          sessions: [{ id: 's1', bookId: 'b1', dayIso: '2026-12-29', listenedMs: 60000, savedBySpeedMs: 15000, savedBySilenceMs: 2000, updatedAt: '2026-12-29T10:00:00.000Z' }]
        })
      },
      env
    );
    expect(putRes.status).toBe(200);
    const getRes = await app.request('/v1/sessions', { headers: { Authorization: 'Bearer pw' } }, env);
    const data = (await getRes.json()) as { sessions: Array<{ id: string }> };
    expect(data.sessions).toHaveLength(1);
    expect(data.sessions[0].id).toBe('s1');
  });

  it('blocks SSRF / r2 wildcard / non-default ports on /v1/proxy', async () => {
    const env = { DB: createFakeD1() as never, SYNC_PASSKEY: 'pw' };
    const auth = { Authorization: 'Bearer pw' };

    for (const url of [
      'http://archive.org/file.mp3',
      'https://bucket.r2.cloudflarestorage.com/a.mp3',
      'https://archive.org:8443/a.mp3',
      'https://127.0.0.1/secret'
    ]) {
      const res = await app.request(`/v1/proxy?url=${encodeURIComponent(url)}`, { headers: auth }, env);
      expect(res.status).toBe(403);
    }
  });

  it('returns cached metadata Response without throwing immutable header TypeError', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ docs: [{ title: 'Dune' }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })) as typeof fetch;

    const env = { DB: createFakeD1() as never, SYNC_PASSKEY: 'pw' };
    const execCtx = { waitUntil: (p: Promise<unknown>) => void p, passThroughOnException: () => undefined } as ExecutionContext;
    const req1 = new Request('https://sync.example/api/metadata/search?title=Dune');
    const r1 = await app.fetch(req1, env, execCtx);
    expect(r1.status).toBe(200);

    // Wait one microtask for cache.put
    await new Promise((r) => setTimeout(r, 10));
    const req2 = new Request('https://sync.example/api/metadata/search?title=Dune');
    const r2 = await app.fetch(req2, env, execCtx);
    expect(r2.status).toBe(200);
    expect(r2.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('VA-08: clamps far-future updatedAt timestamps and rate-limits /v1/auth/*', async () => {
    const db = createFakeD1();
    const env = { DB: db as never, SYNC_PASSKEY: 'pw' };
    const auth = { Authorization: 'Bearer pw', 'Content-Type': 'application/json' };

    const putRes = await app.request(
      '/v1/progress/book-skew',
      {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          sourceKind: 'local',
          chapterIndex: 0,
          positionMs: 1000,
          durationMs: 10000,
          totalChapters: 2,
          status: 'started',
          playbackSpeed: 1.0,
          updatedAt: '2035-01-01T00:00:00.000Z'
        })
      },
      env
    );
    expect(putRes.status).toBe(200);
    const saved = [...db._store.progress.values()].find((r) => r.bookId === 'book-skew');
    const savedMs = Date.parse(String(saved?.updatedAt ?? ''));
    expect(Number.isFinite(savedMs)).toBe(true);
    expect(savedMs).toBeLessThanOrEqual(Date.now() + 6 * 60_000);

    let lastStatus = 200;
    for (let i = 0; i < 22; i += 1) {
      const r = await app.request('/v1/auth/verify', { method: 'POST', headers: { Authorization: 'Bearer wrong', 'CF-Connecting-IP': '198.51.100.77' } }, env);
      lastStatus = r.status;
    }
    expect(lastStatus).toBe(429);

    // REG-08: brute-forcing /v1/progress must also hit 429
    let progLastStatus = 200;
    for (let i = 0; i < 22; i += 1) {
      const r = await app.request('/v1/progress', { method: 'GET', headers: { Authorization: 'Bearer wrong', 'CF-Connecting-IP': '198.51.100.88' } }, env);
      progLastStatus = r.status;
    }
    expect(progLastStatus).toBe(429);

    // REG-07: PUT /v1/annotations must clamp year-2099 timestamps
    await app.request(
      '/v1/annotations/book-clamp',
      {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          bookmarks: [{ id: 'bm-clamp', chapterIndex: 0, positionMs: 1000, label: 'Future', note: '', createdAt: '2099-01-01T00:00:00.000Z', updatedAt: '2099-01-01T00:00:00.000Z' }]
        })
      },
      env
    );
    const savedBm = db._store.bookmarks.get('bm-clamp');
    const savedBmMs = Date.parse(String(savedBm?.updatedAt ?? ''));
    expect(Number.isFinite(savedBmMs)).toBe(true);
    expect(savedBmMs).toBeLessThanOrEqual(Date.now() + 6 * 60_000);
  });

  it('REG-03: valid Bearer token stays allowed (200) after 25 bad-token requests from same NAT IP', async () => {
    const db = createFakeD1();
    const env = { DB: db as never, SYNC_PASSKEY: 'real-token' };
    const sharedIp = '203.0.113.42';

    let badStatus = 200;
    for (let i = 0; i < 25; i += 1) {
      const r = await app.request(
        '/v1/progress',
        { headers: { Authorization: 'Bearer wrong', 'CF-Connecting-IP': sharedIp } },
        env
      );
      badStatus = r.status;
    }
    expect(badStatus).toBe(429);

    const validRes = await app.request(
      '/v1/progress',
      { headers: { Authorization: 'Bearer real-token', 'CF-Connecting-IP': sharedIp } },
      env
    );
    expect(validRes.status).toBe(200);
  });

  it('STA-02: GET /v1/annotations returns annotations across multiple books for owner', async () => {
    const db = createFakeD1();
    const env = { DB: db as never, SYNC_PASSKEY: 'pw' };
    const auth = { Authorization: 'Bearer pw', 'Content-Type': 'application/json' };

    const p1 = await app.request(
      '/v1/annotations/book-1',
      {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          bookmarks: [{ id: 'bm-a', chapterIndex: 0, positionMs: 500, label: 'Note A', note: '', createdAt: '2026-12-30T01:00:00.000Z' }],
          characters: []
        })
      },
      env
    );
    expect(p1.status).toBe(200);
    const p2 = await app.request(
      '/v1/annotations/book-2',
      {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({
          bookmarks: [],
          characters: [{ id: 'ch-b', name: 'Riya', roleNote: 'Guide', updatedAt: '2026-12-30T02:00:00.000Z' }]
        })
      },
      env
    );
    expect(p2.status).toBe(200);

    const bulk = await app.request('/v1/annotations', { headers: { Authorization: 'Bearer pw' } }, env);
    expect(bulk.status).toBe(200);
    const data = (await bulk.json()) as { bookmarks: Array<{ id: string }>; characters: Array<{ id: string }> };
    expect(data.bookmarks.map((b) => b.id)).toContain('bm-a');
    expect(data.characters.map((c) => c.id)).toContain('ch-b');
  });
});

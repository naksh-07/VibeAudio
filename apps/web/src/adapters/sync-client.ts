import {
  formatSrt,
  mergeProgress,
  parseSrt,
  type BackupPayload,
  type BookmarkItem,
  type BookProgress,
  type CharacterEntry,
  type EbookDocument,
  type EbookSyncMap,
  type HistoryJumpEntry,
  type ListeningSession,
  type PerBookRules,
  type RemoteServerConfig
} from '@vibeaudio/core';
import { db, getSetting, setSetting, type SubtitleTrackRecord } from './local-db.ts';

export const DEFAULT_SYNC_API_URL =
  ((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SYNC_API_URL || '').trim();

const SENSITIVE_SETTINGS_KEYS = new Set([
  'syncPasskey',
  'syncApiUrl',
  'servers',
  'serverTokens',
  'absToken',
  'webdavPassword',
  'opdsPassword',
  'aiProvider',
  'aiApiKey',
  'aiModel',
  'aiBaseUrl'
]);

const ALLOWED_BACKUP_SETTINGS_KEYS = new Set([
  'themePreference',
  'blurEnabled',
  'lockPortrait',
  'readoutMode',
  'subtitleOverlayOpen',
  'syncNudgeMs',
  'audioEffects',
  'autoDeleteFinished',
  'cacheCapGb',
  'queueBookIds',
  'readerLinkAudioLang',
  'asrPrefsMap'
]);

const MAX_ANNOTATION_CHUNK_BYTES = 190 * 1024;
const MAX_ANNOTATION_ITEMS_PER_CHUNK = 500;
const utf8Encoder = new TextEncoder();

export function classifyHost(hostname: string): 'public' | 'private_lan' | 'blocked_special' {
  const h = hostname.trim().replace(/\.$/, '').toLowerCase();
  if (!h) return 'blocked_special';
  if (h === 'localhost' || h.endsWith('.local')) return 'private_lan';
  if (h === '[::1]' || h === '::1') return 'private_lan';
  if (h === '[::]' || h === '::' || h === '0.0.0.0') return 'blocked_special';
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const octs = [Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4])];
    if (octs.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return 'blocked_special';
    const [a, b] = octs;
    if (a === 0 || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224) {
      return 'blocked_special';
    }
    if (a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
      return 'private_lan';
    }
    return 'public';
  }
  const inner = h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h;
  if (inner.includes(':')) {
    if (
      inner === '::' ||
      inner === '0:0:0:0:0:0:0:0' ||
      inner === '0:0:0:0:0:0:0:1'
    ) {
      return inner.endsWith(':1') ? 'private_lan' : 'blocked_special';
    }
    // Block IPv4-mapped (::ffff:), IPv4-compatible (::x.x.x.x / ::xxxx:xxxx), NAT64 (64:ff9b::), multicast (ff00::/8)
    if (
      inner.startsWith('::ffff:') ||
      /^0:0:0:0:0:ffff:/i.test(inner) ||
      /^::[0-9a-f.:]+$/i.test(inner) && inner !== '::1' ||
      /^64:ff9b:/i.test(inner) ||
      /^ff[0-9a-f]{2}:/i.test(inner)
    ) {
      return 'blocked_special';
    }
    if (/^f[cd][0-9a-f]{2}:/i.test(inner) || /^fe[89ab][0-9a-f]:/i.test(inner)) {
      return 'private_lan';
    }
  }
  return 'public';
}

/** Validates remote server URLs: public HTTPS always required unless user explicitly enables per-server LAN HTTP. */
export function isValidServerUrl(raw: string, allowLanHttp = false): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:') {
      return classifyHost(parsed.hostname) !== 'blocked_special';
    }
    if (allowLanHttp && parsed.protocol === 'http:') {
      return classifyHost(parsed.hostname) === 'private_lan';
    }
    return false;
  } catch {
    return false;
  }
}

export function isValidHttpsOriginUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    return classifyHost(parsed.hostname) === 'public';
  } catch {
    return false;
  }
}

export interface SyncConfig {
  apiUrl: string;
  passkey: string;
}

export async function getSyncConfig(): Promise<SyncConfig> {
  const storedUrl = await getSetting<string>('syncApiUrl', DEFAULT_SYNC_API_URL);
  const apiUrl = isValidHttpsOriginUrl(storedUrl) ? storedUrl : DEFAULT_SYNC_API_URL;
  const passkey = await getSetting<string>('syncPasskey', '');
  return { apiUrl: apiUrl.replace(/\/+$/, ''), passkey };
}

export async function saveSyncConfig(config: Partial<SyncConfig>): Promise<void> {
  if (typeof config.apiUrl === 'string') {
    const cleaned = config.apiUrl.trim().replace(/\/+$/, '');
    if (!isValidHttpsOriginUrl(cleaned)) {
      throw new Error('Sync API URL must be a valid public HTTPS URL');
    }
    await setSetting('syncApiUrl', cleaned);
  }
  if (typeof config.passkey === 'string') await setSetting('syncPasskey', config.passkey.trim());
}

async function authedFetch(path: string, init?: RequestInit): Promise<Response> {
  const { apiUrl, passkey } = await getSyncConfig();
  if (!apiUrl || !isValidHttpsOriginUrl(apiUrl)) throw new Error('Sync API URL not configured');
  if (!passkey) throw new Error('Passkey not configured');
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${passkey}`);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(`${apiUrl}${path}`, {
    ...init,
    headers,
    redirect: 'manual',
    signal: init?.signal ?? AbortSignal.timeout(10000)
  });
}

export async function verifySyncPasskey(apiUrl: string, passkey: string): Promise<boolean> {
  const cleaned = apiUrl.trim().replace(/\/+$/, '');
  if (!isValidHttpsOriginUrl(cleaned)) return false;
  try {
    const res = await fetch(`${cleaned}/v1/auth/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${passkey.trim()}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(8000)
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function pushProgressToCloud(progress: BookProgress): Promise<{ ok: boolean; status?: number }> {
  const { passkey } = await getSyncConfig();
  if (!passkey) return { ok: false };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await db.syncQueue.put({
      id: `progress:${progress.bookId}`,
      kind: 'progress',
      bookId: progress.bookId,
      payload: progress,
      updatedAt: progress.updatedAt
    });
    return { ok: false };
  }
  try {
    const res = await authedFetch(`/v1/progress/${encodeURIComponent(progress.bookId)}`, {
      method: 'PUT',
      body: JSON.stringify({
        sourceKind: progress.sourceKind,
        fileFingerprint: progress.fileFingerprint ?? null,
        chapterIndex: progress.chapterIndex,
        positionMs: Math.round(progress.positionMs),
        durationMs: Math.round(progress.durationMs),
        totalChapters: progress.totalChapters,
        status: progress.status,
        manualStatus: progress.manualStatus ?? null,
        activeAudioLang: progress.activeAudioLang ?? null,
        playbackSpeed: progress.playbackSpeed,
        updatedAt: progress.updatedAt
      })
    });
    if (res.ok) {
      const qId = `progress:${progress.bookId}`;
      const queued = await db.syncQueue.get(qId);
      const sentTs = Date.parse(progress.updatedAt) || 0;
      const queuedTs = queued ? Date.parse(queued.updatedAt) || 0 : 0;
      if (queued && queuedTs <= sentTs) {
        await db.syncQueue.delete(qId);
      }
      return { ok: true, status: res.status };
    }
    if (res.status !== 400 && res.status !== 413) {
      await db.syncQueue.put({
        id: `progress:${progress.bookId}`,
        kind: 'progress',
        bookId: progress.bookId,
        payload: progress,
        updatedAt: progress.updatedAt
      });
    }
    return { ok: false, status: res.status };
  } catch {
    await db.syncQueue.put({
      id: `progress:${progress.bookId}`,
      kind: 'progress',
      bookId: progress.bookId,
      payload: progress,
      updatedAt: progress.updatedAt
    });
    return { ok: false };
  }
}

export async function pullProgressFromCloud(): Promise<BookProgress[]> {
  const res = await authedFetch('/v1/progress');
  if (!res.ok) throw new Error(`Sync pull failed (${res.status})`);
  const data = (await res.json()) as { progress?: BookProgress[] };
  return Array.isArray(data.progress) ? data.progress : [];
}

export async function pullAnnotationsFromCloud(bookId: string): Promise<{ bookmarks: BookmarkItem[]; characters: CharacterEntry[] }> {
  const res = await authedFetch(`/v1/annotations/${encodeURIComponent(bookId)}`);
  if (!res.ok) throw new Error(`Annotations pull failed (${res.status})`);
  const data = (await res.json()) as { bookmarks?: BookmarkItem[]; characters?: CharacterEntry[] };
  return {
    bookmarks: Array.isArray(data.bookmarks) ? data.bookmarks : [],
    characters: Array.isArray(data.characters) ? data.characters : []
  };
}

/**
 * Bulk pull annotations across all books. Returns `null` when an older Worker responds with 404
 * so callers can fall back to per-bookId pulls without breaking sync.
 */
export async function pullAllAnnotationsFromCloud(): Promise<{ bookmarks: BookmarkItem[]; characters: CharacterEntry[] } | null> {
  const res = await authedFetch('/v1/annotations');
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Bulk annotations pull failed (${res.status})`);
  const data = (await res.json()) as { bookmarks?: BookmarkItem[]; characters?: CharacterEntry[] };
  return {
    bookmarks: Array.isArray(data.bookmarks) ? data.bookmarks : [],
    characters: Array.isArray(data.characters) ? data.characters : []
  };
}

function chunkAnnotations<TB, TC>(
  bookmarks: TB[],
  characters: TC[]
): Array<{ bookmarks: TB[]; characters: TC[] }> {
  const chunks: Array<{ bookmarks: TB[]; characters: TC[] }> = [];
  let curBm: TB[] = [];
  let curCh: TC[] = [];
  let curBytes = 32; // {"bookmarks":[],"characters":[]}
  const flush = () => {
    if (curBm.length || curCh.length) {
      chunks.push({ bookmarks: curBm, characters: curCh });
      curBm = [];
      curCh = [];
      curBytes = 32;
    }
  };
  for (const b of bookmarks) {
    const itemBytes = utf8Encoder.encode(JSON.stringify(b)).byteLength + 1;
    if (curBm.length >= MAX_ANNOTATION_ITEMS_PER_CHUNK || ((curBm.length || curCh.length) && curBytes + itemBytes > MAX_ANNOTATION_CHUNK_BYTES)) {
      flush();
    }
    curBm.push(b);
    curBytes += itemBytes;
  }
  for (const ch of characters) {
    const itemBytes = utf8Encoder.encode(JSON.stringify(ch)).byteLength + 1;
    if (curCh.length >= MAX_ANNOTATION_ITEMS_PER_CHUNK || ((curBm.length || curCh.length) && curBytes + itemBytes > MAX_ANNOTATION_CHUNK_BYTES)) {
      flush();
    }
    curCh.push(ch);
    curBytes += itemBytes;
  }
  flush();
  return chunks.length ? chunks : [{ bookmarks: [], characters: [] }];
}

export async function pushAnnotationsToCloud(
  bookId: string,
  bookmarks: BookmarkItem[],
  characters: CharacterEntry[]
): Promise<{ ok: boolean; status?: number }> {
  const { passkey } = await getSyncConfig();
  if (!passkey) return { ok: false };
  const cleanBookmarks = bookmarks.filter((b) => Boolean(b.id && b.label?.trim())).map((b) => ({
    ...b,
    positionMs: Math.round(Math.max(0, b.positionMs)),
    label: b.label.trim().slice(0, 160),
    note: (b.note || '').slice(0, 2000),
    quoteText: b.quoteText?.slice(0, 4000) ?? null,
    fileName: b.fileName ? b.fileName.slice(0, 260) : null,
    deletedAt: b.deletedAt ?? null
  }));
  const cleanChars = characters.filter((c) => Boolean(c.id && c.name?.trim())).map((c) => ({
    ...c,
    name: c.name.trim().slice(0, 120),
    roleNote: (c.roleNote || '').slice(0, 1000),
    firstHeardChapterIndex: c.firstHeardChapterIndex ?? null,
    firstHeardMs: typeof c.firstHeardMs === 'number' ? Math.round(Math.max(0, c.firstHeardMs)) : null,
    seriesTag: c.seriesTag ? c.seriesTag.slice(0, 120) : null,
    deletedAt: c.deletedAt ?? null
  }));

  const sentAtMs = Date.now();
  const enqueue = async (bms: typeof cleanBookmarks, chs: typeof cleanChars) => {
    await db.syncQueue.put({
      id: `annotations:${bookId}`,
      kind: 'annotations',
      bookId,
      payload: { bookId, bookmarks: bms, characters: chs },
      updatedAt: new Date().toISOString()
    });
  };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueue(cleanBookmarks, cleanChars);
    return { ok: false };
  }
  const chunks = chunkAnnotations(cleanBookmarks, cleanChars);
  try {
    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i];
      const res = await authedFetch(`/v1/annotations/${encodeURIComponent(bookId)}`, {
        method: 'PUT',
        body: JSON.stringify(chunk)
      });
      if (!res.ok) {
        if (res.status !== 400 && res.status !== 413) {
          const remaining = chunks.slice(i);
          await enqueue(
            remaining.flatMap((c) => c.bookmarks),
            remaining.flatMap((c) => c.characters)
          );
        }
        return { ok: false, status: res.status };
      }
    }
    const qId = `annotations:${bookId}`;
    const queued = await db.syncQueue.get(qId);
    const queuedTs = queued ? Date.parse(queued.updatedAt) || 0 : 0;
    if (queued && queuedTs <= sentAtMs) {
      await db.syncQueue.delete(qId);
    }
    return { ok: true, status: 200 };
  } catch {
    await enqueue(cleanBookmarks, cleanChars);
    return { ok: false };
  }
}

export async function pushSessionsToCloud(sessions: ListeningSession[]): Promise<boolean> {
  const { passkey } = await getSyncConfig();
  if (!passkey || !sessions.length || (typeof navigator !== 'undefined' && !navigator.onLine)) return false;
  try {
    const newestFirst = [...sessions]
      .sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0))
      .slice(0, 200);
    const res = await authedFetch('/v1/sessions', {
      method: 'PUT',
      body: JSON.stringify({
        sessions: newestFirst.map((s) => ({
          id: s.id,
          bookId: s.bookId,
          dayIso: s.dayIso,
          listenedMs: Math.round(Math.max(0, s.listenedMs)),
          savedBySpeedMs: Math.round(Math.max(0, s.savedBySpeedMs ?? 0)),
          savedBySilenceMs: Math.round(Math.max(0, s.savedBySilenceMs ?? 0)),
          updatedAt: s.updatedAt
        }))
      })
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function pullSessionsFromCloud(): Promise<ListeningSession[]> {
  const res = await authedFetch('/v1/sessions');
  if (!res.ok) throw new Error(`Sessions pull failed (${res.status})`);
  const data = (await res.json()) as { sessions?: unknown[] };
  return Array.isArray(data.sessions) ? data.sessions.filter(isValidSessionRow) : [];
}

export async function flushSyncQueue(): Promise<{
  flushed: number;
  pending: number;
  authFailed: boolean;
  transientError: boolean;
  dropped: number;
}> {
  const { passkey } = await getSyncConfig();
  if (!passkey || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    const pending = await db.syncQueue.count();
    return { flushed: 0, pending, authFailed: false, transientError: true, dropped: 0 };
  }
  const items = await db.syncQueue.toArray();
  let flushed = 0;
  let dropped = 0;
  let transientError = false;
  for (const item of items) {
    if (item.kind === 'progress') {
      const res = await pushProgressToCloud(item.payload as BookProgress);
      if (res.ok) {
        flushed += 1;
      } else if (res.status === 401 || res.status === 403) {
        const pending = await db.syncQueue.count();
        return { flushed, pending, authFailed: true, transientError: false, dropped };
      } else if (res.status === 400 || res.status === 413) {
        await db.syncQueue.delete(item.id);
        dropped += 1;
      } else {
        transientError = true;
      }
    } else if (item.kind === 'annotations') {
      const data = item.payload as { bookId: string; bookmarks: BookmarkItem[]; characters: CharacterEntry[] };
      if (data?.bookId) {
        const res = await pushAnnotationsToCloud(data.bookId, data.bookmarks || [], data.characters || []);
        if (res.ok) {
          flushed += 1;
        } else if (res.status === 401 || res.status === 403) {
          const pending = await db.syncQueue.count();
          return { flushed, pending, authFailed: true, transientError: false, dropped };
        } else if (res.status === 400 || res.status === 413) {
          await db.syncQueue.delete(item.id);
          dropped += 1;
        } else {
          transientError = true;
        }
      } else {
        await db.syncQueue.delete(item.id);
        dropped += 1;
      }
    }
  }
  const pending = await db.syncQueue.count();
  return { flushed, pending, authFailed: false, transientError, dropped };
}

export async function buildPortableBackup(): Promise<BackupPayload> {
  const [progress, bookmarks, characters, listeningSessions, bookRules, subtitles, ebooks, ebookSyncMaps, history, servers, settingsRows] = await Promise.all([
    db.progress.toArray(),
    db.bookmarks.toArray(),
    db.characters.toArray(),
    db.sessions.toArray(),
    db.bookRules.toArray().catch(() => []),
    db.subtitles.toArray().catch(() => []),
    db.ebooks.toArray().catch(() => []),
    db.ebookSyncMaps.toArray().catch(() => []),
    db.history.toArray().catch(() => []),
    db.servers.toArray().catch(() => []),
    db.settings.toArray()
  ]);
  const settings: Record<string, unknown> = {};
  for (const row of settingsRows) {
    if (!ALLOWED_BACKUP_SETTINGS_KEYS.has(row.key) || SENSITIVE_SETTINGS_KEYS.has(row.key)) continue;
    settings[row.key] = row.value;
  }
  return {
    schemaVersion: 3,
    exportedAt: new Date().toISOString(),
    progress,
    bookmarks,
    characters,
    listeningSessions,
    bookRules,
    subtitles: subtitles.map((s) => ({
      key: s.key,
      bookId: s.bookId,
      chapterIndex: s.chapterIndex,
      lang: s.lang,
      srtText: formatSrt(s.cues),
      updatedAt: s.updatedAt
    })),
    ebooks,
    ebookSyncMaps,
    history: history.slice(0, 50),
    servers: servers.map((srv) => ({ id: srv.id, kind: srv.kind, label: srv.label, baseUrl: srv.baseUrl, allowLanHttp: srv.allowLanHttp, username: srv.username })),
    settings
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function isValidProgressRow(row: unknown): row is BookProgress {
  return (
    isRecord(row) &&
    typeof row.bookId === 'string' &&
    typeof row.chapterIndex === 'number' &&
    Number.isFinite(row.chapterIndex) &&
    row.chapterIndex >= 0 &&
    typeof row.positionMs === 'number' &&
    Number.isFinite(row.positionMs) &&
    row.positionMs >= 0 &&
    typeof row.durationMs === 'number' &&
    Number.isFinite(row.durationMs) &&
    row.durationMs >= 0
  );
}

function isValidBookmarkRow(row: unknown): row is BookmarkItem {
  return isRecord(row) && typeof row.id === 'string' && typeof row.bookId === 'string' && typeof row.label === 'string';
}

function isValidCharacterRow(row: unknown): row is CharacterEntry {
  return isRecord(row) && typeof row.id === 'string' && typeof row.bookId === 'string' && typeof row.name === 'string';
}

function isValidSessionRow(row: unknown): row is ListeningSession {
  return (
    isRecord(row) &&
    typeof row.id === 'string' &&
    typeof row.bookId === 'string' &&
    typeof row.listenedMs === 'number' &&
    Number.isFinite(row.listenedMs) &&
    row.listenedMs >= 0
  );
}

function rowTimestamp(row: { updatedAt?: string | null; deletedAt?: string | null; createdAt?: string | null }): number {
  let max = 0;
  for (const raw of [row.updatedAt, row.deletedAt, row.createdAt]) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms > max) max = ms;
  }
  return max;
}

export function shouldApplyAnnotationRow(
  existing: { updatedAt?: string | null; deletedAt?: string | null; createdAt?: string | null } | undefined,
  incoming: { updatedAt?: string | null; deletedAt?: string | null; createdAt?: string | null }
): boolean {
  if (!existing) return true;
  const exTs = rowTimestamp(existing);
  const inTs = rowTimestamp(incoming);
  if (inTs !== exTs) return inTs > exTs;
  // Tie-break: tombstone wins so deletions don't resurrect
  return Boolean(incoming.deletedAt) && !existing.deletedAt;
}

export async function restorePortableBackup(
  payload: BackupPayload,
  mode: 'merge' | 'replace' = 'merge'
): Promise<{ restoredProgress: number; restoredBookmarks: number }> {
  if (!payload || (payload.schemaVersion !== 2 && payload.schemaVersion !== 3)) {
    throw new Error('Invalid VibeAudio backup file (expected schema v2 or v3)');
  }
  const rawProgRows = Array.isArray(payload.progress) ? payload.progress.filter(isValidProgressRow) : [];
  const rawBmRows = Array.isArray(payload.bookmarks) ? payload.bookmarks.filter(isValidBookmarkRow) : [];
  const rawChRows = Array.isArray(payload.characters) ? payload.characters.filter(isValidCharacterRow) : [];
  const sessRows = Array.isArray(payload.listeningSessions) ? payload.listeningSessions.filter(isValidSessionRow) : [];
  // In explicit 'replace' mode, stamp fresh updatedAt so D1 LWW accepts the restored snapshot
  // instead of rejecting older rows as stale_write and resurrecting cloud state on next pull.
  const restoreNowIso = new Date().toISOString();
  const progRows = mode === 'replace' ? rawProgRows.map((r) => ({ ...r, updatedAt: restoreNowIso })) : rawProgRows;
  const bmRows = mode === 'replace' ? rawBmRows.map((r) => ({ ...r, updatedAt: restoreNowIso })) : rawBmRows;
  const chRows = mode === 'replace' ? rawChRows.map((r) => ({ ...r, updatedAt: restoreNowIso })) : rawChRows;

  await db.transaction(
    'rw',
    [db.progress, db.bookmarks, db.characters, db.sessions, db.bookRules, db.subtitles, db.ebooks, db.ebookSyncMaps, db.history, db.servers, db.syncQueue, db.settings],
    async () => {
      if (mode === 'replace') {
        const clears: Promise<unknown>[] = [
          db.progress.clear(),
          db.bookmarks.clear(),
          db.characters.clear(),
          db.sessions.clear(),
          db.syncQueue.clear()
        ];
        // Only clear optional tables when backup actually contains non-empty records (protects local ebooks/SRTs from empty exports)
        const hasEbooks = Array.isArray(payload.ebooks) && payload.ebooks.length > 0;
        const hasSyncMaps = Array.isArray(payload.ebookSyncMaps) && payload.ebookSyncMaps.length > 0;
        if (Array.isArray(payload.bookRules) && payload.bookRules.length > 0) clears.push(db.bookRules.clear());
        if (Array.isArray(payload.subtitles) && payload.subtitles.length > 0) clears.push(db.subtitles.clear());
        if (hasEbooks) clears.push(db.ebooks.clear());
        if (hasEbooks || hasSyncMaps) clears.push(db.ebookSyncMaps.clear());
        if (Array.isArray(payload.history) && payload.history.length > 0) clears.push(db.history.clear());
        await Promise.all(clears);
      }
      const queuedProgRows: BookProgress[] = [];
      const queuedBmRows: BookmarkItem[] = [];
      const queuedChRows: CharacterEntry[] = [];
      if (progRows.length) {
        if (mode === 'merge') {
          for (const row of progRows) {
            const cur = await db.progress.get(row.bookId);
            const merged = cur ? mergeProgress(cur, row) : row;
            await db.progress.put(merged);
            if (!cur || merged !== cur) queuedProgRows.push(merged);
          }
        } else {
          await db.progress.bulkPut(progRows);
          queuedProgRows.push(...progRows);
        }
      }
      if (bmRows.length) {
        if (mode === 'merge') {
          for (const row of bmRows) {
            const cur = await db.bookmarks.get(row.id);
            if (shouldApplyAnnotationRow(cur, row)) {
              await db.bookmarks.put(row);
              queuedBmRows.push(row);
            }
          }
        } else {
          await db.bookmarks.bulkPut(bmRows);
          queuedBmRows.push(...bmRows);
        }
      }
      if (chRows.length) {
        if (mode === 'merge') {
          for (const row of chRows) {
            const cur = await db.characters.get(row.id);
            if (shouldApplyAnnotationRow(cur, row)) {
              await db.characters.put(row);
              queuedChRows.push(row);
            }
          }
        } else {
          await db.characters.bulkPut(chRows);
          queuedChRows.push(...chRows);
        }
      }
      if (sessRows.length) {
        if (mode === 'merge') {
          for (const row of sessRows) {
            const cur = await db.sessions.get(row.id);
            if (!cur) {
              await db.sessions.put(row);
            } else {
              await db.sessions.put({
                ...row,
                listenedMs: Math.max(cur.listenedMs, row.listenedMs),
                savedBySpeedMs: Math.max(cur.savedBySpeedMs ?? 0, row.savedBySpeedMs ?? 0),
                savedBySilenceMs: Math.max(cur.savedBySilenceMs ?? 0, row.savedBySilenceMs ?? 0),
                updatedAt: rowTimestamp(row) >= rowTimestamp(cur) ? row.updatedAt : cur.updatedAt
              });
            }
          }
        } else {
          await db.sessions.bulkPut(sessRows);
        }
      }
      if (Array.isArray(payload.bookRules)) {
        const rules = payload.bookRules.filter((r): r is PerBookRules => isRecord(r) && typeof r.bookId === 'string');
        if (rules.length) await db.bookRules.bulkPut(rules);
      }
      if (Array.isArray(payload.history)) {
        const hist = payload.history.filter((h): h is HistoryJumpEntry => isRecord(h) && typeof h.id === 'string' && typeof h.bookId === 'string');
        if (hist.length) await db.history.bulkPut(hist.slice(0, 50));
      }
      if (Array.isArray(payload.ebooks)) {
        const ebs = payload.ebooks.filter((e): e is EbookDocument => isRecord(e) && typeof e.id === 'string' && Array.isArray(e.chapters));
        if (ebs.length) await db.ebooks.bulkPut(ebs);
      }
      if (Array.isArray(payload.ebookSyncMaps)) {
        const maps = payload.ebookSyncMaps.filter((m): m is EbookSyncMap => isRecord(m) && typeof m.key === 'string' && isRecord(m.chapterAlignments));
        if (maps.length) await db.ebookSyncMaps.bulkPut(maps);
      }
      if (Array.isArray(payload.servers)) {
        const srvs = payload.servers.filter((s): s is RemoteServerConfig => isRecord(s) && typeof s.id === 'string' && typeof s.baseUrl === 'string' && isValidServerUrl(s.baseUrl, Boolean(s.allowLanHttp)));
        const existingTokensRow = await db.settings.get('serverTokens');
        const tokensMap = existingTokensRow && isRecord(existingTokensRow.value) ? { ...(existingTokensRow.value as Record<string, string>) } : {};
        let tokensChanged = false;
        for (const srv of srvs) {
          const cur = await db.servers.get(srv.id);
          if (cur) {
            const curOrigin = (() => { try { return new URL(cur.baseUrl).origin; } catch { return ''; } })();
            const nextOrigin = (() => { try { return new URL(srv.baseUrl).origin; } catch { return ''; } })();
            const endpointChanged = curOrigin !== nextOrigin || (!cur.allowLanHttp && Boolean(srv.allowLanHttp));
            // Prevent backup-import credential exfiltration: never overwrite existing server endpoint onto victim's token
            if (mode === 'merge' && endpointChanged) continue;
            if (endpointChanged && srv.id in tokensMap) {
              delete tokensMap[srv.id];
              tokensChanged = true;
            }
          }
          await db.servers.put(srv);
        }
        if (tokensChanged) await db.settings.put({ key: 'serverTokens', value: tokensMap });
      }
      if (Array.isArray(payload.subtitles)) {
        const subs: SubtitleTrackRecord[] = [];
        for (const s of payload.subtitles) {
          if (!isRecord(s) || typeof s.key !== 'string' || typeof s.srtText !== 'string') continue;
          const cues = parseSrt(s.srtText);
          if (cues.length) {
            subs.push({ key: s.key, bookId: String(s.bookId || ''), chapterIndex: Number(s.chapterIndex) || 0, lang: String(s.lang || 'auto'), source: 'imported', cues, updatedAt: String(s.updatedAt || new Date().toISOString()) });
          }
        }
        if (subs.length) await db.subtitles.bulkPut(subs);
      }
      if (payload.settings && typeof payload.settings === 'object') {
        for (const [key, value] of Object.entries(payload.settings)) {
          // Strict allowlist: never import credentials, server URLs, or unknown keys from untrusted JSON
          if (SENSITIVE_SETTINGS_KEYS.has(key) || !ALLOWED_BACKUP_SETTINGS_KEYS.has(key)) continue;
          if (key === 'asrPrefsMap') {
            if (!isRecord(value)) continue;
            const cleaned: Record<string, { modelId?: string; lang?: string }> = {};
            const validModels = new Set(['whisper-base-en-hi', 'indic-conformer-hi', 'whisper-small-en-hi', 'whisper-hinglish-int8']);
            const validLangs = new Set(['auto', 'hi', 'en']);
            for (const [bid, pref] of Object.entries(value)) {
              if (bid === '__proto__' || bid === 'constructor' || bid === 'prototype') continue;
              if (!isRecord(pref)) continue;
              const entry: { modelId?: string; lang?: string } = {};
              if (typeof pref.modelId === 'string' && validModels.has(pref.modelId)) entry.modelId = pref.modelId;
              if (typeof pref.lang === 'string' && validLangs.has(pref.lang)) entry.lang = pref.lang;
              if (entry.modelId || entry.lang) cleaned[bid] = entry;
            }
            await db.settings.put({ key, value: cleaned });
            continue;
          }
          await db.settings.put({ key, value });
        }
      }
      if (queuedProgRows.length > 0 || queuedBmRows.length > 0 || queuedChRows.length > 0) {
        const passkeyRow = await db.settings.get('syncPasskey');
        if (typeof passkeyRow?.value === 'string' && passkeyRow.value.trim()) {
          const stamp = mode === 'replace' ? restoreNowIso : new Date().toISOString();
          const queueEntries: Array<{
            id: string;
            kind: 'progress' | 'annotations';
            bookId: string;
            payload: unknown;
            updatedAt: string;
          }> = queuedProgRows.map((row) => ({
            id: `progress:${row.bookId}`,
            kind: 'progress' as const,
            bookId: row.bookId,
            payload: row,
            updatedAt: mode === 'replace' ? stamp : (row.updatedAt || stamp)
          }));
          const annByBook = new Map<string, { bookmarks: BookmarkItem[]; characters: CharacterEntry[] }>();
          for (const bm of queuedBmRows) {
            const bucket = annByBook.get(bm.bookId) ?? { bookmarks: [], characters: [] };
            bucket.bookmarks.push(bm);
            annByBook.set(bm.bookId, bucket);
          }
          for (const ch of queuedChRows) {
            const bucket = annByBook.get(ch.bookId) ?? { bookmarks: [], characters: [] };
            bucket.characters.push(ch);
            annByBook.set(ch.bookId, bucket);
          }
          for (const [bookId, group] of annByBook) {
            queueEntries.push({
              id: `annotations:${bookId}`,
              kind: 'annotations',
              bookId,
              payload: { bookId, bookmarks: group.bookmarks, characters: group.characters },
              updatedAt: stamp
            });
          }
          await db.syncQueue.bulkPut(queueEntries);
        }
      }
    }
  );
  return { restoredProgress: progRows.length, restoredBookmarks: bmRows.length };
}

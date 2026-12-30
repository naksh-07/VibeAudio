import type {
  BackupPayload,
  BookmarkItem,
  BookProgress,
  CharacterEntry,
  EbookDocument,
  EbookSyncMap,
  HistoryJumpEntry,
  ListeningSession,
  PerBookRules,
  RemoteServerConfig
} from '@vibeaudio/core';
import { db, getSetting, setSetting, type SubtitleTrackRecord } from './local-db.ts';

export const DEFAULT_SYNC_API_URL = 'https://vibeaudio-sync-api.riyasaksena502.workers.dev';

const SENSITIVE_SETTINGS_KEYS = new Set([
  'syncPasskey',
  'syncApiUrl',
  'servers',
  'serverTokens',
  'absToken',
  'webdavPassword',
  'opdsPassword'
]);

function isPrivateLanHost(hostname: string): boolean {
  const h = hostname.trim().replace(/\.$/, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.local')) return true;
  if (h === '[::1]' || h === '::1') return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  if (h.startsWith('[')) {
    const inner = h.slice(1, -1);
    return /^f[cd][0-9a-f]{2}:/i.test(inner) || /^fe[89ab][0-9a-f]:/i.test(inner);
  }
  return false;
}

/** Validates remote server URLs: public HTTPS always required unless user explicitly enables per-server LAN HTTP. */
export function isValidServerUrl(raw: string, allowLanHttp = false): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:') return true;
    if (allowLanHttp && parsed.protocol === 'http:') {
      return isPrivateLanHost(parsed.hostname);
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
    const host = parsed.hostname.trim().replace(/\.$/, '').toLowerCase();
    if (isPrivateLanHost(host)) return false;
    return true;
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
  if (!passkey) throw new Error('Passkey not configured');
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${passkey}`);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(`${apiUrl}${path}`, { ...init, headers, signal: init?.signal ?? AbortSignal.timeout(10000) });
}

export async function verifySyncPasskey(apiUrl: string, passkey: string): Promise<boolean> {
  const cleaned = apiUrl.trim().replace(/\/+$/, '');
  if (!isValidHttpsOriginUrl(cleaned)) return false;
  try {
    const res = await fetch(`${cleaned}/v1/auth/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${passkey.trim()}` },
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
      await db.syncQueue.delete(`progress:${progress.bookId}`);
      return { ok: true, status: res.status };
    }
    if (res.status !== 401 && res.status !== 403 && res.status !== 400) {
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
    fileName: b.fileName ?? null,
    deletedAt: b.deletedAt ?? null
  }));
  const cleanChars = characters.filter((c) => Boolean(c.id && c.name?.trim())).map((c) => ({
    ...c,
    name: c.name.trim().slice(0, 120),
    roleNote: (c.roleNote || '').slice(0, 1000),
    firstHeardChapterIndex: c.firstHeardChapterIndex ?? null,
    firstHeardMs: typeof c.firstHeardMs === 'number' ? Math.round(Math.max(0, c.firstHeardMs)) : null,
    seriesTag: c.seriesTag ?? null,
    deletedAt: c.deletedAt ?? null
  }));

  const enqueue = async () => {
    await db.syncQueue.put({
      id: `annotations:${bookId}`,
      kind: 'annotations',
      bookId,
      payload: { bookId, bookmarks: cleanBookmarks, characters: cleanChars },
      updatedAt: new Date().toISOString()
    });
  };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueue();
    return { ok: false };
  }
  try {
    const res = await authedFetch(`/v1/annotations/${encodeURIComponent(bookId)}`, {
      method: 'PUT',
      body: JSON.stringify({ bookmarks: cleanBookmarks, characters: cleanChars })
    });
    if (res.ok) {
      await db.syncQueue.delete(`annotations:${bookId}`);
      return { ok: true, status: res.status };
    }
    if (res.status !== 400 && res.status !== 401 && res.status !== 403) {
      await enqueue();
    }
    return { ok: false, status: res.status };
  } catch {
    await enqueue();
    return { ok: false };
  }
}

export async function pushSessionsToCloud(sessions: ListeningSession[]): Promise<boolean> {
  const { passkey } = await getSyncConfig();
  if (!passkey || !sessions.length || (typeof navigator !== 'undefined' && !navigator.onLine)) return false;
  try {
    const res = await authedFetch('/v1/sessions', {
      method: 'PUT',
      body: JSON.stringify({
        sessions: sessions.slice(-200).map((s) => ({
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
  if (!res.ok) return [];
  const data = (await res.json()) as { sessions?: ListeningSession[] };
  return Array.isArray(data.sessions) ? data.sessions : [];
}

export async function flushSyncQueue(): Promise<{ flushed: number; authFailed: boolean }> {
  const { passkey } = await getSyncConfig();
  if (!passkey || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { flushed: 0, authFailed: false };
  }
  const items = await db.syncQueue.toArray();
  let flushed = 0;
  for (const item of items) {
    if (item.kind === 'progress') {
      const res = await pushProgressToCloud(item.payload as BookProgress);
      if (res.ok) flushed += 1;
      else if (res.status === 401 || res.status === 403 || res.status === 503) {
        return { flushed, authFailed: true };
      }
    } else if (item.kind === 'annotations') {
      const data = item.payload as { bookId: string; bookmarks: BookmarkItem[]; characters: CharacterEntry[] };
      if (data?.bookId) {
        const res = await pushAnnotationsToCloud(data.bookId, data.bookmarks || [], data.characters || []);
        if (res.ok) flushed += 1;
        else if (res.status === 401 || res.status === 403 || res.status === 503) {
          return { flushed, authFailed: true };
        }
      }
    }
  }
  return { flushed, authFailed: false };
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
    if (SENSITIVE_SETTINGS_KEYS.has(row.key)) continue;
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
      srtText: s.cues.map((c) => `${c.index}\n${c.startMs}-->${c.endMs}\n${c.text}`).join('\n\n'),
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
  return isRecord(row) && typeof row.bookId === 'string' && typeof row.chapterIndex === 'number' && typeof row.positionMs === 'number' && Number.isFinite(row.positionMs);
}

function isValidBookmarkRow(row: unknown): row is BookmarkItem {
  return isRecord(row) && typeof row.id === 'string' && typeof row.bookId === 'string' && typeof row.label === 'string';
}

function isValidCharacterRow(row: unknown): row is CharacterEntry {
  return isRecord(row) && typeof row.id === 'string' && typeof row.bookId === 'string' && typeof row.name === 'string';
}

function isValidSessionRow(row: unknown): row is ListeningSession {
  return isRecord(row) && typeof row.id === 'string' && typeof row.bookId === 'string' && typeof row.listenedMs === 'number';
}

export async function restorePortableBackup(
  payload: BackupPayload,
  mode: 'merge' | 'replace' = 'merge'
): Promise<{ restoredProgress: number; restoredBookmarks: number }> {
  if (!payload || (payload.schemaVersion !== 2 && payload.schemaVersion !== 3)) {
    throw new Error('Invalid VibeAudio backup file (expected schema v2 or v3)');
  }
  const progRows = Array.isArray(payload.progress) ? payload.progress.filter(isValidProgressRow) : [];
  const bmRows = Array.isArray(payload.bookmarks) ? payload.bookmarks.filter(isValidBookmarkRow) : [];
  const chRows = Array.isArray(payload.characters) ? payload.characters.filter(isValidCharacterRow) : [];
  const sessRows = Array.isArray(payload.listeningSessions) ? payload.listeningSessions.filter(isValidSessionRow) : [];

  await db.transaction(
    'rw',
    [db.progress, db.bookmarks, db.characters, db.sessions, db.bookRules, db.subtitles, db.ebooks, db.ebookSyncMaps, db.history, db.servers, db.settings],
    async () => {
      if (mode === 'replace') {
        await Promise.all([db.progress.clear(), db.bookmarks.clear(), db.characters.clear(), db.sessions.clear(), db.bookRules.clear()]);
      }
      if (progRows.length) {
        if (mode === 'merge') {
          for (const row of progRows) {
            const cur = await db.progress.get(row.bookId);
            if (!cur || (Date.parse(row.updatedAt || '') || 0) >= (Date.parse(cur.updatedAt || '') || 0)) {
              await db.progress.put(row);
            }
          }
        } else {
          await db.progress.bulkPut(progRows);
        }
      }
      if (bmRows.length) await db.bookmarks.bulkPut(bmRows);
      if (chRows.length) await db.characters.bulkPut(chRows);
      if (sessRows.length) await db.sessions.bulkPut(sessRows);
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
        if (srvs.length) await db.servers.bulkPut(srvs);
      }
      if (Array.isArray(payload.subtitles)) {
        const subs: SubtitleTrackRecord[] = [];
        for (const s of payload.subtitles) {
          if (!isRecord(s) || typeof s.key !== 'string' || typeof s.srtText !== 'string') continue;
          const cues = s.srtText.split(/\n\n+/).map((block, i) => {
            const lines = block.split('\n');
            const times = (lines[1] || '').split('-->');
            const startMs = Number(times[0]) || 0;
            const endMs = Number(times[1]) || startMs;
            const text = lines.slice(2).join('\n').trim();
            return text ? { index: i + 1, startMs, endMs, text } : null;
          }).filter((x): x is { index: number; startMs: number; endMs: number; text: string } => x !== null);
          if (cues.length) {
            subs.push({ key: s.key, bookId: String(s.bookId || ''), chapterIndex: Number(s.chapterIndex) || 0, lang: String(s.lang || 'auto'), source: 'imported', cues, updatedAt: String(s.updatedAt || new Date().toISOString()) });
          }
        }
        if (subs.length) await db.subtitles.bulkPut(subs);
      }
      if (payload.settings && typeof payload.settings === 'object') {
        for (const [key, value] of Object.entries(payload.settings)) {
          // CRITICAL: Never overwrite credentials/tokens/server URLs from an imported backup!
          if (SENSITIVE_SETTINGS_KEYS.has(key)) continue;
          await db.settings.put({ key, value });
        }
      }
    }
  );
  return { restoredProgress: progRows.length, restoredBookmarks: bmRows.length };
}

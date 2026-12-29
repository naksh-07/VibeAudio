import type { BackupPayload, BookmarkItem, BookProgress, CharacterEntry } from '@vibeaudio/core';
import { db, getSetting, setSetting } from './local-db.ts';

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

/** Validates remote server URLs: public HTTPS always required unless user explicitly enables per-server LAN HTTP. */
export function isValidServerUrl(raw: string, allowLanHttp = false): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:') return true;
    if (allowLanHttp && parsed.protocol === 'http:') {
      const h = parsed.hostname.toLowerCase();
      return (
        h === 'localhost' ||
        h.endsWith('.local') ||
        /^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) ||
        /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) ||
        /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(h)
      );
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
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')) return false;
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
      throw new Error('Sync API URL must be a valid HTTPS URL');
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
  return fetch(`${apiUrl}${path}`, { ...init, headers });
}

export async function verifySyncPasskey(apiUrl: string, passkey: string): Promise<boolean> {
  const cleaned = apiUrl.trim().replace(/\/+$/, '');
  if (!isValidHttpsOriginUrl(cleaned)) return false;
  try {
    const res = await fetch(`${cleaned}/v1/auth/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${passkey.trim()}` }
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function pushProgressToCloud(progress: BookProgress): Promise<boolean> {
  const { passkey } = await getSyncConfig();
  if (!passkey) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await db.syncQueue.put({
      id: `progress:${progress.bookId}`,
      kind: 'progress',
      bookId: progress.bookId,
      payload: progress,
      updatedAt: progress.updatedAt
    });
    return false;
  }
  try {
    const res = await authedFetch(`/v1/progress/${encodeURIComponent(progress.bookId)}`, {
      method: 'PUT',
      body: JSON.stringify({
        sourceKind: progress.sourceKind,
        chapterIndex: progress.chapterIndex,
        positionMs: Math.round(progress.positionMs),
        durationMs: Math.round(progress.durationMs),
        totalChapters: progress.totalChapters,
        status: progress.status,
        playbackSpeed: progress.playbackSpeed,
        updatedAt: progress.updatedAt
      })
    });
    if (res.ok) {
      await db.syncQueue.delete(`progress:${progress.bookId}`);
      return true;
    }
    throw new Error(`HTTP ${res.status}`);
  } catch {
    await db.syncQueue.put({
      id: `progress:${progress.bookId}`,
      kind: 'progress',
      bookId: progress.bookId,
      payload: progress,
      updatedAt: progress.updatedAt
    });
    return false;
  }
}

export async function pullProgressFromCloud(): Promise<BookProgress[]> {
  const res = await authedFetch('/v1/progress');
  if (!res.ok) throw new Error(`Sync pull failed (${res.status})`);
  const data = (await res.json()) as { progress?: BookProgress[] };
  return Array.isArray(data.progress) ? data.progress : [];
}

export async function pushAnnotationsToCloud(
  bookId: string,
  bookmarks: BookmarkItem[],
  characters: CharacterEntry[]
): Promise<boolean> {
  const { passkey } = await getSyncConfig();
  if (!passkey) return false;
  const enqueue = async () => {
    await db.syncQueue.put({
      id: `annotations:${bookId}`,
      kind: 'annotations',
      bookId,
      payload: { bookId, bookmarks, characters },
      updatedAt: new Date().toISOString()
    });
  };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueue();
    return false;
  }
  try {
    const res = await authedFetch(`/v1/annotations/${encodeURIComponent(bookId)}`, {
      method: 'PUT',
      body: JSON.stringify({ bookmarks, characters })
    });
    if (res.ok) {
      await db.syncQueue.delete(`annotations:${bookId}`);
      return true;
    }
    await enqueue();
    return false;
  } catch {
    await enqueue();
    return false;
  }
}

export async function flushSyncQueue(): Promise<number> {
  const { passkey } = await getSyncConfig();
  if (!passkey || (typeof navigator !== 'undefined' && !navigator.onLine)) return 0;
  const items = await db.syncQueue.toArray();
  let flushed = 0;
  for (const item of items) {
    if (item.kind === 'progress') {
      const ok = await pushProgressToCloud(item.payload as BookProgress);
      if (ok) flushed += 1;
    } else if (item.kind === 'annotations') {
      const data = item.payload as { bookId: string; bookmarks: BookmarkItem[]; characters: CharacterEntry[] };
      if (data?.bookId) {
        const ok = await pushAnnotationsToCloud(data.bookId, data.bookmarks || [], data.characters || []);
        if (ok) flushed += 1;
      }
    }
  }
  return flushed;
}

export async function buildPortableBackup(): Promise<BackupPayload> {
  const [progress, bookmarks, characters, listeningSessions, settingsRows] = await Promise.all([
    db.progress.toArray(),
    db.bookmarks.toArray(),
    db.characters.toArray(),
    db.sessions.toArray(),
    db.settings.toArray()
  ]);
  const settings: Record<string, unknown> = {};
  for (const row of settingsRows) {
    // CRITICAL: Never export passkey OR syncApiUrl inside portable/shareable backups
    if (SENSITIVE_SETTINGS_KEYS.has(row.key)) continue;
    settings[row.key] = row.value;
  }
  return {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    progress,
    bookmarks,
    characters,
    listeningSessions,
    settings
  };
}

export async function restorePortableBackup(payload: BackupPayload): Promise<void> {
  if (!payload || payload.schemaVersion !== 2) {
    throw new Error('Invalid VibeAudio v2 backup file');
  }
  await db.transaction('rw', [db.progress, db.bookmarks, db.characters, db.sessions, db.settings], async () => {
    if (Array.isArray(payload.progress)) await db.progress.bulkPut(payload.progress);
    if (Array.isArray(payload.bookmarks)) await db.bookmarks.bulkPut(payload.bookmarks);
    if (Array.isArray(payload.characters)) await db.characters.bulkPut(payload.characters);
    if (Array.isArray(payload.listeningSessions)) await db.sessions.bulkPut(payload.listeningSessions);
    if (payload.settings && typeof payload.settings === 'object') {
      for (const [key, value] of Object.entries(payload.settings)) {
        // CRITICAL: Never overwrite syncApiUrl or syncPasskey from an imported backup!
        if (SENSITIVE_SETTINGS_KEYS.has(key)) continue;
        await db.settings.put({ key, value });
      }
    }
  });
}

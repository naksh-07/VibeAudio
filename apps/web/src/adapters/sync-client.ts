import type { BackupPayload, BookmarkItem, BookProgress, CharacterEntry } from '@vibeaudio/core';
import { db, getSetting, setSetting } from './local-db.ts';

export const DEFAULT_SYNC_API_URL = 'https://vibeaudio-sync-api.riyasaksena502.workers.dev';

export interface SyncConfig {
  apiUrl: string;
  passkey: string;
}

export async function getSyncConfig(): Promise<SyncConfig> {
  const apiUrl = await getSetting<string>('syncApiUrl', DEFAULT_SYNC_API_URL);
  const passkey = await getSetting<string>('syncPasskey', '');
  return { apiUrl: apiUrl.replace(/\/+$/, ''), passkey };
}

export async function saveSyncConfig(config: Partial<SyncConfig>): Promise<void> {
  if (typeof config.apiUrl === 'string') await setSetting('syncApiUrl', config.apiUrl.trim().replace(/\/+$/, ''));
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
  try {
    const res = await fetch(`${apiUrl.replace(/\/+$/, '')}/v1/auth/verify`, {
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
  try {
    const res = await authedFetch(`/v1/annotations/${encodeURIComponent(bookId)}`, {
      method: 'PUT',
      body: JSON.stringify({ bookmarks, characters })
    });
    return res.ok;
  } catch {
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
    // Never export raw sync passkey inside shareable backups
    if (row.key === 'syncPasskey') continue;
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
        if (key === 'syncPasskey') continue;
        await db.settings.put({ key, value });
      }
    }
  });
}

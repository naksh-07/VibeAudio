import Dexie, { type Table } from 'dexie';
import type {
  AudiobookItem,
  BookmarkItem,
  BookProgress,
  CharacterEntry,
  HistoryJumpEntry,
  ListeningSession,
  OfflineChapterState
} from '@vibeaudio/core';

export interface LocalBookRecord extends AudiobookItem {
  cachedAt: string;
}

export interface SafFolderEntry {
  uri: string;
  label: string;
  addedAt: string;
  bookCount: number;
}

export interface SettingEntry {
  key: string;
  value: unknown;
}

export interface SyncQueueItem {
  id: string;
  kind: 'progress' | 'annotations';
  bookId: string;
  payload: unknown;
  updatedAt: string;
}

class VibeAudioDB extends Dexie {
  catalog!: Table<LocalBookRecord, string>;
  localBooks!: Table<LocalBookRecord, string>;
  safFolders!: Table<SafFolderEntry, string>;
  progress!: Table<BookProgress, string>;
  bookmarks!: Table<BookmarkItem, string>;
  characters!: Table<CharacterEntry, string>;
  history!: Table<HistoryJumpEntry, string>;
  sessions!: Table<ListeningSession, string>;
  offlineChapters!: Table<OfflineChapterState, string>;
  settings!: Table<SettingEntry, string>;
  syncQueue!: Table<SyncQueueItem, string>;

  constructor() {
    super('vibeaudio_v2_db');
    this.version(1).stores({
      catalog: 'bookId, genre, title, author',
      localBooks: 'bookId, localFolderUri, title',
      safFolders: 'uri, addedAt',
      progress: 'bookId, updatedAt, status',
      bookmarks: 'id, bookId, chapterIndex, createdAt',
      characters: 'id, bookId, name',
      history: 'id, bookId, timestamp',
      sessions: 'id, bookId, dayIso',
      offlineChapters: '[bookId+chapterIndex], bookId, status',
      settings: 'key',
      syncQueue: 'id, kind, bookId, updatedAt'
    });
  }
}

export const db = new VibeAudioDB();

export function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  try {
    const row = await db.settings.get(key);
    return row ? (row.value as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
  await db.settings.put({ key, value });
}

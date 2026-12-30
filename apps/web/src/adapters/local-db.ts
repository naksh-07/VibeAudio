import Dexie, { type Table } from 'dexie';
import type {
  AudiobookItem,
  BookmarkItem,
  BookProgress,
  CharacterEntry,
  EbookDocument,
  EbookSyncMap,
  HistoryJumpEntry,
  ListeningSession,
  OfflineChapterState,
  PerBookRules,
  RemoteServerConfig,
  SubtitleCue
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

export interface SubtitleTrackRecord {
  key: string; // `${bookId}:${chapterIndex}`
  bookId: string;
  chapterIndex: number;
  lang: string;
  source: 'imported' | 'ai';
  cues: SubtitleCue[];
  updatedAt: string;
}

export interface ModelPackRecord {
  id: string;
  status: 'not_downloaded' | 'downloading' | 'ready';
  downloadedBytes: number;
  localPath?: string;
  updatedAt: string;
}

export interface LocalBlobRecord {
  key: string; // `${bookId}:${blobSlot}` (e.g. `cover`, `file:0`)
  bookId: string;
  blob: Blob;
  mimeType?: string;
}

class VibeAudioDB extends Dexie {
  catalog!: Table<LocalBookRecord, string>;
  localBooks!: Table<LocalBookRecord, string>;
  localBlobs!: Table<LocalBlobRecord, string>;
  safFolders!: Table<SafFolderEntry, string>;
  progress!: Table<BookProgress, string>;
  bookmarks!: Table<BookmarkItem, string>;
  characters!: Table<CharacterEntry, string>;
  history!: Table<HistoryJumpEntry, string>;
  sessions!: Table<ListeningSession, string>;
  offlineChapters!: Table<OfflineChapterState, [string, number]>;
  settings!: Table<SettingEntry, string>;
  syncQueue!: Table<SyncQueueItem, string>;
  subtitles!: Table<SubtitleTrackRecord, string>;
  bookRules!: Table<PerBookRules, string>;
  modelPacks!: Table<ModelPackRecord, string>;
  servers!: Table<RemoteServerConfig, string>;
  ebooks!: Table<EbookDocument, string>;
  ebookSyncMaps!: Table<EbookSyncMap, string>;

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
    this.version(2).stores({
      subtitles: 'key, bookId, chapterIndex',
      bookRules: 'bookId',
      modelPacks: 'id, status'
    });
    this.version(3).stores({
      servers: 'id, kind, label'
    });
    this.version(4).stores({
      ebooks: 'id, bookId, lang, format',
      ebookSyncMaps: 'key, bookId, lang'
    });
    this.version(5).stores({
      progress: 'bookId, updatedAt, status, fileFingerprint',
      localBlobs: 'key, bookId'
    });
    this.on('versionchange', () => {
      this.close();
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

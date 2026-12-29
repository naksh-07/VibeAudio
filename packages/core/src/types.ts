export type BookSourceKind = 'cloud' | 'local';
export type BookStatus = 'new' | 'started' | 'finished';
export type ThemePreference = 'system' | 'light' | 'dark';
export type SkipSilenceLevel = 'off' | 'gentle' | 'normal' | 'aggressive';

export interface ChapterItem {
  index: number;
  name: string;
  url: string;
  /** Offset in ms when a single M4B/M4A file contains multiple embedded chapters */
  startMs?: number;
  /** Duration in ms when known */
  durationMs?: number;
  /** Single-file container identifier (local M4B/M4A URI or filename) */
  sourceUri?: string;
  section?: string;
  sizeBytes?: number;
  mimeType?: string;
}

export interface AudiobookItem {
  bookId: string;
  title: string;
  author: string;
  cover: string;
  genre: string;
  moods: string[];
  description?: string;
  sourceKind: BookSourceKind;
  totalChapters: number;
  /** Safe encoded URL to detail JSON (cloud books) */
  dataPath?: string;
  /** Persistent Android SAF tree URI or local folder identifier */
  localFolderUri?: string;
  chapters: ChapterItem[];
  chaptersEn?: ChapterItem[];
  addedAt?: string;
}

export interface BookProgress {
  bookId: string;
  sourceKind: BookSourceKind;
  chapterIndex: number;
  positionMs: number;
  durationMs: number;
  totalChapters: number;
  status: BookStatus;
  manualStatus?: BookStatus | null;
  playbackSpeed: number;
  updatedAt: string;
}

export interface BookmarkItem {
  id: string;
  bookId: string;
  chapterIndex: number;
  positionMs: number;
  label: string;
  note: string;
  createdAt: string;
  deletedAt?: string | null;
}

export interface CharacterEntry {
  id: string;
  bookId: string;
  name: string;
  roleNote: string;
  updatedAt: string;
}

export interface HistoryJumpEntry {
  id: string;
  bookId: string;
  chapterIndex: number;
  positionMs: number;
  reason: 'seek' | 'chapter' | 'auto_rewind' | 'bookmark' | 'sleep';
  timestamp: string;
}

export interface ListeningSession {
  id: string;
  bookId: string;
  dayIso: string; // YYYY-MM-DD
  listenedMs: number;
  updatedAt: string;
}

export interface EqPreset {
  id: string;
  label: string;
  /** Gain in dB for 60Hz, 250Hz, 1kHz, 4kHz, 16kHz */
  bands: [number, number, number, number, number];
}

export interface AudioEffectsConfig {
  presetId: string;
  bands: [number, number, number, number, number];
  /** 0 to +15 dB boost (safe limiter always engaged) */
  volumeBoostDb: number;
  skipSilence: SkipSilenceLevel;
  autoRewindEnabled: boolean;
  shakeToResetSleep: boolean;
  skipBackSec: number;
  skipForwardSec: number;
}

export interface OfflineChapterState {
  bookId: string;
  chapterIndex: number;
  status: 'not_downloaded' | 'queued' | 'downloading' | 'downloaded' | 'failed';
  localUri?: string;
  sizeBytes?: number;
  progressPercent?: number;
  error?: string;
  downloadedAt?: string;
}

export interface BackupPayload {
  schemaVersion: 2;
  exportedAt: string;
  progress: BookProgress[];
  bookmarks: BookmarkItem[];
  characters: CharacterEntry[];
  listeningSessions: ListeningSession[];
  settings: Record<string, unknown>;
}

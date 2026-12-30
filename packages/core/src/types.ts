export type BookSourceKind = 'cloud' | 'local';
export type BookStatus = 'new' | 'started' | 'finished';
export type ThemePreference = 'system' | 'light' | 'dark' | 'amoled';
export type SkipSilenceLevel = 'off' | 'gentle' | 'normal' | 'aggressive';
export type DenoiseMode = 'off' | 'light' | 'studio';
export type RepeatMode = 'off' | 'file' | 'book';
export type EndOfBookAction = 'library' | 'queue_next' | 'autoplay_next' | 'autoplay_preserve_dsp';
export type ProgressReadoutMode = 'chapter_left' | 'book_left' | 'percent' | 'elapsed_total' | 'files';
export type HeadsetAction = 'none' | 'play_pause' | 'seek_back' | 'seek_back_big' | 'seek_fwd' | 'seek_fwd_big' | 'prev_chapter' | 'next_chapter' | 'bookmark' | 'toggle_speed';
export type TiltAction = 'none' | 'seek_back' | 'seek_fwd' | 'bookmark';
export type CompanionDocType = 'pdf' | 'epub' | 'txt' | 'srt' | 'cue' | 'json';

export interface CompanionDoc {
  name: string;
  uri: string;
  type: CompanionDocType;
}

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
  /** Source of chapter marker metadata (e.g. M4B, ID3, OverDrive, Libby, CUE) */
  sourceBadge?: string;
  section?: string;
  sizeBytes?: number;
  mimeType?: string;
}

export interface AudiobookItem {
  bookId: string;
  title: string;
  author: string;
  narrator?: string;
  series?: string;
  seriesIndex?: number;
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
  /** Rename-proof SHA-256 fingerprint of first 64KB + size + duration */
  fileFingerprint?: string;
  /** Discovered companion docs (.srt, .pdf, .epub, info.txt, .cue, openbook.json) */
  companionDocs?: CompanionDoc[];
  chapters: ChapterItem[];
  chaptersEn?: ChapterItem[];
  /** Preserved Hindi/default chapter list when viewing bilingual `chaptersEn` */
  chaptersHi?: ChapterItem[];
  addedAt?: string;
}

export interface BookProgress {
  bookId: string;
  sourceKind: BookSourceKind;
  fileFingerprint?: string;
  chapterIndex: number;
  positionMs: number;
  durationMs: number;
  totalChapters: number;
  status: BookStatus;
  manualStatus?: BookStatus | null;
  activeAudioLang?: 'hi' | 'en';
  playbackSpeed: number;
  updatedAt: string;
}

export interface BookmarkItem {
  id: string;
  bookId: string;
  chapterIndex: number;
  fileName?: string;
  positionMs: number;
  label: string;
  note: string;
  quoteText?: string;
  createdAt: string;
  deletedAt?: string | null;
}

export interface CharacterEntry {
  id: string;
  bookId: string;
  name: string;
  roleNote: string;
  firstHeardChapterIndex?: number;
  firstHeardMs?: number;
  seriesTag?: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface HistoryJumpEntry {
  id: string;
  bookId: string;
  chapterIndex: number;
  positionMs: number;
  reason: 'play' | 'pause' | 'seek' | 'chapter' | 'auto_rewind' | 'bookmark' | 'sleep';
  timestamp: string;
}

export interface ListeningSession {
  id: string;
  bookId: string;
  dayIso: string; // YYYY-MM-DD
  listenedMs: number;
  savedBySpeedMs?: number;
  savedBySilenceMs?: number;
  updatedAt: string;
}

export interface EqPreset {
  id: string;
  label: string;
  /** Gain in dB for 60Hz, 230Hz, 910Hz, 4kHz, 14kHz */
  bands: [number, number, number, number, number];
}

export interface SleepScheduleConfig {
  enabled: boolean;
  startHHMM: string;
  endHHMM: string;
  offInAuto: boolean;
}

export interface HeadsetButtonMap {
  doubleTap: HeadsetAction;
  tripleTap: HeadsetAction;
  quadTap: HeadsetAction;
  btSwap: boolean;
}

export interface AudioEffectsConfig {
  presetId: string;
  bands: [number, number, number, number, number];
  /** 0 to +15 dB boost (safe limiter always engaged) */
  volumeBoostDb: number;
  /** Overcast-style dynamic vocal compression / leveling via DynamicsProcessing */
  voiceBoost: boolean;
  /** Independent pitch shift in semitones (-6..+6) */
  pitchSemitones: number;
  /** Neural speech denoising (Light=GTCRN, Studio=DPDFNet baseline) */
  denoiseMode: DenoiseMode;
  mono: boolean;
  /** -1 (Full Left) .. 0 (Center) .. +1 (Full Right) */
  balance: number;
  /** Procedural ultra-low noise floor preventing Bluetooth A2DP word clipping */
  antiBtClip: boolean;
  skipSilence: SkipSilenceLevel;
  autoRewindEnabled: boolean;
  autoRewindMaxSec: number;
  savedAltSpeed: number;
  customEqPresets: EqPreset[];
  shakeToResetSleep: boolean;
  shakeSensitivityG: number;
  shakeWindow: 'always' | 'fadeout';
  flipToPause: boolean;
  tiltLeftAction: TiltAction;
  tiltRightAction: TiltAction;
  sleepSchedule: SleepScheduleConfig;
  fadeoutChime: boolean;
  headsetMap: HeadsetButtonMap;
  skipBackSec: number;
  skipForwardSec: number;
  skipBigBackSec: number;
  skipBigForwardSec: number;
}

export interface PerBookRules {
  bookId: string;
  skipIntroSec: number;
  skipOutroSec: number;
  repeatMode: RepeatMode;
  repeatCount: number; // 0 = infinite
  endOfBookAction: EndOfBookAction;
  showId3Titles: boolean;
}

export interface SubtitleCue {
  index: number;
  startMs: number;
  endMs: number;
  text: string;
  lang?: string;
}

export interface ModelPackDescriptor {
  id: string;
  name: string;
  repoId: string;
  script: 'en-hi' | 'hi' | 'hinglish' | 'denoise';
  runtime: 'sherpa-onnx' | 'whisper.cpp' | 'onnxruntime';
  sizeMb: number;
  quant: string;
  license: string;
  recommended?: boolean;
  chargingOnly?: boolean;
  description: string;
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

export type ServerKind = 'audiobookshelf' | 'opds' | 'webdav';

export interface RemoteServerConfig {
  id: string;
  kind: ServerKind;
  label: string;
  baseUrl: string;
  allowLanHttp: boolean;
  username?: string;
  lastSyncedAt?: string;
}

export interface OpusConversionOptions {
  folderUri: string;
  bitrateKbps: 24 | 32 | 48;
  keepOriginals: boolean;
  minBatteryPct: number;
  preserveCovers: boolean;
}

export interface TagEditPayload {
  uri: string;
  title: string;
  author: string;
  narrator?: string;
  series?: string;
  year?: string;
  comment?: string;
}

export interface BackupPayload {
  schemaVersion: 2 | 3;
  exportedAt: string;
  progress: BookProgress[];
  bookmarks: BookmarkItem[];
  characters: CharacterEntry[];
  listeningSessions: ListeningSession[];
  bookRules?: PerBookRules[];
  subtitles?: Array<{ key: string; bookId: string; chapterIndex: number; lang?: string; srtText: string; updatedAt: string }>;
  ebooks?: unknown[];
  ebookSyncMaps?: unknown[];
  history?: HistoryJumpEntry[];
  servers?: RemoteServerConfig[];
  settings: Record<string, unknown>;
}

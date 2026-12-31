import type {
  AudioEffectsConfig,
  AudiobookItem,
  ChapterItem,
  CompanionDoc,
  HistoryJumpEntry,
  PerBookRules
} from '@vibeaudio/core';

export type AudioRouteType = 'bt_a2dp' | 'bt_le' | 'wired' | 'speaker';

export interface PlaybackSnapshot {
  bookId?: string;
  isPlaying: boolean;
  isBuffering: boolean;
  positionMs: number;
  durationMs: number;
  speed: number;
  chapterIndex: number;
  error: string | null;
  wallClockMs?: number;
  audioRoute?: AudioRouteType;
  skippedSilenceMs?: number;
}

export interface AudioTrackMeta {
  bookId: string;
  title: string;
  author: string;
  chapterName: string;
  chapterIndex: number;
  totalChapters: number;
  coverUrl: string;
  url: string;
  startOffsetMs?: number;
  durationMs?: number;
  clipChapter?: boolean;
  isLocal?: boolean;
}

export interface AudioEngineAdapter {
  readonly kind: 'web' | 'native-media3';
  loadAndPlay(track: AudioTrackMeta, startMs: number, autoPlay: boolean): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seekTo(ms: number): Promise<void>;
  setSpeed(speed: number, pitchRatio?: number): Promise<void>;
  setVolume(volume: number): Promise<void>; // 0.0 – 1.0 (used for sleep fadeout)
  applyEffects(config: AudioEffectsConfig): Promise<void>;
  setBookRules?(rules: PerBookRules): Promise<void>;
  setScrubbingMode?(enabled: boolean): Promise<void>;
  setFastSyncPolling?(enabled: boolean): Promise<void>;
  previewSeek?(deltaMs: number): Promise<void>;
  getSnapshot(): PlaybackSnapshot;
  subscribe(listener: (snap: PlaybackSnapshot) => void): () => void;
  onChapterEnded(listener: () => void): () => void;
  onRemoteCommand(
    listener: (cmd: 'play' | 'pause' | 'next' | 'prev' | 'seekBack' | 'seekForward' | 'bookmark' | 'toggleSpeed') => void
  ): () => void;
  onHistoryEvent?(listener: (ev: Omit<HistoryJumpEntry, 'id'>) => void): () => void;
  dispose(): void;
}

export interface SafFolderRecord {
  uri: string;
  label: string;
  addedAt: string;
  bookCount: number;
}

export interface ScannedLocalBook extends AudiobookItem {
  localFolderUri: string;
  chapters: ChapterItem[];
  companionDocs?: CompanionDoc[];
  fileFingerprint?: string;
}

export interface LocalLibraryAdapter {
  readonly isNative: boolean;
  pickFolder(): Promise<SafFolderRecord | null>;
  pickAudioFiles(): Promise<File[] | null>;
  scanFolder(folderUri: string): Promise<ScannedLocalBook[]>;
  importSingleFileCopy?(uri: string, bookId: string): Promise<string | null>;
  createNoMedia?(rootUri: string): Promise<boolean>;
  fingerprintFile?(opts: string | { uri: string; sizeBytes?: number; durationMs?: number }): Promise<string | null>;
  writeTextSidecar?(folderUri: string, filename: string, content: string): Promise<boolean>;
  readTextSidecar?(folderUri: string, filename: string): Promise<string | null>;
  deleteFinishedFiles?(
    uris: string[],
    includeBookmarked: boolean
  ): Promise<{ deletedCount: number; deletedUris: string[] }>;
}

export interface DownloadProgressEvent {
  bookId: string;
  chapterIndex: number;
  progressPercent: number;
  status: 'queued' | 'downloading' | 'downloaded' | 'failed';
  localUri?: string;
  sizeBytes?: number;
  error?: string;
}

export interface ModelPackState {
  id: string;
  status: 'not_downloaded' | 'downloading' | 'ready' | 'error';
  downloadedBytes: number;
  percent?: number;
  error?: string;
}

export interface RagSearchHit {
  chapterIndex: number;
  startMs: number;
  endMs: number;
  text: string;
}

/** Phase 2 native contract for `k2-fsa/sherpa-onnx` + Silero VAD + GTCRN + Spoiler-Free FTS5 RAG. */
export interface VibeAiAdapter {
  readonly supported: boolean;
  listModelPacks(): Promise<{ supported: boolean; states: Record<string, ModelPackState>; denoiseMode: string }>;
  downloadModelPack(id: string): Promise<{ ok: boolean; reason?: string }>;
  cancelModelDownload(id: string): Promise<{ ok: boolean }>;
  deleteModelPack(id: string): Promise<{ ok: boolean }>;
  setDenoiseMode(mode: 'off' | 'light' | 'studio'): Promise<{ ok: boolean; mode: string; reason?: string }>;
  getCachedSrt(bookId: string, chapterIndex: number): Promise<{ found: boolean; srt?: string }>;
  clearCachedSrt(bookId: string, chapterIndex: number): Promise<boolean>;
  startLookaheadSubtitles(opts: {
    bookId: string;
    chapterIndex: number;
    fileUri: string;
    lang: string;
    modelId: string;
    startMs: number;
    chapterOffsetMs?: number;
    lookaheadSec: number;
    keepRecognizerLoaded?: boolean;
    replaceExisting?: boolean;
  }): Promise<{ ok: boolean; reason?: string }>;
  stopLookaheadSubtitles(): Promise<void>;
  releaseAsrMemory?: () => Promise<void>;
  indexBookCues(bookId: string, chapterIndex: number, cues: Array<{ startMs: number; endMs: number; text: string }>): Promise<number>;
  querySpoilerFreeRag(opts: {
    bookId: string;
    maxChapterIndex: number;
    maxPositionMs: number;
    query: string;
    limit?: number;
  }): Promise<{ supported: boolean; answer: string; totalIndexed: number; hits: RagSearchHit[] }>;
  onDownloadProgress(
    listener: (ev: { id: string; percent: number; status: 'downloading' | 'ready' | 'error'; downloadedBytes?: number; error?: string }) => void
  ): () => void;
  onSubtitleCue(
    listener: (ev: { bookId: string; chapterIndex: number; index: number; startMs: number; endMs: number; text: string }) => void
  ): () => void;
  onSubtitleStatus(
    listener: (ev: { bookId: string; chapterIndex: number; status: string; message: string }) => void
  ): () => void;
}

export interface OpusProgressEvent {
  status: 'converting' | 'done' | 'finished';
  index?: number;
  total?: number;
  fileName?: string;
  savedBytes?: number;
  converted?: number;
  skipped?: number;
  failed?: number;
  reason?: string;
}

export interface UsbBackupProgressEvent {
  status: 'running' | 'finished';
  copied: number;
  skipped: number;
  failed?: number;
  fileName?: string;
  copiedBytes: number;
  reason?: string;
}

/** Phase 2/3 native contract for `ffmpeg-kit-audio:8.1.7`, Tag Editor, USB Drive backup, LAN Cast & Overnight SRT. */
export interface VibeToolsAdapter {
  readonly supported: boolean;
  exportAudioClip(opts: {
    fileUri: string;
    startMs: number;
    endMs: number;
    format: 'm4a' | 'opus';
    share?: boolean;
  }): Promise<{ ok: boolean; fileUri?: string; sizeBytes?: number; durationMs?: number; reason?: string }>;
  convertMp3ToOpus(opts: {
    folderUri: string;
    bitrateKbps: number;
    keepOriginals: boolean;
    minBatteryPct: number;
    preserveCovers: boolean;
  }): Promise<{ ok: boolean; started?: boolean; reason?: string }>;
  cancelOpusBatch(): Promise<void>;
  runUsbBackup(opts: {
    rootUri: string;
    targetUri: string;
    backupJson?: string;
  }): Promise<{ ok: boolean; started?: boolean; reason?: string }>;
  cancelUsbBackup(): Promise<void>;
  editAudioTags(opts: {
    uri: string;
    title: string;
    author: string;
    narrator?: string;
    series?: string;
    year?: string;
    comment?: string;
  }): Promise<{ ok: boolean; reason?: string }>;
  startCastServer(opts: { fileUri: string; mimeType?: string }): Promise<{ ok: boolean; url?: string; reason?: string }>;
  stopCastServer(): Promise<void>;
  scheduleOvernightSrt(opts: {
    bookId: string;
    chapterIndex: number;
    fileUri: string;
    modelId: string;
    lang: string;
    maxSec?: number;
    startOffsetMs?: number;
  }): Promise<{ ok: boolean; reason?: string }>;
  getOvernightSrtStatus?(opts: {
    bookId: string;
    chapterIndex: number;
  }): Promise<{ state: string; offsetMs?: number; modelId?: string; lang?: string }>;
  cancelOvernightSrt?(opts: {
    bookId: string;
    chapterIndex: number;
  }): Promise<{ ok: boolean }>;
  onOpusProgress(listener: (ev: OpusProgressEvent) => void): () => void;
  onUsbBackupProgress(listener: (ev: UsbBackupProgressEvent) => void): () => void;
}

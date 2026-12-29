import type {
  AudioEffectsConfig,
  AudiobookItem,
  ChapterItem,
  CompanionDoc,
  HistoryJumpEntry,
  ModelPackDescriptor,
  PerBookRules
} from '@vibeaudio/core';

export interface PlaybackSnapshot {
  isPlaying: boolean;
  isBuffering: boolean;
  positionMs: number;
  durationMs: number;
  speed: number;
  chapterIndex: number;
  error: string | null;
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
  fingerprintFile?(uri: string): Promise<string | null>;
  writeTextSidecar?(folderUri: string, filename: string, content: string): Promise<boolean>;
  readTextSidecar?(folderUri: string, filename: string): Promise<string | null>;
  deleteFinishedFiles?(uris: string[], includeBookmarked: boolean): Promise<number>;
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

/** Phase 2 native contract for `k2-fsa/sherpa-onnx` + Silero VAD + GTCRN/DeepFilterNet3 + Spoiler-Free RAG. */
export interface VibeAiAdapter {
  readonly supported: boolean;
  listModelPacks(): Promise<ModelPackDescriptor[]>;
  downloadModelPack(id: string): Promise<{ ok: boolean; reason?: string }>;
  deleteModelPack(id: string): Promise<{ ok: boolean }>;
  startLookaheadSubtitles(opts: { fileUri: string; lang: string; modelId: string; lookaheadSec: number }): Promise<{ ok: boolean; reason?: string }>;
  stopLookaheadSubtitles(): Promise<void>;
  querySpoilerFreeRag(opts: { bookId: string; maxPositionMs: number; query: string }): Promise<{ supported: boolean; answer: string }>;
}

/** Phase 2/3 native contract for `ffmpeg-kit-maintained:8.1.7`, Tag Editor, and USB Drive backup. */
export interface VibeToolsAdapter {
  readonly supported: boolean;
  exportAudioClip(opts: { fileUri: string; startMs: number; endMs: number; format: 'm4a' | 'opus' }): Promise<{ ok: boolean; reason?: string }>;
  convertMp3ToOpus(opts: { folderUri: string; bitrateKbps: number; keepExtension: boolean; minBatteryPct: number }): Promise<{ ok: boolean; reason?: string }>;
  runUsbBackup(opts: { rootUri: string; targetUri: string }): Promise<{ ok: boolean; reason?: string }>;
}

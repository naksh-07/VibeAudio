import type { AudioEffectsConfig, AudiobookItem, ChapterItem } from '@vibeaudio/core';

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
  setSpeed(speed: number): Promise<void>;
  setVolume(volume: number): Promise<void>; // 0.0 – 1.0 (used for sleep fadeout)
  applyEffects(config: AudioEffectsConfig): Promise<void>;
  getSnapshot(): PlaybackSnapshot;
  subscribe(listener: (snap: PlaybackSnapshot) => void): () => void;
  onChapterEnded(listener: () => void): () => void;
  onRemoteCommand(listener: (cmd: 'play' | 'pause' | 'next' | 'prev' | 'seekBack' | 'seekForward') => void): () => void;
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
}

export interface LocalLibraryAdapter {
  readonly isNative: boolean;
  pickFolder(): Promise<SafFolderRecord | null>;
  pickAudioFiles(): Promise<File[] | null>;
  scanFolder(folderUri: string): Promise<ScannedLocalBook[]>;
  importSingleFileCopy?(uri: string, bookId: string): Promise<string | null>;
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

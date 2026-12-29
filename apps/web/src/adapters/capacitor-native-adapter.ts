import { Capacitor, registerPlugin } from '@capacitor/core';
import type { AudioEffectsConfig } from '@vibeaudio/core';
import type {
  AudioEngineAdapter,
  AudioTrackMeta,
  DownloadProgressEvent,
  LocalLibraryAdapter,
  PlaybackSnapshot,
  SafFolderRecord,
  ScannedLocalBook
} from './contracts.ts';
import { WebAudioEngine } from './web-audio-engine.ts';

interface Media3PluginInterface {
  loadAndPlay(opts: {
    bookId: string;
    title: string;
    author: string;
    chapterName: string;
    chapterIndex: number;
    totalChapters: number;
    coverUrl: string;
    url: string;
    startOffsetMs: number;
    durationMs: number;
    startMs: number;
    autoPlay: boolean;
  }): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seekTo(opts: { ms: number }): Promise<void>;
  setSpeed(opts: { speed: number }): Promise<void>;
  setVolume(opts: { volume: number }): Promise<void>;
  applyEffects(opts: {
    bands: number[];
    volumeBoostDb: number;
    skipSilence: string;
    shakeToResetSleep: boolean;
  }): Promise<void>;
  setSleepShakeActive(opts: { active: boolean }): Promise<void>;
  getState(): Promise<PlaybackSnapshot>;
  updateWidget(opts: {
    bookId: string;
    title: string;
    author: string;
    chapterName: string;
    coverUrl: string;
    isPlaying: boolean;
    progressRatio: number;
  }): Promise<void>;
  addListener(
    eventName: 'playbackState' | 'chapterEnded' | 'remoteCommand' | 'shakeDetected',
    cb: (data: unknown) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

interface SafLibraryPluginInterface {
  pickFolder(): Promise<{ uri: string; label: string } | null>;
  scanFolder(opts: { uri: string }): Promise<{ books: ScannedLocalBook[] }>;
  importSingleFileCopy(opts: { uri: string; bookId: string }): Promise<{ localUri: string }>;
}

interface DownloadPluginInterface {
  enqueueChapter(opts: {
    bookId: string;
    chapterIndex: number;
    url: string;
    fileName: string;
  }): Promise<{ ok: boolean }>;
  deleteBookFiles(opts: { bookId: string }): Promise<{ deletedCount: number }>;
  deleteChapterFile(opts: { bookId: string; chapterIndex: number }): Promise<{ deleted: boolean }>;
  getStorageStats(): Promise<{ usedBytes: number; fileCount: number }>;
  addListener(
    eventName: 'downloadProgress',
    cb: (data: DownloadProgressEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export const isAndroidNative = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export const Media3Audio = registerPlugin<Media3PluginInterface>('Media3Audio');
export const SafLibrary = registerPlugin<SafLibraryPluginInterface>('SafLibrary');
export const VibeDownloader = registerPlugin<DownloadPluginInterface>('VibeDownloader');

/**
 * Native Android Media3 ExoPlayer Foreground Service adapter.
 * Runs in Kotlin MediaSessionService — survives lockscreen, Doze, OEM kills.
 */
export class NativeMedia3AudioEngine implements AudioEngineAdapter {
  readonly kind = 'native-media3' as const;

  private lastSnap: PlaybackSnapshot = {
    isPlaying: false,
    isBuffering: false,
    positionMs: 0,
    durationMs: 0,
    speed: 1,
    chapterIndex: 0,
    error: null
  };

  private snapListeners = new Set<(snap: PlaybackSnapshot) => void>();
  private endListeners = new Set<() => void>();
  private cmdListeners = new Set<(cmd: 'play' | 'pause' | 'next' | 'prev' | 'seekBack' | 'seekForward') => void>();
  private shakeListeners = new Set<() => void>();
  private bound = false;

  private async ensureListeners() {
    if (this.bound) return;
    this.bound = true;

    await Media3Audio.addListener('playbackState', (raw) => {
      const data = raw as Partial<PlaybackSnapshot>;
      this.lastSnap = { ...this.lastSnap, ...data };
      this.snapListeners.forEach((fn) => fn(this.lastSnap));
    });
    await Media3Audio.addListener('chapterEnded', () => {
      this.endListeners.forEach((fn) => fn());
    });
    await Media3Audio.addListener('remoteCommand', (raw) => {
      const cmd = (raw as { command?: string })?.command;
      if (cmd && ['play', 'pause', 'next', 'prev', 'seekBack', 'seekForward'].includes(cmd)) {
        this.cmdListeners.forEach((fn) => fn(cmd as 'play' | 'pause' | 'next' | 'prev' | 'seekBack' | 'seekForward'));
      }
    });
    await Media3Audio.addListener('shakeDetected', () => {
      this.shakeListeners.forEach((fn) => fn());
    });
  }

  onShakeDetected(listener: () => void): () => void {
    this.shakeListeners.add(listener);
    return () => this.shakeListeners.delete(listener);
  }

  async setSleepShakeActive(active: boolean) {
    await Media3Audio.setSleepShakeActive({ active }).catch(() => {});
  }

  async updateWidget(meta: {
    bookId: string;
    title: string;
    author: string;
    chapterName: string;
    coverUrl: string;
    isPlaying: boolean;
    progressRatio: number;
  }) {
    await Media3Audio.updateWidget(meta).catch(() => {});
  }

  async loadAndPlay(track: AudioTrackMeta, startMs: number, autoPlay: boolean): Promise<void> {
    await this.ensureListeners();
    await Media3Audio.loadAndPlay({
      bookId: track.bookId,
      title: track.title,
      author: track.author,
      chapterName: track.chapterName,
      chapterIndex: track.chapterIndex,
      totalChapters: track.totalChapters,
      coverUrl: track.coverUrl,
      url: track.url,
      startOffsetMs: track.startOffsetMs ?? 0,
      durationMs: track.durationMs ?? 0,
      startMs: Math.max(0, startMs),
      autoPlay
    });
  }

  async play(): Promise<void> {
    await this.ensureListeners();
    await Media3Audio.play();
  }

  async pause(): Promise<void> {
    await Media3Audio.pause();
  }

  async seekTo(ms: number): Promise<void> {
    await Media3Audio.seekTo({ ms: Math.max(0, Math.round(ms)) });
  }

  async setSpeed(speed: number): Promise<void> {
    await Media3Audio.setSpeed({ speed: Math.min(3.0, Math.max(0.5, speed)) });
  }

  async setVolume(volume: number): Promise<void> {
    await Media3Audio.setVolume({ volume: Math.min(1, Math.max(0, volume)) });
  }

  async applyEffects(config: AudioEffectsConfig): Promise<void> {
    await Media3Audio.applyEffects({
      bands: [...config.bands],
      volumeBoostDb: config.volumeBoostDb,
      skipSilence: config.skipSilence,
      shakeToResetSleep: config.shakeToResetSleep
    });
  }

  getSnapshot(): PlaybackSnapshot {
    return this.lastSnap;
  }

  subscribe(listener: (snap: PlaybackSnapshot) => void): () => void {
    this.ensureListeners().catch(() => {});
    this.snapListeners.add(listener);
    listener(this.lastSnap);
    return () => this.snapListeners.delete(listener);
  }

  onChapterEnded(listener: () => void): () => void {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  onRemoteCommand(listener: (cmd: 'play' | 'pause' | 'next' | 'prev' | 'seekBack' | 'seekForward') => void): () => void {
    this.cmdListeners.add(listener);
    return () => this.cmdListeners.delete(listener);
  }

  dispose(): void {
    this.snapListeners.clear();
    this.endListeners.clear();
    this.cmdListeners.clear();
    this.shakeListeners.clear();
  }
}

export function createAudioEngine(): AudioEngineAdapter {
  return isAndroidNative() ? new NativeMedia3AudioEngine() : new WebAudioEngine();
}

export function createLocalLibraryAdapter(): LocalLibraryAdapter {
  if (isAndroidNative()) {
    return {
      isNative: true,
      async pickFolder(): Promise<SafFolderRecord | null> {
        const picked = await SafLibrary.pickFolder();
        if (!picked?.uri) return null;
        return {
          uri: picked.uri,
          label: picked.label || 'Audiobooks',
          addedAt: new Date().toISOString(),
          bookCount: 0
        };
      },
      async pickAudioFiles(): Promise<File[] | null> {
        return null; // Native Android uses SAF folder picker
      },
      async scanFolder(folderUri: string): Promise<ScannedLocalBook[]> {
        const res = await SafLibrary.scanFolder({ uri: folderUri });
        return res?.books ?? [];
      },
      async importSingleFileCopy(uri: string, bookId: string): Promise<string | null> {
        const res = await SafLibrary.importSingleFileCopy({ uri, bookId });
        return res?.localUri ?? null;
      }
    };
  }

  return {
    isNative: false,
    async pickFolder() {
      return null;
    },
    async pickAudioFiles() {
      return null;
    },
    async scanFolder() {
      return [];
    }
  };
}

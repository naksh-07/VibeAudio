import { Capacitor, registerPlugin } from '@capacitor/core';
import { semitonesToPitchRatio, type AudioEffectsConfig, type HistoryJumpEntry, type PerBookRules } from '@vibeaudio/core';
import type {
  AudioEngineAdapter,
  AudioTrackMeta,
  DownloadProgressEvent,
  LocalLibraryAdapter,
  ModelPackState,
  OpusProgressEvent,
  PlaybackSnapshot,
  RagSearchHit,
  SafFolderRecord,
  ScannedLocalBook,
  UsbBackupProgressEvent,
  VibeAiAdapter,
  VibeToolsAdapter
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
    clipChapter?: boolean;
  }): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seekTo(opts: { ms: number }): Promise<void>;
  setSpeed(opts: { speed: number; pitch?: number }): Promise<void>;
  setVolume(opts: { volume: number }): Promise<void>;
  applyEffects(opts: {
    bands: number[];
    volumeBoostDb: number;
    voiceBoost: boolean;
    mono: boolean;
    balance: number;
    antiBtClip: boolean;
    skipSilence: string;
    autoRewindEnabled: boolean;
    autoRewindMaxSec: number;
    shakeToResetSleep: boolean;
    shakeSensitivityG: number;
    shakeWindow: string;
    flipToPause: boolean;
    tiltLeftAction: string;
    tiltRightAction: string;
    fadeoutChime: boolean;
    skipBackSec: number;
    skipForwardSec: number;
    skipBigBackSec: number;
    skipBigForwardSec: number;
    headsetMap: {
      doubleTap: string;
      tripleTap: string;
      quadTap: string;
      btSwap: boolean;
    };
    sleepSchedule: {
      enabled: boolean;
      startHHMM: string;
      endHHMM: string;
      offInAuto: boolean;
    };
  }): Promise<void>;
  setBookRules(opts: PerBookRules): Promise<void>;
  setScrubbingMode(opts: { enabled: boolean }): Promise<void>;
  setFastSyncPolling(opts: { enabled: boolean }): Promise<void>;
  previewSeek(opts: { deltaMs: number }): Promise<void>;
  setKeepScreenOn(opts: { enabled: boolean }): Promise<void>;
  setSleepTimer(opts: { minutes: number; endOfChapter: boolean }): Promise<void>;
  extendSleepTimer(opts: { extraMinutes: number }): Promise<void>;
  cancelSleepTimer(): Promise<void>;
  setOrientationLock(opts: { locked: boolean }): Promise<void>;
  getSystemInsets(): Promise<{ top: number; bottom: number }>;
  syncLibrarySnapshot(opts: { booksJson: string }): Promise<void>;
  getState(): Promise<PlaybackSnapshot>;
  updateWidget(opts: {
    bookId: string;
    title: string;
    author: string;
    chapterName: string;
    coverUrl: string;
    isPlaying: boolean;
    progressRatio: number;
    remainingText?: string;
  }): Promise<void>;
  addListener(
    eventName:
      | 'playbackState'
      | 'chapterEnded'
      | 'remoteCommand'
      | 'shakeDetected'
      | 'historyEvent'
      | 'autoRewindApplied'
      | 'gestureTriggered'
      | 'headsetMultiPress'
      | 'sleepStateChanged'
      | 'playbackError',
    cb: (data: unknown) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

interface SafLibraryPluginInterface {
  pickFolder(): Promise<{ uri: string; label: string } | null>;
  scanFolder(opts: { uri: string }): Promise<{ books: ScannedLocalBook[] }>;
  importSingleFileCopy(opts: { uri: string; bookId: string }): Promise<{ localUri: string }>;
  createNoMedia(opts: { rootUri: string }): Promise<{ ok: boolean }>;
  fingerprintFile(opts: { uri: string; sizeBytes?: number; durationMs?: number }): Promise<{ fingerprint: string }>;
  writeTextSidecar(opts: { folderUri: string; filename: string; content: string }): Promise<{ ok: boolean }>;
  readTextSidecar(opts: { folderUri: string; filename: string }): Promise<{ content: string | null }>;
  deleteFinishedFiles(opts: { uris: string[]; includeBookmarked: boolean }): Promise<{ deletedCount: number; deletedUris?: string[] }>;
  probeChapterDurations(opts: { uris: string[] }): Promise<{ durationsMs: number[] }>;
  listAppEbooks(): Promise<{ files: Array<{ fileName: string; bookId: string; lang: string; title: string; author: string; sizeBytes: number }> }>;
  readAppEbook(opts: { fileName: string }): Promise<{ found: boolean; fileName?: string; content?: string }>;
}

interface DownloadPluginInterface {
  enqueueChapter(opts: {
    bookId: string;
    chapterIndex: number;
    url: string;
    fileName: string;
  }): Promise<{ ok: boolean }>;
  cancelChapterDownload(opts: { bookId: string; chapterIndex: number }): Promise<{ ok: boolean }>;
  deleteBookFiles(opts: { bookId: string }): Promise<{ deletedCount: number }>;
  deleteChapterFile(opts: { bookId: string; chapterIndex: number }): Promise<{ deleted: boolean }>;
  getStorageStats(): Promise<{ usedBytes: number; fileCount: number }>;
  enforceCacheCap(opts: { maxBytes: number; protectBookId?: string; protectChapterIndex?: number }): Promise<{
    evictedCount: number;
    freedBytes: number;
    usedBytes: number;
    evictedItems?: Array<{ bookIdDir: string; chapterIndex: number }>;
  }>;
  addListener(
    eventName: 'downloadProgress',
    cb: (data: DownloadProgressEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export const isAndroidNative = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export const Media3Audio = registerPlugin<Media3PluginInterface>('Media3Audio');
export const SafLibrary = registerPlugin<SafLibraryPluginInterface>('SafLibrary');
export const VibeDownloader = registerPlugin<DownloadPluginInterface>('VibeDownloader');

interface VibeAiPluginInterface {
  listModelPacks(): Promise<{
    supported: boolean;
    packs: Array<{ id: string; status: 'ready' | 'not_downloaded'; downloadedBytes: number }>;
    denoiseMode: string;
  }>;
  downloadModelPack(opts: { id: string }): Promise<{ ok: boolean; started?: boolean; reason?: string }>;
  cancelModelDownload(opts: { id: string }): Promise<{ ok: boolean }>;
  deleteModelPack(opts: { id: string }): Promise<{ ok: boolean }>;
  setDenoiseMode(opts: { mode: string }): Promise<{ ok: boolean; mode: string; reason?: string }>;
  getCachedSrt(opts: { bookId: string; chapterIndex: number }): Promise<{ found: boolean; srt?: string }>;
  clearCachedSrt(opts: { bookId: string; chapterIndex: number }): Promise<{ cleared: boolean }>;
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
  stopLookaheadSubtitles(): Promise<{ ok: boolean }>;
  releaseAsrMemory(): Promise<{ ok: boolean }>;
  indexBookCues(opts: {
    bookId: string;
    chapterIndex: number;
    cues: Array<{ startMs: number; endMs: number; text: string }>;
  }): Promise<{ indexed: number }>;
  querySpoilerFreeRag(opts: {
    bookId: string;
    maxChapterIndex: number;
    maxPositionMs: number;
    query: string;
    limit?: number;
  }): Promise<{ supported: boolean; totalIndexed: number; answer: string; hits: RagSearchHit[] }>;
  addListener(
    eventName: 'modelDownloadProgress' | 'subtitleCue' | 'subtitleStatus',
    cb: (data: unknown) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

interface VibeToolsPluginInterface {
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
  cancelOpusBatch(): Promise<{ ok: boolean }>;
  runUsbBackup(opts: {
    rootUri: string;
    targetUri: string;
    backupJson?: string;
  }): Promise<{ ok: boolean; started?: boolean; reason?: string }>;
  cancelUsbBackup(): Promise<{ ok: boolean }>;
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
  stopCastServer(): Promise<{ ok: boolean }>;
  scheduleOvernightSrt(opts: {
    bookId: string;
    chapterIndex: number;
    fileUri: string;
    modelId: string;
    lang: string;
    maxSec?: number;
    startOffsetMs?: number;
  }): Promise<{ ok: boolean; reason?: string }>;
  getOvernightSrtStatus(opts: {
    bookId: string;
    chapterIndex: number;
  }): Promise<{ state: string; offsetMs?: number; modelId?: string; lang?: string }>;
  cancelOvernightSrt(opts: {
    bookId: string;
    chapterIndex: number;
  }): Promise<{ ok: boolean }>;
  getTaskerSecurity(): Promise<{ hasToken: boolean; requireTokenForAll: boolean }>;
  setTaskerSecurity(opts: { token?: string; requireTokenForAll?: boolean }): Promise<{ ok: boolean }>;
  saveAndShareFile(opts: { filename: string; mimeType: string; base64: string }): Promise<{ ok: boolean; uri?: string; reason?: string }>;
  addListener(
    eventName: 'opusProgress' | 'usbBackupProgress',
    cb: (data: unknown) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export const VibeAi = registerPlugin<VibeAiPluginInterface>('VibeAi');
export const VibeTools = registerPlugin<VibeToolsPluginInterface>('VibeTools');

/**
 * Native Android Media3 1.8.0 ExoPlayer Foreground MediaLibraryService adapter.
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
  private cmdListeners = new Set<
    (cmd: 'play' | 'pause' | 'next' | 'prev' | 'seekBack' | 'seekForward' | 'bookmark' | 'toggleSpeed') => void
  >();
  private shakeListeners = new Set<() => void>();
  private historyListeners = new Set<(ev: Omit<HistoryJumpEntry, 'id'>) => void>();
  private autoRewindListeners = new Set<(rewindMs: number, pauseGapMs: number, previousPosMs?: number) => void>();
  private gestureListeners = new Set<(action: string) => void>();
  private sleepListeners = new Set<(ev: { active: boolean; mode: 'minutes' | 'end_of_chapter'; endsAtMs: number; graceUntilMs: number }) => void>();
  private errorListeners = new Set<(message: string) => void>();
  private listenerHandles: Array<{ remove: () => Promise<void> }> = [];
  private lastRequestedSpeed = 1.0;
  private listenersPromise: Promise<void> | null = null;
  private disposed = false;

  private ensureListeners(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.listenersPromise) return this.listenersPromise;

    this.listenersPromise = (async () => {
      try {
      const handles = await Promise.all([
        Media3Audio.addListener('playbackState', (raw) => {
          const data = raw as Partial<PlaybackSnapshot>;
          this.lastSnap = {
            ...this.lastSnap,
            ...data,
            ...(typeof data.bookId === 'string' && data.bookId ? { bookId: data.bookId } : {}),
            ...(typeof data.chapterIndex === 'number' && Number.isFinite(data.chapterIndex)
              ? { chapterIndex: data.chapterIndex }
              : {})
          };
          this.snapListeners.forEach((fn) => fn(this.lastSnap));
        }),
        Media3Audio.addListener('chapterEnded', () => {
          this.endListeners.forEach((fn) => fn());
        }),
        Media3Audio.addListener('remoteCommand', (raw) => {
          const cmd = (raw as { command?: string })?.command;
          if (
            cmd &&
            ['play', 'pause', 'next', 'prev', 'seekBack', 'seekForward', 'bookmark', 'toggleSpeed'].includes(cmd)
          ) {
            this.cmdListeners.forEach((fn) =>
              fn(cmd as 'play' | 'pause' | 'next' | 'prev' | 'seekBack' | 'seekForward' | 'bookmark' | 'toggleSpeed')
            );
          }
        }),
        Media3Audio.addListener('shakeDetected', () => {
          this.shakeListeners.forEach((fn) => fn());
        }),
        Media3Audio.addListener('historyEvent', (raw) => {
          const ev = raw as Omit<HistoryJumpEntry, 'id'>;
          if (ev && typeof ev.positionMs === 'number') {
            this.historyListeners.forEach((fn) => fn(ev));
          }
        }),
        Media3Audio.addListener('autoRewindApplied', (raw) => {
          const ev = raw as { rewindMs?: number; pauseGapMs?: number; previousPosMs?: number };
          if (ev.rewindMs && ev.rewindMs > 0) {
            this.autoRewindListeners.forEach((fn) => fn(ev.rewindMs!, ev.pauseGapMs ?? 0, ev.previousPosMs));
          }
        }),
        Media3Audio.addListener('gestureTriggered', (raw) => {
          const action = (raw as { action?: string })?.action;
          if (action) this.gestureListeners.forEach((fn) => fn(action));
        }),
        Media3Audio.addListener('sleepStateChanged', (raw) => {
          const ev = raw as { active?: boolean; mode?: string; endsAtMs?: number; graceUntilMs?: number };
          this.sleepListeners.forEach((fn) =>
            fn({
              active: Boolean(ev?.active),
              mode: ev?.mode === 'end_of_chapter' ? 'end_of_chapter' : 'minutes',
              endsAtMs: ev?.endsAtMs ?? 0,
              graceUntilMs: ev?.graceUntilMs ?? 0
            })
          );
        }),
        Media3Audio.addListener('playbackError', (raw) => {
          const msg = (raw as { message?: string })?.message;
          if (msg) this.errorListeners.forEach((fn) => fn(msg));
        })
      ]);
      if (this.disposed) {
        await Promise.allSettled(handles.map((h) => h.remove()));
        this.listenerHandles = [];
        return;
      }
        this.listenerHandles = handles;
      } catch {
        this.listenersPromise = null;
      }
    })();

    return this.listenersPromise;
  }

  onSleepStateChanged(
    listener: (ev: { active: boolean; mode: 'minutes' | 'end_of_chapter'; endsAtMs: number; graceUntilMs: number }) => void
  ): () => void {
    this.sleepListeners.add(listener);
    return () => this.sleepListeners.delete(listener);
  }

  onPlaybackError(listener: (message: string) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  async setSleepTimer(minutes: number, endOfChapter = false) {
    await Media3Audio.setSleepTimer({ minutes, endOfChapter }).catch(() => {});
  }

  async extendSleepTimer(extraMinutes: number) {
    await Media3Audio.extendSleepTimer({ extraMinutes }).catch(() => {});
  }

  async cancelSleepTimer() {
    await Media3Audio.cancelSleepTimer().catch(() => {});
  }

  async setOrientationLock(locked: boolean) {
    await Media3Audio.setOrientationLock({ locked }).catch(() => {});
  }

  async getSystemInsets(): Promise<{ top: number; bottom: number }> {
    try {
      return await Media3Audio.getSystemInsets();
    } catch {
      return { top: 0, bottom: 0 };
    }
  }

  onShakeDetected(listener: () => void): () => void {
    this.shakeListeners.add(listener);
    return () => this.shakeListeners.delete(listener);
  }

  onHistoryEvent(listener: (ev: Omit<HistoryJumpEntry, 'id'>) => void): () => void {
    this.historyListeners.add(listener);
    return () => this.historyListeners.delete(listener);
  }

  onAutoRewindApplied(listener: (rewindMs: number, pauseGapMs: number, previousPosMs?: number) => void): () => void {
    this.autoRewindListeners.add(listener);
    return () => this.autoRewindListeners.delete(listener);
  }

  onGestureTriggered(listener: (action: string) => void): () => void {
    this.gestureListeners.add(listener);
    return () => this.gestureListeners.delete(listener);
  }

  async setKeepScreenOn(enabled: boolean) {
    await Media3Audio.setKeepScreenOn({ enabled }).catch(() => {});
  }

  async syncLibrarySnapshot(books: Array<{ bookId: string; title: string; author: string; status: string; cover: string; url: string; chapterName: string }>) {
    await Media3Audio.syncLibrarySnapshot({ booksJson: JSON.stringify(books) }).catch(() => {});
  }

  async setBookRules(rules: PerBookRules): Promise<void> {
    await Media3Audio.setBookRules(rules).catch(() => {});
  }

  async setScrubbingMode(enabled: boolean): Promise<void> {
    await Media3Audio.setScrubbingMode({ enabled }).catch(() => {});
  }

  async setFastSyncPolling(enabled: boolean): Promise<void> {
    await Media3Audio.setFastSyncPolling({ enabled }).catch(() => {});
  }

  async previewSeek(deltaMs: number): Promise<void> {
    await Media3Audio.previewSeek({ deltaMs }).catch(() => {});
  }

  async updateWidget(meta: {
    bookId: string;
    title: string;
    author: string;
    chapterName: string;
    coverUrl: string;
    isPlaying: boolean;
    progressRatio: number;
    remainingText?: string;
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
      autoPlay,
      clipChapter: Boolean(track.clipChapter)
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

  async setSpeed(speed: number, pitchRatio = 1.0): Promise<void> {
    const clampedSpeed = Math.min(3.0, Math.max(0.5, speed));
    this.lastRequestedSpeed = clampedSpeed;
    await Media3Audio.setSpeed({
      speed: clampedSpeed,
      pitch: Math.min(1.5, Math.max(0.65, pitchRatio))
    });
  }

  async setVolume(volume: number): Promise<void> {
    await Media3Audio.setVolume({ volume: Math.min(1, Math.max(0, volume)) });
  }

  async applyEffects(config: AudioEffectsConfig): Promise<void> {
    await Media3Audio.applyEffects({
      bands: [...config.bands],
      volumeBoostDb: config.volumeBoostDb,
      voiceBoost: config.voiceBoost,
      mono: config.mono,
      balance: config.balance,
      antiBtClip: config.antiBtClip,
      skipSilence: config.skipSilence,
      autoRewindEnabled: config.autoRewindEnabled,
      autoRewindMaxSec: config.autoRewindMaxSec,
      shakeToResetSleep: config.shakeToResetSleep,
      shakeSensitivityG: config.shakeSensitivityG,
      shakeWindow: config.shakeWindow,
      flipToPause: config.flipToPause,
      tiltLeftAction: config.tiltLeftAction,
      tiltRightAction: config.tiltRightAction,
      fadeoutChime: config.fadeoutChime,
      skipBackSec: config.skipBackSec,
      skipForwardSec: config.skipForwardSec,
      skipBigBackSec: config.skipBigBackSec,
      skipBigForwardSec: config.skipBigForwardSec,
      headsetMap: { ...config.headsetMap },
      sleepSchedule: { ...config.sleepSchedule }
    });
    const pitch = semitonesToPitchRatio(config.pitchSemitones);
    await Media3Audio.setSpeed({
      speed: this.lastRequestedSpeed,
      pitch
    }).catch(() => {});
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

  onRemoteCommand(
    listener: (cmd: 'play' | 'pause' | 'next' | 'prev' | 'seekBack' | 'seekForward' | 'bookmark' | 'toggleSpeed') => void
  ): () => void {
    this.cmdListeners.add(listener);
    return () => this.cmdListeners.delete(listener);
  }

  dispose(): void {
    this.disposed = true;
    this.listenerHandles.forEach((h) => h.remove().catch(() => {}));
    this.listenerHandles = [];
    this.listenersPromise = null;
    this.snapListeners.clear();
    this.endListeners.clear();
    this.cmdListeners.clear();
    this.shakeListeners.clear();
    this.historyListeners.clear();
    this.autoRewindListeners.clear();
    this.gestureListeners.clear();
    this.sleepListeners.clear();
    this.errorListeners.clear();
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
        return null;
      },
      async scanFolder(folderUri: string): Promise<ScannedLocalBook[]> {
        const res = await SafLibrary.scanFolder({ uri: folderUri });
        return res?.books ?? [];
      },
      async importSingleFileCopy(uri: string, bookId: string): Promise<string | null> {
        const res = await SafLibrary.importSingleFileCopy({ uri, bookId });
        return res?.localUri ?? null;
      },
      async createNoMedia(rootUri: string): Promise<boolean> {
        const res = await SafLibrary.createNoMedia({ rootUri });
        return Boolean(res?.ok);
      },
      async fingerprintFile(opts: string | { uri: string; sizeBytes?: number; durationMs?: number }): Promise<string | null> {
        const payload = typeof opts === 'string' ? { uri: opts } : opts;
        const res = await SafLibrary.fingerprintFile(payload);
        return res?.fingerprint ?? null;
      },
      async writeTextSidecar(folderUri: string, filename: string, content: string): Promise<boolean> {
        const res = await SafLibrary.writeTextSidecar({ folderUri, filename, content });
        return Boolean(res?.ok);
      },
      async readTextSidecar(folderUri: string, filename: string): Promise<string | null> {
        const res = await SafLibrary.readTextSidecar({ folderUri, filename });
        return res?.content ?? null;
      },
      async deleteFinishedFiles(
        uris: string[],
        includeBookmarked: boolean
      ): Promise<{ deletedCount: number; deletedUris: string[] }> {
        const res = await SafLibrary.deleteFinishedFiles({ uris, includeBookmarked });
        const deletedUris = Array.isArray(res?.deletedUris) ? res.deletedUris : [];
        return {
          deletedCount: res?.deletedCount ?? deletedUris.length,
          deletedUris
        };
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

const aiDownloadListeners = new Set<
  (ev: { id: string; percent: number; status: 'downloading' | 'ready' | 'error'; downloadedBytes?: number; error?: string }) => void
>();
const aiCueListeners = new Set<
  (ev: { bookId: string; chapterIndex: number; index: number; startMs: number; endMs: number; text: string }) => void
>();
const aiStatusListeners = new Set<
  (ev: { bookId: string; chapterIndex: number; status: string; message: string }) => void
>();
let aiListenersPromise: Promise<void> | null = null;

function ensureAiListeners(): Promise<void> {
  if (!isAndroidNative()) return Promise.resolve();
  if (!aiListenersPromise) {
    aiListenersPromise = Promise.all([
      VibeAi.addListener('modelDownloadProgress', (raw) => {
        const ev = raw as { id: string; percent: number; status: 'downloading' | 'ready' | 'error'; downloadedBytes?: number; error?: string };
        aiDownloadListeners.forEach((fn) => fn(ev));
      }),
      VibeAi.addListener('subtitleCue', (raw) => {
        const ev = raw as { bookId: string; chapterIndex: number; index: number; startMs: number; endMs: number; text: string };
        aiCueListeners.forEach((fn) => fn(ev));
      }),
      VibeAi.addListener('subtitleStatus', (raw) => {
        const ev = raw as { bookId: string; chapterIndex: number; status: string; message: string };
        aiStatusListeners.forEach((fn) => fn(ev));
      })
    ]).then(() => {}).catch(() => {
      aiListenersPromise = null;
    });
  }
  return aiListenersPromise;
}

export const vibeAiAdapter: VibeAiAdapter = {
  get supported() {
    return isAndroidNative();
  },
  async listModelPacks() {
    if (!isAndroidNative()) {
      return { supported: false, states: {}, denoiseMode: 'off' };
    }
    try {
      const res = await VibeAi.listModelPacks();
      const states: Record<string, ModelPackState> = {};
      for (const p of res.packs || []) {
        states[p.id] = { id: p.id, status: p.status, downloadedBytes: p.downloadedBytes };
      }
      return { supported: Boolean(res.supported), states, denoiseMode: res.denoiseMode || 'off' };
    } catch {
      return { supported: false, states: {}, denoiseMode: 'off' };
    }
  },
  async downloadModelPack(id) {
    if (!isAndroidNative()) {
      return { ok: false, reason: 'On-demand model downloads require the Android app.' };
    }
    await ensureAiListeners();
    try {
      return await VibeAi.downloadModelPack({ id });
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : 'Download failed' };
    }
  },
  async cancelModelDownload(id) {
    if (!isAndroidNative()) return { ok: false };
    return VibeAi.cancelModelDownload({ id }).catch(() => ({ ok: false }));
  },
  async deleteModelPack(id) {
    if (!isAndroidNative()) return { ok: false };
    return VibeAi.deleteModelPack({ id }).catch(() => ({ ok: false }));
  },
  async setDenoiseMode(mode) {
    if (!isAndroidNative()) {
      return { ok: false, mode: 'off', reason: 'Neural denoising runs natively on Android.' };
    }
    try {
      return await VibeAi.setDenoiseMode({ mode });
    } catch {
      return { ok: false, mode: 'off', reason: 'Failed to toggle denoiser.' };
    }
  },
  async getCachedSrt(bookId, chapterIndex) {
    if (!isAndroidNative()) return { found: false };
    return VibeAi.getCachedSrt({ bookId, chapterIndex }).catch(() => ({ found: false }));
  },
  async clearCachedSrt(bookId, chapterIndex) {
    if (!isAndroidNative()) return false;
    const res = await VibeAi.clearCachedSrt({ bookId, chapterIndex }).catch(() => ({ cleared: false }));
    return Boolean(res?.cleared);
  },
  async startLookaheadSubtitles(opts) {
    if (!isAndroidNative()) {
      return { ok: false, reason: 'Import a local .srt file in browser; live AI subtitles run on Android.' };
    }
    await ensureAiListeners();
    try {
      return await VibeAi.startLookaheadSubtitles(opts);
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : 'Unable to start AI subtitles' };
    }
  },
  async stopLookaheadSubtitles() {
    if (!isAndroidNative()) return;
    await VibeAi.stopLookaheadSubtitles().catch(() => {});
  },
  async releaseAsrMemory() {
    if (!isAndroidNative()) return;
    await VibeAi.releaseAsrMemory().catch(() => {});
  },
  async indexBookCues(bookId, chapterIndex, cues) {
    if (!isAndroidNative() || !cues.length) return 0;
    try {
      const res = await VibeAi.indexBookCues({ bookId, chapterIndex, cues });
      return res?.indexed ?? 0;
    } catch {
      return 0;
    }
  },
  async querySpoilerFreeRag(opts) {
    if (!isAndroidNative()) {
      return { supported: false, answer: 'Offline SQLite Index search runs natively on Android (browser uses in-memory .srt search).', totalIndexed: 0, hits: [] };
    }
    try {
      return await VibeAi.querySpoilerFreeRag(opts);
    } catch {
      return { supported: false, answer: 'Search unavailable.', totalIndexed: 0, hits: [] };
    }
  },
  onDownloadProgress(listener) {
    aiDownloadListeners.add(listener);
    ensureAiListeners().catch(() => {});
    return () => {
      aiDownloadListeners.delete(listener);
    };
  },
  onSubtitleCue(listener) {
    aiCueListeners.add(listener);
    ensureAiListeners().catch(() => {});
    return () => {
      aiCueListeners.delete(listener);
    };
  },
  onSubtitleStatus(listener) {
    aiStatusListeners.add(listener);
    ensureAiListeners().catch(() => {});
    return () => {
      aiStatusListeners.delete(listener);
    };
  }
};

const opusListeners = new Set<(ev: OpusProgressEvent) => void>();
const usbBackupListeners = new Set<(ev: UsbBackupProgressEvent) => void>();
let toolsListenersPromise: Promise<void> | null = null;

function ensureToolsListeners(): Promise<void> {
  if (!isAndroidNative()) return Promise.resolve();
  if (!toolsListenersPromise) {
    toolsListenersPromise = Promise.all([
      VibeTools.addListener('opusProgress', (raw) => {
        opusListeners.forEach((fn) => fn(raw as OpusProgressEvent));
      }),
      VibeTools.addListener('usbBackupProgress', (raw) => {
        usbBackupListeners.forEach((fn) => fn(raw as UsbBackupProgressEvent));
      })
    ]).then(() => {}).catch(() => {
      toolsListenersPromise = null;
    });
  }
  return toolsListenersPromise;
}

export const vibeToolsAdapter: VibeToolsAdapter = {
  get supported() {
    return isAndroidNative();
  },
  async exportAudioClip(opts) {
    if (!isAndroidNative()) {
      return { ok: false, reason: 'Audio clip export requires the Android app (FFmpeg).' };
    }
    try {
      return await VibeTools.exportAudioClip(opts);
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : 'Clip export failed' };
    }
  },
  async convertMp3ToOpus(opts) {
    if (!isAndroidNative()) {
      return { ok: false, reason: 'Batch MP3 → Opus converter runs natively on Android.' };
    }
    await ensureToolsListeners();
    return VibeTools.convertMp3ToOpus(opts).catch((e) => ({
      ok: false,
      reason: e instanceof Error ? e.message : 'Conversion failed'
    }));
  },
  async cancelOpusBatch() {
    if (!isAndroidNative()) return;
    await VibeTools.cancelOpusBatch().catch(() => {});
  },
  async runUsbBackup(opts) {
    if (!isAndroidNative()) {
      return { ok: false, reason: 'USB incremental backup runs natively on Android.' };
    }
    await ensureToolsListeners();
    return VibeTools.runUsbBackup(opts).catch((e) => ({
      ok: false,
      reason: e instanceof Error ? e.message : 'USB backup failed'
    }));
  },
  async cancelUsbBackup() {
    if (!isAndroidNative()) return;
    await VibeTools.cancelUsbBackup().catch(() => {});
  },
  async editAudioTags(opts) {
    if (!isAndroidNative()) {
      return { ok: false, reason: 'In-app tag writing requires the Android app.' };
    }
    return VibeTools.editAudioTags(opts).catch((e) => ({
      ok: false,
      reason: e instanceof Error ? e.message : 'Tag edit failed'
    }));
  },
  async startCastServer(opts) {
    if (!isAndroidNative()) {
      return { ok: false, reason: 'LAN / Cast stream server runs natively on Android.' };
    }
    return VibeTools.startCastServer(opts).catch((e) => ({
      ok: false,
      reason: e instanceof Error ? e.message : 'Could not start LAN stream'
    }));
  },
  async stopCastServer() {
    if (!isAndroidNative()) return;
    await VibeTools.stopCastServer().catch(() => {});
  },
  async scheduleOvernightSrt(opts) {
    if (!isAndroidNative()) {
      return { ok: false, reason: 'Overnight background transcription runs natively on Android.' };
    }
    return VibeTools.scheduleOvernightSrt(opts).catch((e) => ({
      ok: false,
      reason: e instanceof Error ? e.message : 'Could not schedule job'
    }));
  },
  async getOvernightSrtStatus(opts) {
    if (!isAndroidNative()) return { state: 'none' };
    return VibeTools.getOvernightSrtStatus(opts).catch(() => ({ state: 'none' }));
  },
  async cancelOvernightSrt(opts) {
    if (!isAndroidNative()) return { ok: false };
    return VibeTools.cancelOvernightSrt(opts).catch(() => ({ ok: false }));
  },
  onOpusProgress(listener) {
    opusListeners.add(listener);
    ensureToolsListeners().catch(() => {});
    return () => {
      opusListeners.delete(listener);
    };
  },
  onUsbBackupProgress(listener) {
    usbBackupListeners.add(listener);
    ensureToolsListeners().catch(() => {});
    return () => {
      usbBackupListeners.delete(listener);
    };
  }
};

import { create } from 'zustand';
import {
  DEFAULT_AUDIO_EFFECTS,
  DEFAULT_CATALOG_URL,
  EQ_PRESETS,
  computeAutoRewindMs,
  deriveBookStatus,
  mergeProgress,
  normalizeCatalogEntry,
  normalizeChapterList,
  pushHistoryJump,
  type AudioEffectsConfig,
  type AudiobookItem,
  type BookmarkItem,
  type BookProgress,
  type BookStatus,
  type CharacterEntry,
  type HistoryJumpEntry,
  type ListeningSession,
  type OfflineChapterState,
  type RawCatalogEntry,
  type ThemePreference
} from '@vibeaudio/core';
import { createAudioEngine, createLocalLibraryAdapter, isAndroidNative, NativeMedia3AudioEngine, VibeDownloader } from '../adapters/capacitor-native-adapter.ts';
import type { AudioEngineAdapter, SafFolderRecord } from '../adapters/contracts.ts';
import { db, getSetting, setSetting, todayIso } from '../adapters/local-db.ts';
import { flushSyncQueue, pullProgressFromCloud, pushAnnotationsToCloud, pushProgressToCloud } from '../adapters/sync-client.ts';
import { parseLocalFilesToBook } from '../domain/chapter-parser.ts';
import { extractCoverAmbient } from '../domain/cover-palette.ts';

export type AppTab = 'home' | 'library' | 'device' | 'stats';
export type PlayerSheetTab = 'chapters' | 'bookmarks' | 'characters';

interface SleepState {
  active: boolean;
  mode: 'minutes' | 'end_of_chapter';
  endsAtMs: number | null;
  remainingSec: number;
  graceUntilMs: number | null;
}

interface VibeStoreState {
  initialized: boolean;
  activeTab: AppTab;
  themePreference: ThemePreference;
  resolvedTheme: 'light' | 'dark';
  playerOpen: boolean;
  driveModeOpen: boolean;
  activeSheet: null | PlayerSheetTab | 'eq' | 'sleep';
  toastMessage: string | null;

  catalog: AudiobookItem[];
  catalogLoading: boolean;
  catalogError: string | null;
  localBooks: AudiobookItem[];
  safFolders: SafFolderRecord[];

  progressMap: Record<string, BookProgress>;
  bookmarksMap: Record<string, BookmarkItem[]>;
  charactersMap: Record<string, CharacterEntry[]>;
  historyStack: HistoryJumpEntry[];
  sessions: ListeningSession[];
  offlineMap: Record<string, OfflineChapterState>;

  currentBook: AudiobookItem | null;
  currentChapterIndex: number;
  isPlaying: boolean;
  isBuffering: boolean;
  positionMs: number;
  durationMs: number;
  playbackSpeed: number;
  ambientGlow: { light: string; dark: string };
  lastPausedAtMs: number | null;
  lastUndoAvailable: HistoryJumpEntry | null;

  effects: AudioEffectsConfig;
  sleep: SleepState;
  autoDeleteFinished: boolean;
  cacheCapGb: number;
  syncStatus: 'local' | 'synced' | 'pending' | 'error';

  init(): Promise<void>;
  setTab(tab: AppTab): void;
  setTheme(pref: ThemePreference): void;
  setPlayerOpen(open: boolean): void;
  setDriveModeOpen(open: boolean): void;
  setActiveSheet(sheet: VibeStoreState['activeSheet']): void;
  showToast(msg: string): void;

  refreshCatalog(force?: boolean): Promise<void>;
  openBook(book: AudiobookItem, chapterIndex?: number, autoPlay?: boolean): Promise<void>;
  togglePlayPause(): Promise<void>;
  seekTo(ms: number, recordJump?: boolean): Promise<void>;
  skipBy(deltaSec: number): Promise<void>;
  changeChapter(nextIndex: number, autoPlay?: boolean): Promise<void>;
  undoLastJump(): Promise<void>;
  setSpeed(speed: number): Promise<void>;
  setEffects(partial: Partial<AudioEffectsConfig>): Promise<void>;
  applyEqPreset(presetId: string): Promise<void>;
  setManualBookStatus(bookId: string, status: BookStatus | null): Promise<void>;
  setBookCover(bookId: string, coverUrl: string): Promise<void>;

  addBookmark(label?: string, note?: string): Promise<void>;
  deleteBookmark(bookId: string, id: string): Promise<void>;
  addCharacter(bookId: string, name: string, roleNote: string): Promise<void>;
  deleteCharacter(bookId: string, id: string): Promise<void>;

  startSleepTimer(minutes: number | 'end_of_chapter'): void;
  cancelSleepTimer(): void;

  importLocalFiles(files: File[], folderLabel?: string): Promise<void>;
  pickAndScanSafFolder(): Promise<void>;
  rescanSafFolders(): Promise<void>;
  downloadChapter(book: AudiobookItem, chapterIndex: number): Promise<void>;
  deleteOfflineBook(bookId: string): Promise<void>;

  setStoragePrefs(partial: { autoDeleteFinished?: boolean; cacheCapGb?: number }): Promise<void>;
  syncWithCloud(): Promise<void>;
}

const engine: AudioEngineAdapter = createAudioEngine();
const localLib = createLocalLibraryAdapter();

let sleepInterval: number | null = null;
let sessionAccumMs = 0;
let lastTickMs = Date.now();
let lastSavedProgressMs = 0;
let toastTimer: number | null = null;

function resolveSystemTheme(pref: ThemePreference): 'light' | 'dark' {
  if (pref === 'light' || pref === 'dark') return pref;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function applyDomTheme(theme: 'light' | 'dark') {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme);
  }
}

export const useVibeStore = create<VibeStoreState>((set, get) => ({
  initialized: false,
  activeTab: 'home',
  themePreference: 'system',
  resolvedTheme: resolveSystemTheme('system'),
  playerOpen: false,
  driveModeOpen: false,
  activeSheet: null,
  toastMessage: null,

  catalog: [],
  catalogLoading: false,
  catalogError: null,
  localBooks: [],
  safFolders: [],

  progressMap: {},
  bookmarksMap: {},
  charactersMap: {},
  historyStack: [],
  sessions: [],
  offlineMap: {},

  currentBook: null,
  currentChapterIndex: 0,
  isPlaying: false,
  isBuffering: false,
  positionMs: 0,
  durationMs: 0,
  playbackSpeed: 1,
  ambientGlow: { light: 'rgba(184, 83, 30, 0.18)', dark: 'rgba(226, 146, 76, 0.24)' },
  lastPausedAtMs: null,
  lastUndoAvailable: null,

  effects: DEFAULT_AUDIO_EFFECTS,
  sleep: { active: false, mode: 'minutes', endsAtMs: null, remainingSec: 0, graceUntilMs: null },
  autoDeleteFinished: false,
  cacheCapGb: 4,
  syncStatus: 'local',

  async init() {
    if (get().initialized) return;

    const [
      themePref,
      savedEffects,
      autoDel,
      capGb,
      cachedCat,
      savedLocalBooks,
      savedFolders,
      savedProg,
      savedBookmarks,
      savedChars,
      savedHistory,
      savedSessions,
      savedOffline,
      lastBookId
    ] = await Promise.all([
      getSetting<ThemePreference>('themePreference', 'system'),
      getSetting<AudioEffectsConfig>('audioEffects', DEFAULT_AUDIO_EFFECTS),
      getSetting<boolean>('autoDeleteFinished', false),
      getSetting<number>('cacheCapGb', 4),
      db.catalog.toArray(),
      db.localBooks.toArray(),
      db.safFolders.toArray(),
      db.progress.toArray(),
      db.bookmarks.toArray(),
      db.characters.toArray(),
      db.history.orderBy('timestamp').reverse().limit(30).toArray(),
      db.sessions.toArray(),
      db.offlineChapters.toArray(),
      getSetting<string>('lastBookId', '')
    ]);

    const resolvedTheme = resolveSystemTheme(themePref);
    applyDomTheme(resolvedTheme);

    if (typeof window !== 'undefined' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', () => {
        if (get().themePreference === 'system') {
          const next = resolveSystemTheme('system');
          applyDomTheme(next);
          set({ resolvedTheme: next });
        }
      });
    }

    const progressMap: Record<string, BookProgress> = {};
    savedProg.forEach((p) => { progressMap[p.bookId] = p; });

    const bookmarksMap: Record<string, BookmarkItem[]> = {};
    savedBookmarks.forEach((b) => {
      if (b.deletedAt) return;
      if (!bookmarksMap[b.bookId]) bookmarksMap[b.bookId] = [];
      bookmarksMap[b.bookId].push(b);
    });

    const charactersMap: Record<string, CharacterEntry[]> = {};
    savedChars.forEach((c) => {
      if (!charactersMap[c.bookId]) charactersMap[c.bookId] = [];
      charactersMap[c.bookId].push(c);
    });

    const offlineMap: Record<string, OfflineChapterState> = {};
    savedOffline.forEach((o) => { offlineMap[`${o.bookId}:${o.chapterIndex}`] = o; });

    const allKnown = [...savedLocalBooks, ...cachedCat];
    const lastBook = lastBookId ? allKnown.find((b) => b.bookId === lastBookId) || null : null;

    set({
      initialized: true,
      themePreference: themePref,
      resolvedTheme,
      effects: savedEffects,
      autoDeleteFinished: autoDel,
      cacheCapGb: capGb,
      catalog: cachedCat,
      localBooks: savedLocalBooks,
      safFolders: savedFolders,
      progressMap,
      bookmarksMap,
      charactersMap,
      historyStack: savedHistory,
      sessions: savedSessions,
      offlineMap,
      currentBook: lastBook,
      currentChapterIndex: lastBook ? (progressMap[lastBook.bookId]?.chapterIndex ?? 0) : 0,
      positionMs: lastBook ? (progressMap[lastBook.bookId]?.positionMs ?? 0) : 0,
      durationMs: lastBook ? (progressMap[lastBook.bookId]?.durationMs ?? 0) : 0,
      playbackSpeed: lastBook ? (progressMap[lastBook.bookId]?.playbackSpeed ?? 1) : 1
    });

    await engine.applyEffects(savedEffects);

    // Subscribe to audio engine snapshots
    engine.subscribe((snap) => {
      const state = get();
      const now = Date.now();
      if (snap.isPlaying && state.currentBook) {
        const dt = Math.min(2500, Math.max(0, now - lastTickMs));
        sessionAccumMs += dt;
        if (sessionAccumMs >= 15_000) {
          const add = sessionAccumMs;
          sessionAccumMs = 0;
          const dayIso = todayIso();
          const sid = `${state.currentBook.bookId}:${dayIso}`;
          const existing = state.sessions.find((s) => s.id === sid);
          const nextSess: ListeningSession = {
            id: sid,
            bookId: state.currentBook.bookId,
            dayIso,
            listenedMs: (existing?.listenedMs ?? 0) + add,
            updatedAt: new Date().toISOString()
          };
          db.sessions.put(nextSess).catch(() => {});
          set((s) => ({
            sessions: [...s.sessions.filter((x) => x.id !== sid), nextSess]
          }));
        }
      }
      lastTickMs = now;

      set({
        isPlaying: snap.isPlaying,
        isBuffering: snap.isBuffering,
        positionMs: snap.positionMs,
        durationMs: snap.durationMs || state.durationMs
      });

      // Persist progress periodically (~5s)
      if (state.currentBook && (now - lastSavedProgressMs > 5000 || (!snap.isPlaying && state.isPlaying))) {
        lastSavedProgressMs = now;
        const prev = state.progressMap[state.currentBook.bookId];
        const totalChapters = state.currentBook.chapters.length || state.currentBook.totalChapters || 1;
        const nextProg: BookProgress = {
          bookId: state.currentBook.bookId,
          sourceKind: state.currentBook.sourceKind,
          chapterIndex: state.currentChapterIndex,
          positionMs: Math.round(snap.positionMs),
          durationMs: Math.round(snap.durationMs || state.durationMs),
          totalChapters,
          manualStatus: prev?.manualStatus ?? null,
          status: deriveBookStatus({
            chapterIndex: state.currentChapterIndex,
            positionMs: snap.positionMs,
            durationMs: snap.durationMs || state.durationMs,
            totalChapters,
            manualStatus: prev?.manualStatus ?? null
          }),
          playbackSpeed: state.playbackSpeed,
          updatedAt: new Date().toISOString()
        };
        db.progress.put(nextProg).catch(() => {});
        set((s) => ({ progressMap: { ...s.progressMap, [nextProg.bookId]: nextProg } }));
        if (nextProg.sourceKind === 'cloud' || nextProg.positionMs > 5000) {
          pushProgressToCloud(nextProg).catch(() => {});
        }
        if (isAndroidNative() && engine instanceof NativeMedia3AudioEngine) {
          const ch = state.currentBook.chapters[state.currentChapterIndex];
          engine.updateWidget({
            bookId: state.currentBook.bookId,
            title: state.currentBook.title,
            author: state.currentBook.author,
            chapterName: ch?.name || `Chapter ${state.currentChapterIndex + 1}`,
            coverUrl: state.currentBook.cover,
            isPlaying: snap.isPlaying,
            progressRatio: snap.durationMs > 0 ? Math.min(1, snap.positionMs / snap.durationMs) : 0
          }).catch(() => {});
        }
      }
    });

    engine.onChapterEnded(() => {
      const state = get();
      // Auto-delete finished chapter if enabled
      if (state.autoDeleteFinished && state.currentBook) {
        const key = `${state.currentBook.bookId}:${state.currentChapterIndex}`;
        if (state.offlineMap[key]?.status === 'downloaded') {
          if (isAndroidNative()) {
            VibeDownloader.deleteChapterFile({
              bookId: state.currentBook.bookId,
              chapterIndex: state.currentChapterIndex
            }).catch(() => {});
          }
          db.offlineChapters.delete([state.currentBook.bookId, state.currentChapterIndex] as unknown as string).catch(() => {});
        }
      }
      if (state.sleep.active && state.sleep.mode === 'end_of_chapter') {
        state.cancelSleepTimer();
        engine.pause().catch(() => {});
        state.showToast('Sleep timer stopped at end of chapter');
        return;
      }
      if (state.currentBook && state.currentChapterIndex + 1 < state.currentBook.chapters.length) {
        state.changeChapter(state.currentChapterIndex + 1, true).catch(() => {});
      }
    });

    engine.onRemoteCommand((cmd) => {
      const s = get();
      if (cmd === 'play') s.togglePlayPause();
      else if (cmd === 'pause') engine.pause();
      else if (cmd === 'seekBack') s.skipBy(-s.effects.skipBackSec);
      else if (cmd === 'seekForward') s.skipBy(s.effects.skipForwardSec);
      else if (cmd === 'prev') s.changeChapter(Math.max(0, s.currentChapterIndex - 1), true);
      else if (cmd === 'next') s.changeChapter(s.currentChapterIndex + 1, true);
    });

    if (isAndroidNative() && engine instanceof NativeMedia3AudioEngine) {
      engine.onShakeDetected(() => {
        const s = get();
        if (s.sleep.active || (s.sleep.graceUntilMs && Date.now() < s.sleep.graceUntilMs)) {
          s.startSleepTimer(15);
          if (!s.isPlaying) engine.play().catch(() => {});
          s.showToast('Shake detected — sleep timer reset (+15m)');
        }
      });
      VibeDownloader.addListener('downloadProgress', (ev) => {
        const next: OfflineChapterState = {
          bookId: ev.bookId,
          chapterIndex: ev.chapterIndex,
          status: ev.status,
          localUri: ev.localUri,
          sizeBytes: ev.sizeBytes,
          progressPercent: ev.progressPercent,
          error: ev.error,
          downloadedAt: ev.status === 'downloaded' ? new Date().toISOString() : undefined
        };
        db.offlineChapters.put(next).catch(() => {});
        set((s) => ({
          offlineMap: { ...s.offlineMap, [`${ev.bookId}:${ev.chapterIndex}`]: next }
        }));
      }).catch(() => {});
    }

    // Load fresh catalog in background without blocking instant UI launch
    get().refreshCatalog(false).catch(() => {});
    get().syncWithCloud().catch(() => {});
  },

  setTab(tab) {
    set({ activeTab: tab });
  },

  setTheme(pref) {
    const resolved = resolveSystemTheme(pref);
    applyDomTheme(resolved);
    set({ themePreference: pref, resolvedTheme: resolved });
    setSetting('themePreference', pref).catch(() => {});
  },

  setPlayerOpen(open) {
    set({ playerOpen: open });
  },

  setDriveModeOpen(open) {
    set({ driveModeOpen: open });
  },

  setActiveSheet(sheet) {
    set({ activeSheet: sheet });
  },

  showToast(msg) {
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    set({ toastMessage: msg });
    toastTimer = window.setTimeout(() => set({ toastMessage: null }), 2800);
  },

  async refreshCatalog(force = false) {
    if (!force && get().catalog.length > 0 && !navigator.onLine) return;
    set({ catalogLoading: true, catalogError: null });
    try {
      const res = await fetch(DEFAULT_CATALOG_URL, { cache: force ? 'no-cache' : 'default' });
      if (!res.ok) throw new Error(`Catalog HTTP ${res.status}`);
      const raw = (await res.json()) as RawCatalogEntry[];
      const normalized = raw
        .map(normalizeCatalogEntry)
        .filter((item): item is AudiobookItem => item !== null);
      const nowIso = new Date().toISOString();
      await db.catalog.bulkPut(normalized.map((b) => ({ ...b, cachedAt: nowIso })));
      set({ catalog: normalized, catalogLoading: false, catalogError: null });
    } catch (err) {
      set({
        catalogLoading: false,
        catalogError: err instanceof Error ? err.message : 'Unable to refresh catalog'
      });
    }
  },

  async openBook(book, chapterIndex, autoPlay = true) {
    let resolvedBook = book;

    // Fetch cloud book detail JSON lazily (fixing space-containing URLs & dropping YouTube chapters!)
    if (book.sourceKind === 'cloud' && (!book.chapters || book.chapters.length === 0) && book.dataPath) {
      try {
        const res = await fetch(book.dataPath);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const detail = (await res.json()) as RawCatalogEntry;
        const cleanChapters = normalizeChapterList(detail.chapters);
        const cleanChaptersEn = normalizeChapterList(detail.chapters_en);
        if (cleanChapters.length === 0 && cleanChaptersEn.length === 0) {
          get().showToast('No direct audio chapters (YouTube-only book skipped)');
          return;
        }
        resolvedBook = {
          ...book,
          description: detail.description ?? book.description,
          chapters: cleanChapters.length ? cleanChapters : cleanChaptersEn,
          chaptersEn: cleanChaptersEn.length ? cleanChaptersEn : undefined,
          totalChapters: (cleanChapters.length || cleanChaptersEn.length)
        };
        await db.catalog.put({ ...resolvedBook, cachedAt: new Date().toISOString() });
        set((s) => ({
          catalog: s.catalog.map((b) => (b.bookId === resolvedBook.bookId ? resolvedBook : b))
        }));
      } catch {
        get().showToast('Failed to load chapter list (check connection)');
        return;
      }
    }

    if (!resolvedBook.chapters.length) {
      get().showToast('No playable chapters in this book');
      return;
    }

    const saved = get().progressMap[resolvedBook.bookId];
    const targetIdx = Math.min(
      resolvedBook.chapters.length - 1,
      Math.max(0, chapterIndex ?? saved?.chapterIndex ?? 0)
    );
    const startMs = chapterIndex === undefined ? (saved?.positionMs ?? 0) : 0;
    const speed = saved?.playbackSpeed ?? get().playbackSpeed ?? 1;
    const ch = resolvedBook.chapters[targetIdx];

    // Prefer downloaded local file when available
    const off = get().offlineMap[`${resolvedBook.bookId}:${targetIdx}`];
    const playUrl = off?.status === 'downloaded' && off.localUri ? off.localUri : ch.url;

    const ambient = await extractCoverAmbient(resolvedBook.cover);

    set({
      currentBook: resolvedBook,
      currentChapterIndex: targetIdx,
      positionMs: startMs,
      durationMs: ch.durationMs ?? 0,
      playbackSpeed: speed,
      ambientGlow: ambient,
      playerOpen: true
    });

    setSetting('lastBookId', resolvedBook.bookId).catch(() => {});

    await engine.setSpeed(speed);
    await engine.loadAndPlay(
      {
        bookId: resolvedBook.bookId,
        title: resolvedBook.title,
        author: resolvedBook.author,
        chapterName: ch.name,
        chapterIndex: targetIdx,
        totalChapters: resolvedBook.chapters.length,
        coverUrl: resolvedBook.cover,
        url: playUrl,
        startOffsetMs: ch.startMs,
        durationMs: ch.durationMs,
        isLocal: resolvedBook.sourceKind === 'local' || off?.status === 'downloaded'
      },
      startMs,
      autoPlay
    );
  },

  async togglePlayPause() {
    const s = get();
    if (!s.currentBook) {
      const first = s.localBooks[0] || s.catalog[0];
      if (first) await s.openBook(first, undefined, true);
      return;
    }
    if (s.isPlaying) {
      set({ lastPausedAtMs: Date.now() });
      await engine.pause();
    } else {
      // Smart AudioBook Player-style auto-rewind after pause
      const gap = s.lastPausedAtMs ? Date.now() - s.lastPausedAtMs : 0;
      const rewindMs = computeAutoRewindMs(gap, s.effects.autoRewindEnabled);
      if (rewindMs > 0 && s.positionMs > 1000) {
        const nextPos = Math.max(0, s.positionMs - rewindMs);
        await engine.seekTo(nextPos);
        s.showToast(`Auto-rewound ${Math.round(rewindMs / 1000)}s`);
      }
      set({ lastPausedAtMs: null });
      await engine.play();
    }
  },

  async seekTo(ms, recordJump = true) {
    const s = get();
    if (recordJump && s.currentBook && Math.abs(ms - s.positionMs) > 5000) {
      const nextStack = pushHistoryJump(s.historyStack, {
        bookId: s.currentBook.bookId,
        chapterIndex: s.currentChapterIndex,
        positionMs: s.positionMs,
        reason: 'seek'
      });
      set({ historyStack: nextStack, lastUndoAvailable: nextStack[0] || null });
      db.history.put(nextStack[0]).catch(() => {});
    }
    await engine.seekTo(ms);
  },

  async skipBy(deltaSec) {
    const s = get();
    const next = Math.max(0, s.durationMs ? Math.min(s.durationMs, s.positionMs + deltaSec * 1000) : s.positionMs + deltaSec * 1000);
    await s.seekTo(next, Math.abs(deltaSec) >= 20);
  },

  async changeChapter(nextIndex, autoPlay = true) {
    const s = get();
    if (!s.currentBook) return;
    if (nextIndex < 0 || nextIndex >= s.currentBook.chapters.length) return;
    const nextStack = pushHistoryJump(s.historyStack, {
      bookId: s.currentBook.bookId,
      chapterIndex: s.currentChapterIndex,
      positionMs: s.positionMs,
      reason: 'chapter'
    });
    set({ historyStack: nextStack, lastUndoAvailable: nextStack[0] || null });
    db.history.put(nextStack[0]).catch(() => {});
    await s.openBook(s.currentBook, nextIndex, autoPlay);
  },

  async undoLastJump() {
    const s = get();
    const target = s.lastUndoAvailable || s.historyStack[0];
    if (!target) {
      s.showToast('No previous jump to undo');
      return;
    }
    const rest = s.historyStack.filter((h) => h.id !== target.id);
    set({ historyStack: rest, lastUndoAvailable: rest[0] || null });
    const book = [...s.localBooks, ...s.catalog].find((b) => b.bookId === target.bookId);
    if (book && s.currentBook?.bookId !== target.bookId) {
      await s.openBook(book, target.chapterIndex, true);
      await engine.seekTo(target.positionMs);
    } else if (s.currentBook && target.chapterIndex !== s.currentChapterIndex) {
      await s.openBook(s.currentBook, target.chapterIndex, s.isPlaying);
      await engine.seekTo(target.positionMs);
    } else {
      await engine.seekTo(target.positionMs);
    }
    s.showToast('Returned to previous position');
  },

  async setSpeed(speed) {
    const clamped = Math.min(3.0, Math.max(0.5, Number(speed.toFixed(2))));
    set({ playbackSpeed: clamped });
    await engine.setSpeed(clamped);
    const s = get();
    if (s.currentBook) {
      const prev = s.progressMap[s.currentBook.bookId];
      if (prev) {
        const updated = { ...prev, playbackSpeed: clamped, updatedAt: new Date().toISOString() };
        db.progress.put(updated).catch(() => {});
        set((st) => ({ progressMap: { ...st.progressMap, [prev.bookId]: updated } }));
      }
    }
  },

  async setEffects(partial) {
    const next = { ...get().effects, ...partial };
    set({ effects: next });
    await setSetting('audioEffects', next);
    await engine.applyEffects(next);
  },

  async applyEqPreset(presetId) {
    const preset = EQ_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    await get().setEffects({ presetId: preset.id, bands: [...preset.bands] as [number, number, number, number, number] });
  },

  async setManualBookStatus(bookId, status) {
    const s = get();
    const prev = s.progressMap[bookId];
    const book = [...s.localBooks, ...s.catalog].find((b) => b.bookId === bookId);
    const next: BookProgress = {
      bookId,
      sourceKind: book?.sourceKind ?? 'cloud',
      chapterIndex: prev?.chapterIndex ?? 0,
      positionMs: prev?.positionMs ?? 0,
      durationMs: prev?.durationMs ?? 0,
      totalChapters: prev?.totalChapters ?? book?.totalChapters ?? 0,
      playbackSpeed: prev?.playbackSpeed ?? 1,
      manualStatus: status,
      status: status ?? deriveBookStatus({
        chapterIndex: prev?.chapterIndex ?? 0,
        positionMs: prev?.positionMs ?? 0,
        durationMs: prev?.durationMs ?? 0,
        totalChapters: prev?.totalChapters ?? book?.totalChapters ?? 0
      }),
      updatedAt: new Date().toISOString()
    };
    await db.progress.put(next);
    set((st) => ({ progressMap: { ...st.progressMap, [bookId]: next } }));
    pushProgressToCloud(next).catch(() => {});
  },

  async setBookCover(bookId, coverUrl) {
    const s = get();
    const isLocal = s.localBooks.some((b) => b.bookId === bookId);
    if (isLocal) {
      const nextLocal = s.localBooks.map((b) => (b.bookId === bookId ? { ...b, cover: coverUrl } : b));
      set({ localBooks: nextLocal });
      const found = nextLocal.find((b) => b.bookId === bookId);
      if (found) await db.localBooks.put({ ...found, cachedAt: new Date().toISOString() });
    } else {
      const nextCat = s.catalog.map((b) => (b.bookId === bookId ? { ...b, cover: coverUrl } : b));
      set({ catalog: nextCat });
      const found = nextCat.find((b) => b.bookId === bookId);
      if (found) await db.catalog.put({ ...found, cachedAt: new Date().toISOString() });
    }
    if (s.currentBook?.bookId === bookId) {
      const ambient = await extractCoverAmbient(coverUrl);
      set({ currentBook: { ...s.currentBook, cover: coverUrl }, ambientGlow: ambient });
    }
    s.showToast('Cover art updated');
  },

  async addBookmark(label, note = '') {
    const s = get();
    if (!s.currentBook) return;
    const bm: BookmarkItem = {
      id: `bm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      bookId: s.currentBook.bookId,
      chapterIndex: s.currentChapterIndex,
      positionMs: Math.round(s.positionMs),
      label: label?.trim() || `Ch ${s.currentChapterIndex + 1} mark`,
      note: note.trim(),
      createdAt: new Date().toISOString(),
      deletedAt: null
    };
    await db.bookmarks.put(bm);
    const list = [...(s.bookmarksMap[bm.bookId] || []), bm];
    set((st) => ({ bookmarksMap: { ...st.bookmarksMap, [bm.bookId]: list } }));
    pushAnnotationsToCloud(bm.bookId, list, s.charactersMap[bm.bookId] || []).catch(() => {});
    s.showToast('Bookmark saved');
  },

  async deleteBookmark(bookId, id) {
    const s = get();
    await db.bookmarks.delete(id);
    const nextList = (s.bookmarksMap[bookId] || []).filter((b) => b.id !== id);
    set((st) => ({ bookmarksMap: { ...st.bookmarksMap, [bookId]: nextList } }));
  },

  async addCharacter(bookId, name, roleNote) {
    const trimmed = name.trim();
    if (!trimmed) return;
    const entry: CharacterEntry = {
      id: `ch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      bookId,
      name: trimmed,
      roleNote: roleNote.trim(),
      updatedAt: new Date().toISOString()
    };
    await db.characters.put(entry);
    const list = [...(get().charactersMap[bookId] || []), entry];
    set((st) => ({ charactersMap: { ...st.charactersMap, [bookId]: list } }));
    pushAnnotationsToCloud(bookId, get().bookmarksMap[bookId] || [], list).catch(() => {});
  },

  async deleteCharacter(bookId, id) {
    await db.characters.delete(id);
    set((st) => ({
      charactersMap: {
        ...st.charactersMap,
        [bookId]: (st.charactersMap[bookId] || []).filter((c) => c.id !== id)
      }
    }));
  },

  startSleepTimer(choice) {
    if (sleepInterval !== null) {
      window.clearInterval(sleepInterval);
      sleepInterval = null;
    }
    if (isAndroidNative() && engine instanceof NativeMedia3AudioEngine) {
      engine.setSleepShakeActive(get().effects.shakeToResetSleep).catch(() => {});
    }
    if (choice === 'end_of_chapter') {
      set({ sleep: { active: true, mode: 'end_of_chapter', endsAtMs: null, remainingSec: 0, graceUntilMs: null } });
      get().showToast('Sleep timer: end of chapter');
      return;
    }
    const endsAt = Date.now() + choice * 60_000;
    set({
      sleep: { active: true, mode: 'minutes', endsAtMs: endsAt, remainingSec: choice * 60, graceUntilMs: null }
    });
    engine.setVolume(1).catch(() => {});
    get().showToast(`Sleep timer set for ${choice} min`);

    sleepInterval = window.setInterval(() => {
      const s = get();
      if (!s.sleep.active || !s.sleep.endsAtMs) return;
      const leftMs = s.sleep.endsAtMs - Date.now();
      const leftSec = Math.max(0, Math.ceil(leftMs / 1000));
      // Smooth 15s volume fadeout
      if (leftMs <= 15_000 && leftMs > 0) {
        engine.setVolume(Math.max(0.05, leftMs / 15_000)).catch(() => {});
      }
      if (leftMs <= 0) {
        if (sleepInterval !== null) {
          window.clearInterval(sleepInterval);
          sleepInterval = null;
        }
        engine.pause().catch(() => {});
        engine.setVolume(1).catch(() => {});
        set({
          sleep: {
            active: false,
            mode: 'minutes',
            endsAtMs: null,
            remainingSec: 0,
            graceUntilMs: Date.now() + 60_000 // 60s shake-to-resume grace window
          }
        });
        s.showToast('Paused by sleep timer — shake to resume');
        return;
      }
      set((st) => ({ sleep: { ...st.sleep, remainingSec: leftSec } }));
    }, 1000);
  },

  cancelSleepTimer() {
    if (sleepInterval !== null) {
      window.clearInterval(sleepInterval);
      sleepInterval = null;
    }
    engine.setVolume(1).catch(() => {});
    if (isAndroidNative() && engine instanceof NativeMedia3AudioEngine) {
      engine.setSleepShakeActive(false).catch(() => {});
    }
    set({ sleep: { active: false, mode: 'minutes', endsAtMs: null, remainingSec: 0, graceUntilMs: null } });
  },

  async importLocalFiles(files, folderLabel) {
    const parsed = await parseLocalFilesToBook(files, folderLabel);
    if (!parsed) {
      get().showToast('No supported audio files found (.m4b, .m4a, .mp3, .ogg, .flac)');
      return;
    }
    await db.localBooks.put({ ...parsed, cachedAt: new Date().toISOString() });
    set((s) => ({
      localBooks: [parsed, ...s.localBooks.filter((b) => b.bookId !== parsed.bookId)]
    }));
    get().showToast(`Imported "${parsed.title}" (${parsed.chapters.length} ch)`);
  },

  async pickAndScanSafFolder() {
    if (!localLib.isNative) {
      get().showToast('Use file picker on web — SAF in-place folders run on Android');
      return;
    }
    try {
      const folder = await localLib.pickFolder();
      if (!folder) return;
      const books = await localLib.scanFolder(folder.uri);
      const record: SafFolderRecord = { ...folder, bookCount: books.length };
      await db.safFolders.put(record);
      const nowIso = new Date().toISOString();
      await db.localBooks.bulkPut(books.map((b) => ({ ...b, cachedAt: nowIso })));
      set((s) => ({
        safFolders: [record, ...s.safFolders.filter((f) => f.uri !== record.uri)],
        localBooks: [
          ...books,
          ...s.localBooks.filter((existing) => !books.some((nb) => nb.bookId === existing.bookId))
        ]
      }));
      get().showToast(`Added ${books.length} books from ${record.label}`);
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Folder scan failed');
    }
  },

  async rescanSafFolders() {
    if (!localLib.isNative) return;
    const folders = get().safFolders;
    const collected: AudiobookItem[] = [];
    for (const f of folders) {
      try {
        const scanned = await localLib.scanFolder(f.uri);
        collected.push(...scanned);
        await db.safFolders.put({ ...f, bookCount: scanned.length });
      } catch {
        // Keep previously indexed entries if folder temporarily unmounted
      }
    }
    if (collected.length) {
      const nowIso = new Date().toISOString();
      await db.localBooks.bulkPut(collected.map((b) => ({ ...b, cachedAt: nowIso })));
      set({ localBooks: collected });
      get().showToast(`Rescanned ${collected.length} local books`);
    }
  },

  async downloadChapter(book, chapterIndex) {
    const ch = book.chapters[chapterIndex];
    if (!ch) return;
    const queued: OfflineChapterState = {
      bookId: book.bookId,
      chapterIndex,
      status: 'queued',
      progressPercent: 0
    };
    await db.offlineChapters.put(queued);
    set((s) => ({
      offlineMap: { ...s.offlineMap, [`${book.bookId}:${chapterIndex}`]: queued }
    }));

    if (isAndroidNative()) {
      const fileName = `${book.bookId}_${chapterIndex}.mp3`.replace(/[^a-zA-Z0-9._-]/g, '_');
      await VibeDownloader.enqueueChapter({ bookId: book.bookId, chapterIndex, url: ch.url, fileName });
      get().showToast(`Downloading "${ch.name}"`);
    } else {
      get().showToast('Background offline download runs natively in the Android APK');
    }
  },

  async deleteOfflineBook(bookId) {
    if (isAndroidNative()) {
      await VibeDownloader.deleteBookFiles({ bookId }).catch(() => {});
    }
    const keys = Object.keys(get().offlineMap).filter((k) => k.startsWith(`${bookId}:`));
    const nextMap = { ...get().offlineMap };
    for (const k of keys) {
      delete nextMap[k];
      const idx = Number(k.split(':')[1]);
      await db.offlineChapters.delete([bookId, idx] as unknown as string).catch(() => {});
    }
    set({ offlineMap: nextMap });
    get().showToast('Offline files removed');
  },

  async setStoragePrefs(partial) {
    if (typeof partial.autoDeleteFinished === 'boolean') {
      await setSetting('autoDeleteFinished', partial.autoDeleteFinished);
      set({ autoDeleteFinished: partial.autoDeleteFinished });
    }
    if (typeof partial.cacheCapGb === 'number') {
      await setSetting('cacheCapGb', partial.cacheCapGb);
      set({ cacheCapGb: partial.cacheCapGb });
    }
  },

  async syncWithCloud() {
    try {
      await flushSyncQueue();
      const cloud = await pullProgressFromCloud();
      const localMap = { ...get().progressMap };
      let changed = false;
      for (const remote of cloud) {
        const cur = localMap[remote.bookId];
        const merged = cur ? mergeProgress(cur, remote) : remote;
        if (!cur || merged.updatedAt !== cur.updatedAt) {
          localMap[remote.bookId] = merged;
          await db.progress.put(merged);
          changed = true;
        }
      }
      if (changed) set({ progressMap: localMap });
      set({ syncStatus: 'synced' });
    } catch {
      const pending = await db.syncQueue.count();
      set({ syncStatus: pending > 0 ? 'pending' : 'local' });
    }
  }
}));

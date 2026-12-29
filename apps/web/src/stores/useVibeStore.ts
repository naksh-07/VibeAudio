import { create } from 'zustand';
import {
  DEFAULT_AUDIO_EFFECTS,
  DEFAULT_CATALOG_URL,
  EQ_PRESETS,
  READOUT_MODES_ORDER,
  computeAutoRewindMs,
  computeTimeSavedMs,
  createDefaultBookRules,
  deriveBookStatus,
  formatProgressReadout,
  isPlayableAudioUrl,
  matchChapterNumber,
  mergeProgress,
  normalizeCatalogEntry,
  normalizeChapterList,
  parseSabpBookmarksXml,
  parseSabpCharactersXml,
  parseSrt,
  pushHistoryJump,
  semitonesToPitchRatio,
  serializeSabpBookmarksXml,
  serializeSabpCharactersXml,
  type AudioEffectsConfig,
  type AudiobookItem,
  type BookmarkItem,
  type BookProgress,
  type BookStatus,
  type CharacterEntry,
  type EqPreset,
  type HistoryJumpEntry,
  type ListeningSession,
  type OfflineChapterState,
  type PerBookRules,
  type ProgressReadoutMode,
  type RawCatalogEntry,
  type SubtitleCue,
  type ThemePreference
} from '@vibeaudio/core';
import {
  createAudioEngine,
  createLocalLibraryAdapter,
  isAndroidNative,
  NativeMedia3AudioEngine,
  vibeAiAdapter,
  VibeDownloader
} from '../adapters/capacitor-native-adapter.ts';
import type { AudioEngineAdapter, SafFolderRecord } from '../adapters/contracts.ts';
import { db, getSetting, setSetting, todayIso, type SubtitleTrackRecord } from '../adapters/local-db.ts';
import { flushSyncQueue, pullProgressFromCloud, pushAnnotationsToCloud, pushProgressToCloud } from '../adapters/sync-client.ts';
import { extractCoverAmbient } from '../domain/cover-palette.ts';

export type AppTab = 'listen' | 'library' | 'notes' | 'you';
export type SheetKind =
  | null
  | 'audio'
  | 'sleep'
  | 'subai'
  | 'mark'
  | 'characters'
  | 'history'
  | 'chapters'
  | 'details'
  | 'models'
  | 'opus'
  | 'integrations'
  | 'backup';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

interface SleepState {
  active: boolean;
  mode: 'minutes' | 'end_of_chapter';
  endsAtMs: number | null;
  remainingSec: number;
  graceUntilMs: number | null;
}

interface AutoRewindFeedback {
  rewindSec: number;
  pauseGapMin: number;
  previousPosMs: number;
  expiresAtMs: number;
}

interface VibeStoreState {
  initialized: boolean;
  activeTab: AppTab;
  themePreference: ThemePreference;
  resolvedTheme: 'light' | 'dark' | 'amoled';
  blurEnabled: boolean;
  lockPortrait: boolean;
  playerOpen: boolean;
  driveModeOpen: boolean;
  readerOpen: boolean;
  activeSheet: SheetKind;
  sheetSubTab: string | null;
  activeBookDetailId: string | null;
  editingBookmarkId: string | null;
  toastMessage: string | null;
  toastAction: ToastAction | null;

  controlsLocked: boolean;
  readoutMode: ProgressReadoutMode;
  subtitleOverlayOpen: boolean;
  lastAutoRewindFeedback: AutoRewindFeedback | null;

  catalog: AudiobookItem[];
  catalogLoading: boolean;
  catalogError: string | null;
  localBooks: AudiobookItem[];
  safFolders: SafFolderRecord[];
  queueBookIds: string[];

  progressMap: Record<string, BookProgress>;
  bookmarksMap: Record<string, BookmarkItem[]>;
  charactersMap: Record<string, CharacterEntry[]>;
  bookRulesMap: Record<string, PerBookRules>;
  subtitleMap: Record<string, SubtitleTrackRecord>;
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
  reloadFromDb(): Promise<void>;
  setTab(tab: AppTab): void;
  setTheme(pref: ThemePreference): void;
  cycleTheme(): void;
  setBlurEnabled(enabled: boolean): void;
  setLockPortrait(locked: boolean): void;
  setPlayerOpen(open: boolean): void;
  setDriveModeOpen(open: boolean): void;
  setReaderOpen(open: boolean): void;
  openSheet(sheet: Exclude<SheetKind, null>, subTab?: string): void;
  closeSheet(): void;
  openBookDetails(bookId: string): void;
  openBookmarkEditor(bookmarkId: string | null): void;
  openQuoteCard(bookmarkId: string | null): void;
  setControlsLocked(locked: boolean): void;
  cycleReadoutMode(): void;
  setSubtitleOverlayOpen(open: boolean): void;
  showToast(msg: string, action?: ToastAction): void;
  clearToast(): void;

  refreshCatalog(force?: boolean): Promise<void>;
  openBook(book: AudiobookItem, chapterIndex?: number, autoPlay?: boolean): Promise<void>;
  switchAudioLanguage(lang: 'hi' | 'en'): Promise<void>;
  togglePlayPause(): Promise<void>;
  seekTo(ms: number, recordJump?: boolean): Promise<void>;
  previewSeek(deltaMs: number): Promise<void>;
  setScrubbingMode(enabled: boolean): Promise<void>;
  skipBy(deltaSec: number): Promise<void>;
  changeChapter(nextIndex: number, autoPlay?: boolean): Promise<void>;
  undoLastJump(): Promise<void>;
  undoAutoRewind(): Promise<void>;
  setSpeed(speed: number): Promise<void>;
  toggleSpeedSwap(): Promise<void>;
  setEffects(partial: Partial<AudioEffectsConfig>): Promise<void>;
  applyEqPreset(presetId: string): Promise<void>;
  saveCustomEqPreset(label: string): Promise<void>;
  setBookRules(bookId: string, partial: Partial<PerBookRules>): Promise<void>;
  setManualBookStatus(bookId: string, status: BookStatus | null): Promise<void>;
  updateBookMetadata(bookId: string, partial: Partial<Pick<AudiobookItem, 'title' | 'author' | 'narrator' | 'series' | 'seriesIndex' | 'description' | 'cover'>>): Promise<void>;
  setBookCover(bookId: string, coverUrl: string): Promise<void>;

  addToQueue(bookId: string): void;
  removeFromQueue(bookId: string): void;
  moveQueueItem(bookId: string, dir: -1 | 1): void;

  addBookmark(label?: string, note?: string, quoteText?: string, overridePositionMs?: number): Promise<BookmarkItem | null>;
  updateBookmark(bookId: string, id: string, partial: Partial<Pick<BookmarkItem, 'label' | 'note' | 'quoteText' | 'positionMs'>>): Promise<void>;
  deleteBookmark(bookId: string, id: string): Promise<void>;
  addCharacter(bookId: string, name: string, roleNote: string, firstHeardMs?: number): Promise<void>;
  deleteCharacter(bookId: string, id: string): Promise<void>;
  importCharactersFromBook(sourceBookId: string, targetBookId: string): Promise<number>;

  importSrtText(bookId: string, chapterIndex: number, rawSrt: string, lang?: string, silent?: boolean): Promise<number>;
  getActiveCues(bookId: string, chapterIndex: number): SubtitleCue[];
  exportSabpXmlForBook(bookId: string, kind: 'bookmarks' | 'characters'): Promise<string>;
  importSabpXmlForBook(bookId: string, kind: 'bookmarks' | 'characters', xml: string): Promise<number>;
  deleteFinishedFiles(bookId: string, uris: string[], includeBookmarked: boolean): Promise<number>;

  startSleepTimer(minutes: number | 'end_of_chapter'): void;
  extendSleepTimer(extraMin: number): void;
  cancelSleepTimer(): void;

  importLocalFiles(files: File[], folderLabel?: string): Promise<void>;
  pickAndScanSafFolder(): Promise<void>;
  rescanSafFolders(): Promise<void>;
  createNoMediaInRoots(): Promise<void>;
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
let autoRewindClearTimer: number | null = null;
let bookRepeatDone = 0;
let lastRepeatBookId = '';
let loadedTrackKey = '';

function resolveSystemTheme(pref: ThemePreference): 'light' | 'dark' | 'amoled' {
  if (pref === 'light' || pref === 'dark' || pref === 'amoled') return pref;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function applyDomTheme(theme: 'light' | 'dark' | 'amoled') {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme);
  }
}

function applyDomBlur(enabled: boolean) {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-blur', enabled ? 'on' : 'off');
  }
}

function pushAutoLibrarySnapshot(state: VibeStoreState) {
  if (!isAndroidNative() || !(engine instanceof NativeMedia3AudioEngine)) return;
  const all = [...state.localBooks, ...state.catalog.slice(0, 24)];
  const snap = all.map((b) => {
    const p = state.progressMap[b.bookId];
    const ch = b.chapters[p?.chapterIndex ?? 0] ?? b.chapters[0];
    return {
      bookId: b.bookId,
      title: b.title,
      author: b.author,
      status: p?.status ?? 'new',
      cover: b.cover,
      url: ch?.url ?? '',
      chapterName: ch?.name ?? 'Chapter 1'
    };
  });
  engine.syncLibrarySnapshot(snap).catch(() => {});
}

export const useVibeStore = create<VibeStoreState>((set, get) => ({
  initialized: false,
  activeTab: 'listen',
  themePreference: 'system',
  resolvedTheme: resolveSystemTheme('system'),
  blurEnabled: true,
  lockPortrait: true,
  playerOpen: false,
  driveModeOpen: false,
  readerOpen: false,
  activeSheet: null,
  sheetSubTab: null,
  activeBookDetailId: null,
  editingBookmarkId: null,
  toastMessage: null,
  toastAction: null,

  controlsLocked: false,
  readoutMode: 'chapter_left',
  subtitleOverlayOpen: false,
  lastAutoRewindFeedback: null,

  catalog: [],
  catalogLoading: false,
  catalogError: null,
  localBooks: [],
  safFolders: [],
  queueBookIds: [],

  progressMap: {},
  bookmarksMap: {},
  charactersMap: {},
  bookRulesMap: {},
  subtitleMap: {},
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
  ambientGlow: { light: 'rgba(169, 63, 16, 0.18)', dark: 'rgba(232, 155, 84, 0.24)' },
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
      blurEnabled,
      lockPortrait,
      readoutMode,
      savedEffects,
      autoDel,
      capGb,
      queueBookIds,
      cachedCat,
      savedLocalBooks,
      savedFolders,
      savedProg,
      savedBookmarks,
      savedChars,
      savedRules,
      savedSubs,
      savedHistory,
      savedSessions,
      savedOffline,
      lastBookId
    ] = await Promise.all([
      getSetting<ThemePreference>('themePreference', 'system'),
      getSetting<boolean>('blurEnabled', true),
      getSetting<boolean>('lockPortrait', true),
      getSetting<ProgressReadoutMode>('readoutMode', 'chapter_left'),
      getSetting<AudioEffectsConfig>('audioEffects', DEFAULT_AUDIO_EFFECTS),
      getSetting<boolean>('autoDeleteFinished', false),
      getSetting<number>('cacheCapGb', 4),
      getSetting<string[]>('queueBookIds', []),
      db.catalog.toArray(),
      db.localBooks.toArray(),
      db.safFolders.toArray(),
      db.progress.toArray(),
      db.bookmarks.toArray(),
      db.characters.toArray(),
      db.bookRules.toArray().catch(() => []),
      db.subtitles.toArray().catch(() => []),
      db.history.orderBy('timestamp').reverse().limit(50).toArray(),
      db.sessions.toArray(),
      db.offlineChapters.toArray(),
      getSetting<string>('lastBookId', '')
    ]);

    const mergedEffects: AudioEffectsConfig = {
      ...DEFAULT_AUDIO_EFFECTS,
      ...savedEffects,
      headsetMap: { ...DEFAULT_AUDIO_EFFECTS.headsetMap, ...(savedEffects?.headsetMap ?? {}) },
      sleepSchedule: { ...DEFAULT_AUDIO_EFFECTS.sleepSchedule, ...(savedEffects?.sleepSchedule ?? {}) },
      customEqPresets: Array.isArray(savedEffects?.customEqPresets) ? savedEffects.customEqPresets : []
    };

    const resolvedTheme = resolveSystemTheme(themePref);
    applyDomTheme(resolvedTheme);
    applyDomBlur(blurEnabled);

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

    const bookRulesMap: Record<string, PerBookRules> = {};
    savedRules.forEach((r) => { bookRulesMap[r.bookId] = r; });

    const subtitleMap: Record<string, SubtitleTrackRecord> = {};
    savedSubs.forEach((s) => { subtitleMap[s.key] = s; });

    const offlineMap: Record<string, OfflineChapterState> = {};
    savedOffline.forEach((o) => { offlineMap[`${o.bookId}:${o.chapterIndex}`] = o; });

    const allKnown = [...savedLocalBooks, ...cachedCat];
    const lastBook = lastBookId ? allKnown.find((b) => b.bookId === lastBookId) || null : null;

    set({
      initialized: true,
      themePreference: themePref,
      resolvedTheme,
      blurEnabled,
      lockPortrait,
      readoutMode,
      effects: mergedEffects,
      autoDeleteFinished: autoDel,
      cacheCapGb: capGb,
      queueBookIds,
      catalog: cachedCat,
      localBooks: savedLocalBooks,
      safFolders: savedFolders,
      progressMap,
      bookmarksMap,
      charactersMap,
      bookRulesMap,
      subtitleMap,
      historyStack: savedHistory,
      sessions: savedSessions,
      offlineMap,
      currentBook: lastBook,
      currentChapterIndex: lastBook ? (progressMap[lastBook.bookId]?.chapterIndex ?? 0) : 0,
      positionMs: lastBook ? (progressMap[lastBook.bookId]?.positionMs ?? 0) : 0,
      durationMs: lastBook ? (progressMap[lastBook.bookId]?.durationMs ?? 0) : 0,
      playbackSpeed: lastBook ? (progressMap[lastBook.bookId]?.playbackSpeed ?? 1) : 1
    });

    await engine.applyEffects(mergedEffects);
    pushAutoLibrarySnapshot(get());

    if (isAndroidNative() && engine instanceof NativeMedia3AudioEngine) {
      engine.setOrientationLock(lockPortrait).catch(() => {});
      engine.getSystemInsets().then(({ top, bottom }) => {
        if (typeof document !== 'undefined') {
          if (top > 0) document.documentElement.style.setProperty('--android-safe-top', `${top}px`);
          if (bottom > 0) document.documentElement.style.setProperty('--android-safe-bottom', `${bottom}px`);
        }
      }).catch(() => {});
    }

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
          const { savedBySpeedMs, savedBySilenceMs } = computeTimeSavedMs(
            add,
            state.playbackSpeed,
            state.effects.skipSilence
          );
          const nextSess: ListeningSession = {
            id: sid,
            bookId: state.currentBook.bookId,
            dayIso,
            listenedMs: (existing?.listenedMs ?? 0) + add,
            savedBySpeedMs: (existing?.savedBySpeedMs ?? 0) + savedBySpeedMs,
            savedBySilenceMs: (existing?.savedBySilenceMs ?? 0) + savedBySilenceMs,
            updatedAt: new Date().toISOString()
          };
          db.sessions.put(nextSess).catch(() => {});
          set((s) => ({
            sessions: [...s.sessions.filter((x) => x.id !== sid), nextSess]
          }));
        }
      }
      lastTickMs = now;

      // Web fallback Skip Outro check
      if (!isAndroidNative() && snap.isPlaying && state.currentBook && snap.durationMs > 0) {
        const rules = state.bookRulesMap[state.currentBook.bookId];
        if (rules && rules.skipOutroSec > 0 && snap.positionMs >= snap.durationMs - rules.skipOutroSec * 1000) {
          if (state.currentChapterIndex + 1 < state.currentBook.chapters.length) {
            state.changeChapter(state.currentChapterIndex + 1, true).catch(() => {});
          }
        }
      }

      if (snap.error) {
        state.showToast(snap.error);
      }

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
          fileFingerprint: state.currentBook.fileFingerprint ?? prev?.fileFingerprint,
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
          const remainingText = formatProgressReadout({
            mode: state.readoutMode,
            positionMs: snap.positionMs,
            durationMs: snap.durationMs || state.durationMs,
            chapterIndex: state.currentChapterIndex,
            totalChapters,
            playbackSpeed: state.playbackSpeed
          });
          engine.updateWidget({
            bookId: state.currentBook.bookId,
            title: state.currentBook.title,
            author: state.currentBook.author,
            chapterName: ch?.name || `Chapter ${state.currentChapterIndex + 1}`,
            coverUrl: state.currentBook.cover,
            isPlaying: snap.isPlaying,
            progressRatio: snap.durationMs > 0 ? Math.min(1, snap.positionMs / snap.durationMs) : 0,
            remainingText
          }).catch(() => {});
        }
      }
    });

    engine.onChapterEnded(() => {
      const state = get();
      const rules = state.currentBook ? state.bookRulesMap[state.currentBook.bookId] : undefined;
      if (state.autoDeleteFinished && state.currentBook && rules?.repeatMode !== 'file') {
        const key = `${state.currentBook.bookId}:${state.currentChapterIndex}`;
        if (state.offlineMap[key]?.status === 'downloaded') {
          if (isAndroidNative()) {
            VibeDownloader.deleteChapterFile({
              bookId: state.currentBook.bookId,
              chapterIndex: state.currentChapterIndex
            }).catch(() => {});
          }
          db.offlineChapters.delete([state.currentBook.bookId, state.currentChapterIndex] as unknown as string).catch(() => {});
          set((st) => {
            const nextMap = { ...st.offlineMap };
            delete nextMap[key];
            return { offlineMap: nextMap };
          });
        }
      }
      if (state.sleep.active && state.sleep.mode === 'end_of_chapter') {
        state.cancelSleepTimer();
        engine.pause().catch(() => {});
        state.showToast('Sleep timer stopped at end of chapter');
        return;
      }
      if (!state.currentBook) return;
      if (rules?.repeatMode === 'file') {
        state.seekTo(0, false).catch(() => {});
        engine.play().catch(() => {});
        return;
      }
      if (state.currentChapterIndex + 1 < state.currentBook.chapters.length) {
        state.changeChapter(state.currentChapterIndex + 1, true).catch(() => {});
      } else if (rules?.repeatMode === 'book') {
        const limit = rules.repeatCount ?? 0;
        if (lastRepeatBookId !== state.currentBook.bookId) {
          lastRepeatBookId = state.currentBook.bookId;
          bookRepeatDone = 0;
        }
        bookRepeatDone += 1;
        if (limit === 0 || bookRepeatDone <= limit) {
          state.openBook(state.currentBook, 0, true).catch(() => {});
          state.showToast(
            limit > 0
              ? `Repeating book (${bookRepeatDone}/${limit})`
              : 'Repeating book'
          );
        } else {
          bookRepeatDone = 0;
          engine.pause().catch(() => {});
          state.showToast(`Completed ${limit} book repeat${limit === 1 ? '' : 's'}`);
        }
      } else if (state.queueBookIds.length > 0 && rules?.endOfBookAction !== 'library') {
        const nextId = state.queueBookIds[0];
        const nextBook = [...state.localBooks, ...state.catalog].find((b) => b.bookId === nextId);
        if (nextBook) {
          state.removeFromQueue(nextId);
          const auto = rules?.endOfBookAction === 'autoplay_next' || rules?.endOfBookAction === 'autoplay_preserve_dsp';
          state.openBook(nextBook, 0, auto).catch(() => {});
          state.showToast(
            rules?.endOfBookAction === 'autoplay_preserve_dsp'
              ? `Playing "${nextBook.title}" (DSP preserved)`
              : `Switched to queued "${nextBook.title}"`
          );
        }
      } else if (rules?.endOfBookAction === 'library') {
        set({ playerOpen: false, activeTab: 'library' });
      }
    });

    engine.onRemoteCommand((cmd) => {
      const s = get();
      if (cmd === 'play') engine.play().catch(() => {});
      else if (cmd === 'pause') engine.pause().catch(() => {});
      else if (cmd === 'seekBack') s.skipBy(-s.effects.skipBackSec);
      else if (cmd === 'seekForward') s.skipBy(s.effects.skipForwardSec);
      else if (cmd === 'prev') s.changeChapter(Math.max(0, s.currentChapterIndex - 1), true);
      else if (cmd === 'next') s.changeChapter(s.currentChapterIndex + 1, true);
      else if (cmd === 'bookmark') s.addBookmark();
      else if (cmd === 'toggleSpeed') s.toggleSpeedSwap();
    });

    if (isAndroidNative() && engine instanceof NativeMedia3AudioEngine) {
      engine.onSleepStateChanged((ev) => {
        if (!ev.active) {
          if (sleepInterval !== null) {
            window.clearInterval(sleepInterval);
            sleepInterval = null;
          }
          set({
            sleep: {
              active: false,
              mode: ev.mode,
              endsAtMs: null,
              remainingSec: 0,
              graceUntilMs: ev.graceUntilMs > 0 ? ev.graceUntilMs : null
            }
          });
          if (ev.graceUntilMs > 0) {
            get().showToast('Paused by sleep timer — shake to resume');
          }
        } else {
          const leftSec = ev.mode === 'minutes' && ev.endsAtMs > 0
            ? Math.max(0, Math.ceil((ev.endsAtMs - Date.now()) / 1000))
            : 0;
          set({
            sleep: {
              active: true,
              mode: ev.mode,
              endsAtMs: ev.endsAtMs > 0 ? ev.endsAtMs : null,
              remainingSec: leftSec,
              graceUntilMs: null
            }
          });
        }
      });
      engine.onPlaybackError((message) => {
        get().showToast(message || 'Audio playback error');
      });
      engine.onShakeDetected(() => {
        get().showToast('Shake detected — sleep timer reset (+15m)');
      });
      engine.onAutoRewindApplied((rewindMs, pauseGapMs) => {
        const s = get();
        const rewindSec = Math.max(1, Math.round(rewindMs / 1000));
        const pauseGapMin = Math.max(0, Math.round(pauseGapMs / 60000));
        const feedback: AutoRewindFeedback = {
          rewindSec,
          pauseGapMin,
          previousPosMs: s.positionMs + rewindMs,
          expiresAtMs: Date.now() + 8000
        };
        set({ lastAutoRewindFeedback: feedback });
        if (autoRewindClearTimer !== null) window.clearTimeout(autoRewindClearTimer);
        autoRewindClearTimer = window.setTimeout(() => set({ lastAutoRewindFeedback: null }), 8200);
        s.showToast(`Rewound ${rewindSec}s after pause`, {
          label: 'Undo',
          onClick: () => get().undoAutoRewind()
        });
      });
      engine.onGestureTriggered((action) => {
        const s = get();
        if (action === 'flip_pause') s.showToast('Flipped face-down — paused');
        else if (action === 'flip_resume') s.showToast('Flipped up — resumed');
        else if (action === 'seek_back') s.skipBy(-s.effects.skipBackSec);
        else if (action === 'seek_fwd') s.skipBy(s.effects.skipForwardSec);
        else if (action === 'bookmark') s.addBookmark('Gesture mark');
      });
      engine.onHistoryEvent((ev) => {
        const nextStack = pushHistoryJump(get().historyStack, {
          bookId: ev.bookId || get().currentBook?.bookId || '',
          chapterIndex: ev.chapterIndex ?? get().currentChapterIndex,
          positionMs: ev.positionMs,
          reason: ev.reason
        });
        set({ historyStack: nextStack, lastUndoAvailable: nextStack[0] || null });
        if (nextStack[0]) db.history.put(nextStack[0]).catch(() => {});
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
        if (ev.status === 'downloaded') {
          const st = get();
          if (st.cacheCapGb > 0) {
            VibeDownloader.enforceCacheCap({
              maxBytes: Math.round(st.cacheCapGb * 1024 * 1024 * 1024),
              protectBookId: st.currentBook?.bookId,
              protectChapterIndex: st.currentChapterIndex
            }).catch(() => {});
          }
        }
      }).catch(() => {});
      if (capGb > 0) {
        VibeDownloader.enforceCacheCap({
          maxBytes: Math.round(capGb * 1024 * 1024 * 1024),
          protectBookId: lastBook?.bookId,
          protectChapterIndex: lastBook ? (progressMap[lastBook.bookId]?.chapterIndex ?? 0) : 0
        }).catch(() => {});
      }
    }

    get().refreshCatalog(false).catch(() => {});
    get().syncWithCloud().catch(() => {});
  },

  async reloadFromDb() {
    const [savedProg, savedBookmarks, savedChars, savedSessions, savedRules, savedSubs] = await Promise.all([
      db.progress.toArray(),
      db.bookmarks.toArray(),
      db.characters.toArray(),
      db.sessions.toArray(),
      db.bookRules.toArray().catch(() => []),
      db.subtitles.toArray().catch(() => [])
    ]);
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
    const bookRulesMap: Record<string, PerBookRules> = {};
    savedRules.forEach((r) => { bookRulesMap[r.bookId] = r; });
    const subtitleMap: Record<string, SubtitleTrackRecord> = {};
    savedSubs.forEach((s) => { subtitleMap[s.key] = s; });
    set({ progressMap, bookmarksMap, charactersMap, sessions: savedSessions, bookRulesMap, subtitleMap });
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

  cycleTheme() {
    const order: ThemePreference[] = ['light', 'dark', 'amoled'];
    const cur = get().resolvedTheme;
    const next = order[(order.indexOf(cur) + 1) % order.length];
    get().setTheme(next);
    get().showToast(`Theme: ${next === 'amoled' ? 'AMOLED Black' : next === 'dark' ? 'Warm Charcoal' : 'Warm Paper'}`);
  },

  setBlurEnabled(enabled) {
    applyDomBlur(enabled);
    set({ blurEnabled: enabled });
    setSetting('blurEnabled', enabled).catch(() => {});
  },

  setLockPortrait(locked) {
    set({ lockPortrait: locked });
    setSetting('lockPortrait', locked).catch(() => {});
    if (isAndroidNative() && engine instanceof NativeMedia3AudioEngine) {
      engine.setOrientationLock(locked).catch(() => {});
    }
  },

  setPlayerOpen(open) {
    set({ playerOpen: open });
  },

  setDriveModeOpen(open) {
    set({ driveModeOpen: open });
    if (isAndroidNative() && engine instanceof NativeMedia3AudioEngine) {
      engine.setKeepScreenOn(open).catch(() => {});
    }
  },

  setReaderOpen(open) {
    set({ readerOpen: open });
  },

  openSheet(sheet, subTab) {
    set({ activeSheet: sheet, sheetSubTab: subTab ?? null });
  },

  closeSheet() {
    set({ activeSheet: null, sheetSubTab: null, editingBookmarkId: null });
  },

  openBookDetails(bookId) {
    set({ activeBookDetailId: bookId, activeSheet: 'details', sheetSubTab: null });
  },

  openBookmarkEditor(bookmarkId) {
    set({ editingBookmarkId: bookmarkId, activeSheet: 'mark', sheetSubTab: 'bookmark' });
  },

  openQuoteCard(bookmarkId) {
    set({ editingBookmarkId: bookmarkId, activeSheet: 'mark', sheetSubTab: 'quote' });
  },

  setControlsLocked(locked) {
    set({ controlsLocked: locked });
    get().showToast(locked ? 'Controls locked — tap lock icon to unlock' : 'Controls unlocked');
  },

  cycleReadoutMode() {
    const cur = get().readoutMode;
    const next = READOUT_MODES_ORDER[(READOUT_MODES_ORDER.indexOf(cur) + 1) % READOUT_MODES_ORDER.length];
    set({ readoutMode: next });
    setSetting('readoutMode', next).catch(() => {});
  },

  setSubtitleOverlayOpen(open) {
    set({ subtitleOverlayOpen: open });
  },

  showToast(msg, action) {
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    set({ toastMessage: msg, toastAction: action ?? null });
    toastTimer = window.setTimeout(() => set({ toastMessage: null, toastAction: null }), action ? 4800 : 2800);
  },

  clearToast() {
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    set({ toastMessage: null, toastAction: null });
  },

  async refreshCatalog(force = false) {
    if (!force && get().catalog.length > 0 && !navigator.onLine) return;
    set({ catalogLoading: true, catalogError: null });
    try {
      const res = await fetch(DEFAULT_CATALOG_URL, { cache: force ? 'no-cache' : 'default' });
      if (!res.ok) throw new Error(`Catalog HTTP ${res.status}`);
      const raw = (await res.json()) as RawCatalogEntry[];
      const seen = new Set<string>();
      const normalized = raw
        .map(normalizeCatalogEntry)
        .filter((item): item is AudiobookItem => {
          if (!item || seen.has(item.bookId)) return false;
          seen.add(item.bookId);
          return true;
        });
      const nowIso = new Date().toISOString();
      const existingById = new Map(get().catalog.map((b) => [b.bookId, b]));
      const mergedCatalog = normalized.map((item) => {
        const prev = existingById.get(item.bookId);
        if (!prev) return item;
        const hasPrevChapters =
          (prev.chapters?.length ?? 0) > 0 || (prev.chaptersEn?.length ?? 0) > 0 || (prev.chaptersHi?.length ?? 0) > 0;
        if (!hasPrevChapters && !prev.cover) return item;
        return {
          ...item,
          cover: prev.cover || item.cover,
          description: prev.description ?? item.description,
          narrator: prev.narrator ?? item.narrator,
          series: prev.series ?? item.series,
          chapters: prev.chapters?.length ? prev.chapters : item.chapters,
          chaptersEn: prev.chaptersEn?.length ? prev.chaptersEn : item.chaptersEn,
          chaptersHi: prev.chaptersHi?.length ? prev.chaptersHi : item.chaptersHi,
          totalChapters: prev.chapters?.length || prev.totalChapters || item.totalChapters
        };
      });
      await db.catalog.bulkPut(mergedCatalog.map((b) => ({ ...b, cachedAt: nowIso })));
      set({ catalog: mergedCatalog, catalogLoading: false, catalogError: null });
      pushAutoLibrarySnapshot(get());
    } catch (err) {
      set({
        catalogLoading: false,
        catalogError: err instanceof Error ? err.message : 'Unable to refresh catalog'
      });
    }
  },

  async openBook(book, chapterIndex, autoPlay = true) {
    let resolvedBook = book;

    // Self-heal previously cached Dexie catalog books that may still contain relative/unhosted URLs
    if (resolvedBook.sourceKind === 'cloud') {
      const validHi = (resolvedBook.chaptersHi ?? resolvedBook.chapters ?? []).filter((c) => isPlayableAudioUrl(c.url));
      const validEn = (resolvedBook.chaptersEn ?? []).filter((c) => isPlayableAudioUrl(c.url));
      const curValid = (resolvedBook.chapters ?? []).filter((c) => isPlayableAudioUrl(c.url));
      if (curValid.length !== (resolvedBook.chapters?.length ?? 0) || validEn.length !== (resolvedBook.chaptersEn?.length ?? 0)) {
        resolvedBook = {
          ...resolvedBook,
          chapters: curValid.length ? curValid : validEn,
          chaptersHi: validHi.length ? validHi : undefined,
          chaptersEn: validEn.length ? validEn : undefined,
          totalChapters: curValid.length || validEn.length
        };
      }
    }

    if (resolvedBook.sourceKind === 'cloud' && (!resolvedBook.chapters || resolvedBook.chapters.length === 0) && resolvedBook.dataPath) {
      try {
        const res = await fetch(resolvedBook.dataPath);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const detail = (await res.json()) as RawCatalogEntry;
        const cleanChapters = normalizeChapterList(detail.chapters);
        const cleanChaptersEn = normalizeChapterList(detail.chapters_en);
        if (cleanChapters.length === 0 && cleanChaptersEn.length === 0) {
          get().showToast('No direct audio chapters (YouTube-only book skipped)');
          return;
        }
        resolvedBook = {
          ...resolvedBook,
          description: detail.description ?? resolvedBook.description,
          chapters: cleanChapters.length ? cleanChapters : cleanChaptersEn,
          chaptersHi: cleanChapters.length ? cleanChapters : undefined,
          chaptersEn: cleanChaptersEn.length ? cleanChaptersEn : undefined,
          totalChapters: cleanChapters.length || cleanChaptersEn.length
        };
        await db.catalog.put({ ...resolvedBook, cachedAt: new Date().toISOString() });
        set((s) => ({
          catalog: s.catalog.map((b) => (b.bookId === resolvedBook.bookId ? resolvedBook : b))
        }));
        if (cleanChapters.length === 0 && cleanChaptersEn.length > 0 && detail.chapters && detail.chapters.length > 0) {
          get().showToast('Hindi stream unavailable — playing English Full-Cast');
        }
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
    const rules = get().bookRulesMap[resolvedBook.bookId] ?? createDefaultBookRules(resolvedBook.bookId);
    const baseStartMs = chapterIndex === undefined ? (saved?.positionMs ?? 0) : 0;
    const startMs = Math.max(baseStartMs, chapterIndex !== undefined ? rules.skipIntroSec * 1000 : baseStartMs);
    const speed = saved?.playbackSpeed ?? get().playbackSpeed ?? 1;
    const ch = resolvedBook.chapters[targetIdx];

    const off = get().offlineMap[`${resolvedBook.bookId}:${targetIdx}`];
    const playUrl = off?.status === 'downloaded' && off.localUri ? off.localUri : ch.url;
    const ambient = await extractCoverAmbient(resolvedBook.cover);

    if (lastRepeatBookId !== resolvedBook.bookId) {
      lastRepeatBookId = resolvedBook.bookId;
      bookRepeatDone = 0;
    }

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

    const pitch = semitonesToPitchRatio(get().effects.pitchSemitones);
    await engine.setSpeed(speed, pitch);
    if (engine.setBookRules) await engine.setBookRules(rules);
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
    loadedTrackKey = `${resolvedBook.bookId}:${targetIdx}`;
  },

  async switchAudioLanguage(lang) {
    const s = get();
    const book = s.currentBook;
    if (!book) return;
    const targetList = lang === 'en' ? book.chaptersEn : book.chaptersHi;
    if (!targetList || targetList.length === 0) {
      s.showToast(lang === 'hi' ? 'Hindi audio stream is unavailable for this book' : 'English audio track is unavailable');
      return;
    }
    const curChName = book.chapters[s.currentChapterIndex]?.name || '';
    const chNum = matchChapterNumber(curChName) ?? 1;
    const matchedIdx = targetList.findIndex((c) => matchChapterNumber(c.name) === chNum);
    const nextIdx = matchedIdx >= 0 ? matchedIdx : Math.min(s.currentChapterIndex, targetList.length - 1);
    const swapped: AudiobookItem = {
      ...book,
      chapters: targetList,
      chaptersHi: book.chaptersHi ?? (lang === 'en' ? book.chapters : undefined),
      chaptersEn: book.chaptersEn,
      totalChapters: targetList.length
    };
    await s.openBook(swapped, nextIdx, s.isPlaying);
    s.showToast(`Audio switched to ${lang === 'hi' ? 'Hindi' : 'English'} · Ch ${chNum}`);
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
      const expectedKey = `${s.currentBook.bookId}:${s.currentChapterIndex}`;
      if (isAndroidNative() && (loadedTrackKey !== expectedKey || !s.currentBook.chapters.length)) {
        await s.openBook(s.currentBook, undefined, true);
        return;
      }
      if (!isAndroidNative()) {
        const gap = s.lastPausedAtMs ? Date.now() - s.lastPausedAtMs : 0;
        const rewindMs = computeAutoRewindMs(gap, s.effects.autoRewindEnabled, s.effects.autoRewindMaxSec);
        if (rewindMs > 0 && s.positionMs > 1000) {
          const prevPos = s.positionMs;
          const nextPos = Math.max(0, s.positionMs - rewindMs);
          await engine.seekTo(nextPos);
          set({
            lastAutoRewindFeedback: {
              rewindSec: Math.round(rewindMs / 1000),
              pauseGapMin: Math.round(gap / 60000),
              previousPosMs: prevPos,
              expiresAtMs: Date.now() + 8000
            }
          });
          if (autoRewindClearTimer !== null) window.clearTimeout(autoRewindClearTimer);
          autoRewindClearTimer = window.setTimeout(() => set({ lastAutoRewindFeedback: null }), 8200);
          s.showToast(`Rewound ${Math.round(rewindMs / 1000)}s after pause`, {
            label: 'Undo',
            onClick: () => get().undoAutoRewind()
          });
        }
      }
      set({ lastPausedAtMs: null });
      await engine.play();
    }
  },

  async seekTo(ms, recordJump = true) {
    const s = get();
    const clampedMs = Math.max(0, s.durationMs ? Math.min(s.durationMs, Math.round(ms)) : Math.round(ms));
    // On Android native, Media3AudioService logs seek/pause/play history events centrally (prevents duplicates!)
    if (!isAndroidNative() && recordJump && s.currentBook && Math.abs(clampedMs - s.positionMs) > 5000) {
      const nextStack = pushHistoryJump(s.historyStack, {
        bookId: s.currentBook.bookId,
        chapterIndex: s.currentChapterIndex,
        positionMs: s.positionMs,
        reason: 'seek'
      });
      set({ historyStack: nextStack, lastUndoAvailable: nextStack[0] || null });
      db.history.put(nextStack[0]).catch(() => {});
    }
    if (s.currentBook) {
      const prev = s.progressMap[s.currentBook.bookId];
      const nextProg: BookProgress | undefined = prev
        ? { ...prev, positionMs: clampedMs, updatedAt: new Date().toISOString() }
        : undefined;
      if (nextProg) db.progress.put(nextProg).catch(() => {});
      set((st) => ({
        positionMs: clampedMs,
        progressMap: nextProg ? { ...st.progressMap, [nextProg.bookId]: nextProg } : st.progressMap
      }));
      // Cold-launched paused state: prepare track paused at target timestamp instead of dropping seekTo
      const expectedKey = `${s.currentBook.bookId}:${s.currentChapterIndex}`;
      if (isAndroidNative() && (loadedTrackKey !== expectedKey || !s.currentBook.chapters.length)) {
        if (!s.currentBook.chapters.length && s.currentBook.sourceKind === 'cloud' && s.currentBook.dataPath) {
          await s.openBook(s.currentBook, undefined, false);
          return;
        }
        const ch = s.currentBook.chapters[s.currentChapterIndex];
        const off = s.offlineMap[expectedKey];
        if (ch) {
          await engine.loadAndPlay(
            {
              bookId: s.currentBook.bookId,
              title: s.currentBook.title,
              author: s.currentBook.author,
              chapterName: ch.name,
              chapterIndex: s.currentChapterIndex,
              totalChapters: s.currentBook.chapters.length,
              coverUrl: s.currentBook.cover,
              url: off?.status === 'downloaded' && off.localUri ? off.localUri : ch.url,
              startOffsetMs: ch.startMs,
              durationMs: ch.durationMs,
              isLocal: s.currentBook.sourceKind === 'local' || off?.status === 'downloaded'
            },
            clampedMs,
            false
          );
          loadedTrackKey = expectedKey;
          return;
        }
      }
    }
    await engine.seekTo(clampedMs);
  },

  async previewSeek(deltaMs) {
    if (engine.previewSeek) {
      await engine.previewSeek(deltaMs);
    } else {
      const s = get();
      await engine.seekTo(Math.max(0, s.positionMs + deltaMs));
    }
  },

  async setScrubbingMode(enabled) {
    if (engine.setScrubbingMode) {
      await engine.setScrubbingMode(enabled);
    }
  },

  async skipBy(deltaSec) {
    const s = get();
    const next = Math.max(0, s.durationMs ? Math.min(s.durationMs, s.positionMs + deltaSec * 1000) : s.positionMs + deltaSec * 1000);
    // Record jump when in Drive Mode or when skipping >= 20s so Drive Mode Undo always works
    await s.seekTo(next, s.driveModeOpen || Math.abs(deltaSec) >= 20);
  },

  async changeChapter(nextIndex, autoPlay = true) {
    const s = get();
    if (!s.currentBook) return;
    if (!s.currentBook.chapters.length && s.currentBook.sourceKind === 'cloud' && s.currentBook.dataPath) {
      await s.openBook(s.currentBook, Math.max(0, nextIndex), autoPlay);
      return;
    }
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

  async undoAutoRewind() {
    const fb = get().lastAutoRewindFeedback;
    if (!fb) return;
    set({ lastAutoRewindFeedback: null });
    get().clearToast();
    await engine.seekTo(fb.previousPosMs);
  },

  async setSpeed(speed) {
    const clamped = Math.min(3.0, Math.max(0.5, Number(speed.toFixed(2))));
    set({ playbackSpeed: clamped });
    await engine.setSpeed(clamped, semitonesToPitchRatio(get().effects.pitchSemitones));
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

  async toggleSpeedSwap() {
    const s = get();
    const alt = s.effects.savedAltSpeed || 1.0;
    const cur = s.playbackSpeed;
    await s.setEffects({ savedAltSpeed: cur });
    await s.setSpeed(alt);
    s.showToast(`Speed swapped to ${alt.toFixed(2).replace(/\.?0+$/, '')}×`);
  },

  async setEffects(partial) {
    const next: AudioEffectsConfig = {
      ...get().effects,
      ...partial,
      headsetMap: partial.headsetMap ? { ...get().effects.headsetMap, ...partial.headsetMap } : get().effects.headsetMap,
      sleepSchedule: partial.sleepSchedule ? { ...get().effects.sleepSchedule, ...partial.sleepSchedule } : get().effects.sleepSchedule
    };
    set({ effects: next });
    await setSetting('audioEffects', next);
    await engine.applyEffects(next);
    if (typeof partial.denoiseMode === 'string' && isAndroidNative()) {
      const res = await vibeAiAdapter.setDenoiseMode(next.denoiseMode);
      if (!res.ok && next.denoiseMode !== 'off') {
        const reverted: AudioEffectsConfig = { ...next, denoiseMode: 'off' };
        set({ effects: reverted });
        await setSetting('audioEffects', reverted);
        get().showToast(res.reason || 'Download GTCRN Denoiser in Model Packs first');
      }
    }
    if (typeof partial.pitchSemitones === 'number') {
      await engine.setSpeed(get().playbackSpeed, semitonesToPitchRatio(next.pitchSemitones));
    }
  },

  async applyEqPreset(presetId) {
    const all = [...EQ_PRESETS, ...(get().effects.customEqPresets ?? [])];
    const preset = all.find((p) => p.id === presetId);
    if (!preset) return;
    await get().setEffects({ presetId: preset.id, bands: [...preset.bands] as [number, number, number, number, number] });
  },

  async saveCustomEqPreset(label) {
    const clean = label.trim();
    if (!clean) return;
    const preset: EqPreset = {
      id: `custom_${Date.now()}`,
      label: clean,
      bands: [...get().effects.bands] as [number, number, number, number, number]
    };
    const nextCustom = [...(get().effects.customEqPresets ?? []), preset];
    await get().setEffects({ presetId: preset.id, customEqPresets: nextCustom });
    get().showToast(`Saved EQ preset "${clean}"`);
  },

  async setBookRules(bookId, partial) {
    const cur = get().bookRulesMap[bookId] ?? createDefaultBookRules(bookId);
    const next: PerBookRules = { ...cur, ...partial, bookId };
    await db.bookRules.put(next);
    set((s) => ({ bookRulesMap: { ...s.bookRulesMap, [bookId]: next } }));
    if (get().currentBook?.bookId === bookId && engine.setBookRules) {
      await engine.setBookRules(next);
    }
  },

  async setManualBookStatus(bookId, status) {
    const s = get();
    const prev = s.progressMap[bookId];
    const book = [...s.localBooks, ...s.catalog].find((b) => b.bookId === bookId);
    const next: BookProgress = {
      bookId,
      sourceKind: book?.sourceKind ?? 'local',
      fileFingerprint: book?.fileFingerprint ?? prev?.fileFingerprint,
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
    pushAutoLibrarySnapshot(get());
  },

  async updateBookMetadata(bookId, partial) {
    const s = get();
    const isLocal = s.localBooks.some((b) => b.bookId === bookId);
    if (isLocal) {
      const nextLocal = s.localBooks.map((b) => (b.bookId === bookId ? { ...b, ...partial } : b));
      set({ localBooks: nextLocal });
      const found = nextLocal.find((b) => b.bookId === bookId);
      if (found) await db.localBooks.put({ ...found, cachedAt: new Date().toISOString() });
    } else {
      const nextCat = s.catalog.map((b) => (b.bookId === bookId ? { ...b, ...partial } : b));
      set({ catalog: nextCat });
      const found = nextCat.find((b) => b.bookId === bookId);
      if (found) await db.catalog.put({ ...found, cachedAt: new Date().toISOString() });
    }
    if (s.currentBook?.bookId === bookId) {
      const nextCur = { ...s.currentBook, ...partial };
      const ambient = partial.cover ? await extractCoverAmbient(partial.cover) : s.ambientGlow;
      set({ currentBook: nextCur, ambientGlow: ambient });
    }
    s.showToast('Book metadata updated');
  },

  async setBookCover(bookId, coverUrl) {
    await get().updateBookMetadata(bookId, { cover: coverUrl });
  },

  addToQueue(bookId) {
    const cur = get().queueBookIds;
    if (cur.includes(bookId)) {
      get().showToast('Already in Up Next queue');
      return;
    }
    const next = [...cur, bookId];
    set({ queueBookIds: next });
    setSetting('queueBookIds', next).catch(() => {});
    get().showToast('Added to Up Next queue');
  },

  removeFromQueue(bookId) {
    const next = get().queueBookIds.filter((id) => id !== bookId);
    set({ queueBookIds: next });
    setSetting('queueBookIds', next).catch(() => {});
  },

  moveQueueItem(bookId, dir) {
    const list = [...get().queueBookIds];
    const idx = list.indexOf(bookId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= list.length) return;
    [list[idx], list[target]] = [list[target], list[idx]];
    set({ queueBookIds: list });
    setSetting('queueBookIds', list).catch(() => {});
  },

  async addBookmark(label, note = '', quoteText, overridePositionMs) {
    const s = get();
    if (!s.currentBook) return null;
    const ch = s.currentBook.chapters[s.currentChapterIndex];
    const targetMs = typeof overridePositionMs === 'number' ? Math.max(0, Math.round(overridePositionMs)) : Math.round(s.positionMs);
    const bm: BookmarkItem = {
      id: `bm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      bookId: s.currentBook.bookId,
      chapterIndex: s.currentChapterIndex,
      fileName: ch?.sourceUri || ch?.name,
      positionMs: targetMs,
      label: label?.trim() || `Ch ${s.currentChapterIndex + 1} mark`,
      note: note.trim(),
      quoteText: quoteText?.trim() || undefined,
      createdAt: new Date().toISOString(),
      deletedAt: null
    };
    await db.bookmarks.put(bm);
    const list = [...(s.bookmarksMap[bm.bookId] || []), bm];
    set((st) => ({ bookmarksMap: { ...st.bookmarksMap, [bm.bookId]: list } }));
    pushAnnotationsToCloud(bm.bookId, list, s.charactersMap[bm.bookId] || []).catch(() => {});
    s.showToast('Bookmark saved', {
      label: 'Edit',
      onClick: () => get().openBookmarkEditor(bm.id)
    });
    return bm;
  },

  async updateBookmark(bookId, id, partial) {
    const s = get();
    const list = (s.bookmarksMap[bookId] || []).map((b) => (b.id === id ? { ...b, ...partial } : b));
    const updated = list.find((b) => b.id === id);
    if (updated) await db.bookmarks.put(updated);
    set((st) => ({ bookmarksMap: { ...st.bookmarksMap, [bookId]: list } }));
    pushAnnotationsToCloud(bookId, list, s.charactersMap[bookId] || []).catch(() => {});
  },

  async deleteBookmark(bookId, id) {
    const s = get();
    await db.bookmarks.delete(id);
    const nextList = (s.bookmarksMap[bookId] || []).filter((b) => b.id !== id);
    set((st) => ({ bookmarksMap: { ...st.bookmarksMap, [bookId]: nextList } }));
  },

  async addCharacter(bookId, name, roleNote, firstHeardMs) {
    const trimmed = name.trim();
    if (!trimmed) return;
    const entry: CharacterEntry = {
      id: `ch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      bookId,
      name: trimmed,
      roleNote: roleNote.trim(),
      firstHeardChapterIndex: get().currentBook?.bookId === bookId ? get().currentChapterIndex : undefined,
      firstHeardMs: firstHeardMs ?? (get().currentBook?.bookId === bookId ? Math.round(get().positionMs) : undefined),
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

  async importCharactersFromBook(sourceBookId, targetBookId) {
    const src = get().charactersMap[sourceBookId] || [];
    const existingNames = new Set((get().charactersMap[targetBookId] || []).map((c) => c.name.toLowerCase()));
    let count = 0;
    const additions: CharacterEntry[] = [];
    for (const c of src) {
      if (existingNames.has(c.name.toLowerCase())) continue;
      const cloned: CharacterEntry = {
        ...c,
        id: `ch_imp_${Date.now()}_${count}`,
        bookId: targetBookId,
        updatedAt: new Date().toISOString()
      };
      await db.characters.put(cloned);
      additions.push(cloned);
      count += 1;
    }
    if (count > 0) {
      set((s) => ({
        charactersMap: {
          ...s.charactersMap,
          [targetBookId]: [...(s.charactersMap[targetBookId] || []), ...additions]
        }
      }));
      get().showToast(`Imported ${count} characters`);
    } else {
      get().showToast('No new characters to import');
    }
    return count;
  },

  async importSrtText(bookId, chapterIndex, rawSrt, lang = 'auto', silent = false) {
    const cues = parseSrt(rawSrt, lang);
    if (!cues.length) {
      if (!silent) get().showToast('No valid subtitle cues found in .srt');
      return 0;
    }
    const key = `${bookId}:${chapterIndex}`;
    const record: SubtitleTrackRecord = {
      key,
      bookId,
      chapterIndex,
      lang,
      source: 'imported',
      cues,
      updatedAt: new Date().toISOString()
    };
    await db.subtitles.put(record);
    set((s) => ({ subtitleMap: { ...s.subtitleMap, [key]: record }, subtitleOverlayOpen: true }));
    if (!silent && isAndroidNative()) {
      vibeAiAdapter.indexBookCues(bookId, chapterIndex, cues).catch(() => {});
    }
    if (!silent) get().showToast(`Loaded ${cues.length} subtitle cues`);
    return cues.length;
  },

  getActiveCues(bookId, chapterIndex) {
    return get().subtitleMap[`${bookId}:${chapterIndex}`]?.cues ?? [];
  },

  async exportSabpXmlForBook(bookId, kind) {
    const xml =
      kind === 'bookmarks'
        ? serializeSabpBookmarksXml(get().bookmarksMap[bookId] || [])
        : serializeSabpCharactersXml(get().charactersMap[bookId] || []);
    const book = [...get().localBooks, ...get().catalog].find((b) => b.bookId === bookId);
    if (isAndroidNative() && book?.localFolderUri && localLib.writeTextSidecar) {
      await localLib.writeTextSidecar(
        book.localFolderUri,
        kind === 'bookmarks' ? 'bookmarks.sabp.xml' : 'characters.sabp.xml',
        xml
      );
    }
    return xml;
  },

  async importSabpXmlForBook(bookId, kind, xml) {
    if (kind === 'bookmarks') {
      const parsed = parseSabpBookmarksXml(xml, bookId);
      if (!parsed.length) return 0;
      await db.bookmarks.bulkPut(parsed);
      set((s) => ({
        bookmarksMap: {
          ...s.bookmarksMap,
          [bookId]: [...(s.bookmarksMap[bookId] || []), ...parsed]
        }
      }));
      return parsed.length;
    }
    const parsed = parseSabpCharactersXml(xml, bookId);
    if (!parsed.length) return 0;
    await db.characters.bulkPut(parsed);
    set((s) => ({
      charactersMap: {
        ...s.charactersMap,
        [bookId]: [...(s.charactersMap[bookId] || []), ...parsed]
      }
    }));
    return parsed.length;
  },

  async deleteFinishedFiles(bookId, uris, includeBookmarked) {
    if (!isAndroidNative() || !localLib.deleteFinishedFiles) {
      get().showToast('File deletion runs on Android SAF folders');
      return 0;
    }
    const book = [...get().localBooks, ...get().catalog].find((b) => b.bookId === bookId);
    const bookmarkedSet = new Set(
      (get().bookmarksMap[bookId] || [])
        .map((b) => {
          const chName = book?.chapters[b.chapterIndex]?.sourceUri;
          return [b.fileName, chName].filter(Boolean) as string[];
        })
        .flat()
        .map((n) => n.toLowerCase())
    );
    const getDecodedBasename = (rawUri: string): string => {
      try {
        const decoded = decodeURIComponent(rawUri);
        const tail = decoded.split(/[/:]/).pop() || decoded;
        return tail.toLowerCase();
      } catch {
        return (rawUri.split(/[/:]/).pop() || rawUri).toLowerCase();
      }
    };
    const safeUris = includeBookmarked
      ? uris
      : uris.filter((u) => {
          const base = getDecodedBasename(u);
          const baseNoExt = base.replace(/\.[a-z0-9]+$/i, '');
          return !bookmarkedSet.has(base) && !bookmarkedSet.has(baseNoExt);
        });
    const count = await localLib.deleteFinishedFiles(safeUris, includeBookmarked);
    get().showToast(`Deleted ${count} finished files`);
    return count;
  },

  startSleepTimer(choice) {
    if (sleepInterval !== null) {
      window.clearInterval(sleepInterval);
      sleepInterval = null;
    }
    const isNative = isAndroidNative() && engine instanceof NativeMedia3AudioEngine;
    if (choice === 'end_of_chapter') {
      set({ sleep: { active: true, mode: 'end_of_chapter', endsAtMs: null, remainingSec: 0, graceUntilMs: null } });
      if (isNative) engine.setSleepTimer(0, true).catch(() => {});
      get().showToast('Sleep timer: end of chapter');
      return;
    }
    const endsAt = Date.now() + choice * 60_000;
    set({
      sleep: { active: true, mode: 'minutes', endsAtMs: endsAt, remainingSec: choice * 60, graceUntilMs: null }
    });
    get().showToast(`Sleep timer set for ${choice} min`);

    if (isNative) {
      // Authoritative countdown, fadeout, chime & shake grace run natively in Media3AudioService!
      engine.setSleepTimer(choice, false).catch(() => {});
      sleepInterval = window.setInterval(() => {
        const s = get();
        if (!s.sleep.active || !s.sleep.endsAtMs) {
          if (sleepInterval !== null) {
            window.clearInterval(sleepInterval);
            sleepInterval = null;
          }
          return;
        }
        const leftSec = Math.max(0, Math.ceil((s.sleep.endsAtMs - Date.now()) / 1000));
        set((st) => ({ sleep: { ...st.sleep, remainingSec: leftSec } }));
      }, 1000);
      return;
    }

    engine.setVolume(1).catch(() => {});
    sleepInterval = window.setInterval(() => {
      const s = get();
      if (!s.sleep.active || !s.sleep.endsAtMs) return;
      const leftMs = s.sleep.endsAtMs - Date.now();
      const leftSec = Math.max(0, Math.ceil(leftMs / 1000));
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
            graceUntilMs: Date.now() + 60_000
          }
        });
        s.showToast('Paused by sleep timer');
        return;
      }
      set((st) => ({ sleep: { ...st.sleep, remainingSec: leftSec } }));
    }, 1000);
  },

  extendSleepTimer(extraMin) {
    const s = get();
    const curMin = s.sleep.active && s.sleep.mode === 'minutes' ? Math.ceil(s.sleep.remainingSec / 60) : 0;
    s.startSleepTimer(Math.min(180, curMin + extraMin));
  },

  cancelSleepTimer() {
    if (sleepInterval !== null) {
      window.clearInterval(sleepInterval);
      sleepInterval = null;
    }
    if (isAndroidNative() && engine instanceof NativeMedia3AudioEngine) {
      engine.cancelSleepTimer().catch(() => {});
    } else {
      engine.setVolume(1).catch(() => {});
    }
    set({ sleep: { active: false, mode: 'minutes', endsAtMs: null, remainingSec: 0, graceUntilMs: null } });
  },

  async importLocalFiles(files, folderLabel) {
    const { parseLocalFilesToBook } = await import('../domain/chapter-parser.ts');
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
      // Rename-proof SHA-256 fingerprint reconciliation: carry progress/bookmarks/characters across folder renames!
      const prevProg = get().progressMap;
      const byFp = new Map<string, BookProgress>();
      for (const p of Object.values(prevProg)) {
        if (p.fileFingerprint) byFp.set(p.fileFingerprint, p);
      }
      let migratedCount = 0;
      const nextProgMap = { ...prevProg };
      for (const nb of books) {
        if (!nb.fileFingerprint || nextProgMap[nb.bookId]) continue;
        const match = byFp.get(nb.fileFingerprint);
        if (match && match.bookId !== nb.bookId) {
          const carried: BookProgress = { ...match, bookId: nb.bookId, sourceKind: 'local', updatedAt: new Date().toISOString() };
          await db.progress.put(carried);
          nextProgMap[nb.bookId] = carried;
          migratedCount += 1;
        }
      }
      const record: SafFolderRecord = { ...folder, bookCount: books.length };
      await db.safFolders.put(record);
      const nowIso = new Date().toISOString();
      await db.localBooks.bulkPut(books.map((b) => ({ ...b, cachedAt: nowIso })));
      set((s) => ({
        progressMap: nextProgMap,
        safFolders: [record, ...s.safFolders.filter((f) => f.uri !== record.uri)],
        localBooks: [
          ...books,
          ...s.localBooks.filter((existing) => !books.some((nb) => nb.bookId === existing.bookId))
        ]
      }));
      pushAutoLibrarySnapshot(get());
      get().showToast(
        migratedCount > 0
          ? `Added ${books.length} books (${migratedCount} progress restored by fingerprint)`
          : `Added ${books.length} books from ${record.label}`
      );
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'Folder scan failed');
    }
  },

  async rescanSafFolders() {
    if (!localLib.isNative) return;
    const folders = get().safFolders;
    const existing = get().localBooks;
    const updatedMap = new Map<string, AudiobookItem>(existing.map((b) => [b.bookId, b]));
    const nextProgMap = { ...get().progressMap };
    const byFp = new Map<string, BookProgress>();
    for (const p of Object.values(nextProgMap)) {
      if (p.fileFingerprint) byFp.set(p.fileFingerprint, p);
    }
    let scannedCount = 0;
    let migrated = 0;
    for (const f of folders) {
      try {
        const scanned = await localLib.scanFolder(f.uri);
        scannedCount += scanned.length;
        for (const nb of scanned) {
          if (!nb.fileFingerprint || nextProgMap[nb.bookId]) continue;
          const match = byFp.get(nb.fileFingerprint);
          if (match && match.bookId !== nb.bookId) {
            const carried: BookProgress = { ...match, bookId: nb.bookId, sourceKind: 'local', updatedAt: new Date().toISOString() };
            await db.progress.put(carried);
            nextProgMap[nb.bookId] = carried;
            migrated += 1;
          }
        }
        // Preserve books from temporarily unmounted folders; refresh only mounted roots
        for (const [id, b] of Array.from(updatedMap.entries())) {
          if (b.localFolderUri?.startsWith(f.uri)) updatedMap.delete(id);
        }
        scanned.forEach((b) => updatedMap.set(b.bookId, b));
        await db.safFolders.put({ ...f, bookCount: scanned.length });
      } catch {
        // Keep previously indexed entries if folder temporarily unmounted
      }
    }
    if (scannedCount > 0) {
      const merged = Array.from(updatedMap.values());
      const nowIso = new Date().toISOString();
      await db.localBooks.bulkPut(merged.map((b) => ({ ...b, cachedAt: nowIso })));
      set({ localBooks: merged, progressMap: nextProgMap });
      pushAutoLibrarySnapshot(get());
      get().showToast(migrated > 0 ? `Rescanned ${scannedCount} books (${migrated} matched by fingerprint)` : `Rescanned ${scannedCount} local books`);
    }
  },

  async createNoMediaInRoots() {
    if (!isAndroidNative() || !localLib.createNoMedia) {
      get().showToast('.nomedia creation runs on Android SAF folders');
      return;
    }
    let created = 0;
    for (const f of get().safFolders) {
      if (await localLib.createNoMedia(f.uri)) created += 1;
    }
    get().showToast(`Created .nomedia in ${created} folder(s)`);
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
      if (isAndroidNative()) {
        const s = get();
        const res = await VibeDownloader.enforceCacheCap({
          maxBytes: Math.round(partial.cacheCapGb * 1024 * 1024 * 1024),
          protectBookId: s.currentBook?.bookId,
          protectChapterIndex: s.currentChapterIndex
        }).catch(() => null);
        if (res && res.evictedCount > 0) {
          get().showToast(`Freed ${Math.round(res.freedBytes / (1024 * 1024))} MB to match ${partial.cacheCapGb}G cap`);
        }
      }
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

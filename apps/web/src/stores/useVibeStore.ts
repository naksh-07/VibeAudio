import { create } from 'zustand';
import {
  DEFAULT_AUDIO_EFFECTS,
  DEFAULT_CATALOG_URL,
  EQ_PRESETS,
  READOUT_MODES_ORDER,
  computeAutoRewindMs,
  computeTimeSavedMs,
  compareProgressFreshness,
  createDefaultBookRules,
  deriveBookStatus,
  formatProgressReadout,
  formatShortChapterLabel,
  formatSrt,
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
  type RemoteServerConfig,
  type SubtitleCue,
  type ThemePreference
} from '@vibeaudio/core';
import {
  createAudioEngine,
  createLocalLibraryAdapter,
  isAndroidNative,
  NativeMedia3AudioEngine,
  SafLibrary,
  vibeAiAdapter,
  VibeDownloader
} from '../adapters/capacitor-native-adapter.ts';
import type { AudioEngineAdapter, SafFolderRecord } from '../adapters/contracts.ts';
import { db, getSetting, setSetting, todayIso, type SubtitleTrackRecord } from '../adapters/local-db.ts';
import {
  flushSyncQueue,
  getSyncConfig,
  pullAllAnnotationsFromCloud,
  pullAnnotationsFromCloud,
  pullProgressFromCloud,
  pullSessionsFromCloud,
  pushAnnotationsToCloud,
  pushProgressToCloud,
  pushSessionsToCloud,
  shouldApplyAnnotationRow
} from '../adapters/sync-client.ts';
import { attachAbsToken, stripUrlToken } from '../adapters/servers/abs-client.ts';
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
  bookId: string;
  chapterIndex: number;
  rewindSec: number;
  pauseGapMin: number;
  previousPosMs: number;
  expiresAtMs: number;
}

export type AsrModelId = 'whisper-base-en-hi' | 'indic-conformer-hi' | 'whisper-small-en-hi' | 'whisper-hinglish-int8';
export type AsrLangPref = 'auto' | 'hi' | 'en';
export interface AsrBookPref {
  modelId?: AsrModelId;
  lang?: AsrLangPref;
}

export function isBilingualAudioBook(book: AudiobookItem | null | undefined): boolean {
  return Boolean(book?.chaptersHi?.length && book?.chaptersEn?.length);
}

/**
 * Returns the active audio language for a book ('hi' | 'en').
 */
export function resolveActiveAudioLang(
  book: AudiobookItem | null | undefined,
  savedLang?: 'hi' | 'en'
): 'hi' | 'en' {
  if (savedLang === 'en' || savedLang === 'hi') return savedLang;
  if (book?.chaptersEn?.length && book.chapters[0]?.url && book.chapters[0].url === book.chaptersEn[0]?.url) {
    return 'en';
  }
  return 'hi';
}

/**
 * Namespaces subtitle keys by audio language for dual-audio books so switching
 * Hindi <-> English never bleeds wrong-language captions (R5-09).
 * Single-language books keep `${bookId}:${chapterIndex}` for full backward compatibility.
 */
export function resolveSubtitleKey(
  book: AudiobookItem | null | undefined,
  chapterIndex: number,
  activeAudioLang?: 'hi' | 'en'
): string {
  if (!book) return `:${chapterIndex}`;
  if (isBilingualAudioBook(book)) {
    const lang = resolveActiveAudioLang(book, activeAudioLang);
    return `${book.bookId}:${lang}:${chapterIndex}`;
  }
  return `${book.bookId}:${chapterIndex}`;
}

export function resolveSubtitleBookId(
  book: AudiobookItem | null | undefined,
  activeAudioLang?: 'hi' | 'en'
): string {
  if (!book) return '';
  if (isBilingualAudioBook(book)) {
    return `${book.bookId}:${resolveActiveAudioLang(book, activeAudioLang)}`;
  }
  return book.bookId;
}

/**
 * Language-aware playback track identity so switching EN <-> HI on the same chapter index
 * is treated as a real track switch (stopping stale ASR & refreshing CC/offline lookup).
 */
export function resolveTrackKey(
  book: AudiobookItem | null | undefined,
  chapterIndex: number,
  activeAudioLang?: 'hi' | 'en'
): string {
  if (!book) return `:${chapterIndex}`;
  return `${resolveSubtitleBookId(book, activeAudioLang)}:${chapterIndex}`;
}

/**
 * Resolves the spoken caption language for ASR model pairing.
 * - Bilingual books: strictly follow the active audio stream (never stale bookPref.lang).
 * - Single-language books: honor explicit bookPref.lang, else Devanagari metadata, else 'en'.
 */
export function resolveEffectiveSubtitleLang(
  book: AudiobookItem | null | undefined,
  activeAudioLang?: 'hi' | 'en',
  bookPref?: { lang?: AsrLangPref },
  chapterIndex = 0
): 'hi' | 'en' {
  if (!book) return 'en';
  if (isBilingualAudioBook(book)) {
    return resolveActiveAudioLang(book, activeAudioLang);
  }
  if (bookPref?.lang === 'hi' || bookPref?.lang === 'en') {
    return bookPref.lang;
  }
  const hint = `${book.title} ${book.author ?? ''} ${book.chapters[chapterIndex]?.name ?? ''} ${book.description ?? ''}`;
  return /[\u0900-\u097F]/.test(hint) ? 'hi' : 'en';
}

const HI_COMPATIBLE_MODELS: AsrModelId[] = ['indic-conformer-hi', 'whisper-hinglish-int8', 'whisper-small-en-hi'];
const EN_COMPATIBLE_MODELS: AsrModelId[] = ['whisper-base-en-hi', 'whisper-small-en-hi'];

/**
 * Returns the recommended ASR model for the spoken language and honors savedModelId
 * ONLY if it is compatible with that language (prevents IndicConformer on English or Whisper Base on Hindi).
 */
export function resolvePreferredAsrModel(
  lang: 'hi' | 'en',
  savedModelId?: AsrModelId
): AsrModelId {
  const allowed = lang === 'hi' ? HI_COMPATIBLE_MODELS : EN_COMPATIBLE_MODELS;
  if (savedModelId && allowed.includes(savedModelId)) return savedModelId;
  return lang === 'hi' ? 'indic-conformer-hi' : 'whisper-base-en-hi';
}

export function getCompatibleAsrModels(lang: 'hi' | 'en'): AsrModelId[] {
  return lang === 'hi' ? [...HI_COMPATIBLE_MODELS] : [...EN_COMPATIBLE_MODELS];
}

interface VibeStoreState {
  initialized: boolean;
  activeTab: AppTab;
  themePreference: ThemePreference;
  resolvedTheme: 'light' | 'dark' | 'amoled';
  blurEnabled: boolean;
  lockPortrait: boolean;
  playerOpen: boolean;
  playerTrayOpen: boolean;
  driveModeOpen: boolean;
  readerOpen: boolean;
  activeSheet: SheetKind;
  sheetSubTab: string | null;
  activeBookDetailId: string | null;
  editingBookmarkId: string | null;
  editingBookmarkBookId: string | null;
  libraryIntent: { source?: 'local' | 'all' | 'cloud'; status?: 'all' | 'new' | 'started' | 'finished'; focusSearch?: number } | null;
  librarySourceTab: 'local' | 'all' | 'cloud' | null;
  librarySourceUserPicked: boolean;
  toastMessage: string | null;
  toastAction: ToastAction | null;

  controlsLocked: boolean;
  readoutMode: ProgressReadoutMode;
  subtitleOverlayOpen: boolean;
  syncNudgeMs: number;
  audioRoute: 'bt_a2dp' | 'bt_le' | 'wired' | 'speaker';
  lastAutoRewindFeedback: AutoRewindFeedback | null;
  liveAiCues: SubtitleCue[];
  aiRunning: boolean;
  aiStatusText: string;
  autoCcPhase: 'idle' | 'checking' | 'downloading_audio' | 'needs_model' | 'downloading_model' | 'generating' | 'error';
  autoCcMessage: string;
  autoCcDownloadPct: number;
  autoCcRecommendedPackId: string | null;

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
  asrPrefsMap: Record<string, AsrBookPref>;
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
  reloadFromDb(opts?: { preservePlayback?: boolean }): Promise<void>;
  setTab(tab: AppTab): void;
  openLibrary(intent?: { source?: 'local' | 'all' | 'cloud'; status?: 'all' | 'new' | 'started' | 'finished'; focusSearch?: number }): void;
  consumeLibraryIntent(): void;
  setLibrarySourceTab(tab: 'local' | 'all' | 'cloud', userPicked?: boolean): void;
  setTheme(pref: ThemePreference): void;
  cycleTheme(): void;
  setBlurEnabled(enabled: boolean): void;
  setLockPortrait(locked: boolean): void;
  setPlayerOpen(open: boolean): void;
  setPlayerTrayOpen(open: boolean): void;
  setDriveModeOpen(open: boolean): void;
  setReaderOpen(open: boolean): void;
  openSheet(sheet: Exclude<SheetKind, null>, subTab?: string): void;
  closeSheet(): void;
  openBookDetails(bookId: string): void;
  openBookmarkEditor(bookmarkId: string | null, bookId?: string | null): void;
  openQuoteCard(bookmarkId: string | null, bookId?: string | null): void;
  setControlsLocked(locked: boolean): void;
  cycleReadoutMode(): void;
  setSubtitleOverlayOpen(open: boolean): void;
  setSyncNudgeMs(ms: number): void;
  setFastSyncPolling(enabled: boolean): void;
  showToast(msg: string, action?: ToastAction): void;
  clearToast(): void;

  refreshCatalog(force?: boolean): Promise<void>;
  openBook(book: AudiobookItem, chapterIndex?: number, autoPlay?: boolean, overrideStartMs?: number): Promise<void>;
  persistExternalBook(book: AudiobookItem): Promise<void>;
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

  importSrtText(bookId: string, chapterIndex: number, rawSrt: string, lang?: string, silent?: boolean, source?: 'imported' | 'ai'): Promise<number>;
  getActiveCues(bookId: string, chapterIndex: number): SubtitleCue[];
  setLiveAiState(partial: { liveAiCues?: SubtitleCue[]; aiRunning?: boolean; aiStatusText?: string }): void;
  prepareAiSubtitleRun(bookId: string, chapterIndex: number, lang: string, replaceExisting: boolean): void;
  setBookAsrPref(bookId: string, partial: AsrBookPref): Promise<void>;
  clearChapterSubtitles(bookId: string, chapterIndex: number): Promise<void>;
  ensureLiveCaptionsForCurrentChapter(): Promise<void>;
  cancelAutoCc(): Promise<void>;
  quickDownloadModelPack(packId: string): Promise<void>;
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
  downloadChapter(book: AudiobookItem, chapterIndex: number, opts?: { silent?: boolean; audioLang?: 'hi' | 'en' }): Promise<void>;
  cancelOfflineChapter(bookId: string, chapterIndex: number): Promise<void>;
  deleteOfflineBook(bookId: string): Promise<void>;

  setStoragePrefs(partial: { autoDeleteFinished?: boolean; cacheCapGb?: number }): Promise<void>;
  syncWithCloud(force?: boolean): Promise<void>;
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
let lastStableLoadedTrackKey = '';
function setLoadedTrackKey(next: string) {
  loadedTrackKey = next;
  if (next !== '__loading__') {
    lastStableLoadedTrackKey = next;
  }
}
let initPromise: Promise<void> | null = null;
let openSeq = 0;
let langSwitchSeq = 0;
let webOutroSkippedKey = '';
let syncAuthBlocked = false;
let lastSyncAttemptMs = 0;
let syncInFlight: Promise<void> | null = null;
const aiCuesBuffer = new Map<string, SubtitleCue[]>();
const aiLastFlushMs = new Map<string, number>();
const aiActiveRunLang = new Map<string, string>();
const aiReplaceModeKeys = new Set<string>();
const aiSuppressedKeys = new Set<string>();
let autoCcLastExtendAtMs = 0;
let autoCcLastExtendKey = '';
let autoCcLastExtendTargetMs = -1;
let lastObservedSkippedSilenceMs = 0;
let aiUnsubCues: (() => void) | null = null;
let aiUnsubStatus: (() => void) | null = null;
let autoCcSeq = 0;
let autoCcTargetKey = '';
let autoCcWaitingDownloadKey = '';
let autoCcWaitingModelPackId = '';
let autoCcModelUnsub: (() => void) | null = null;
let userEditedMetaMap: Record<string, string[]> = {};
const activeBlobUrls = new Map<string, string>();
const blobUrlToMarker = new Map<string, string>();

function registerLiveBlobUrl(key: string, url: string) {
  const prev = activeBlobUrls.get(key);
  if (prev && prev !== url) {
    blobUrlToMarker.delete(prev);
    try { URL.revokeObjectURL(prev); } catch { /* ignore */ }
  }
  activeBlobUrls.set(key, url);
  blobUrlToMarker.set(url, `idb-blob://${key}`);
}

function dehydrateLocalBook(book: AudiobookItem): AudiobookItem {
  return {
    ...book,
    cover: blobUrlToMarker.get(book.cover) ?? book.cover,
    chapters: book.chapters.map((c) => ({ ...c, url: blobUrlToMarker.get(c.url) ?? c.url }))
  };
}

async function pushAllBookAnnotations(bookId: string): Promise<void> {
  const [allBms, allChs] = await Promise.all([
    db.bookmarks.where('bookId').equals(bookId).toArray(),
    db.characters.where('bookId').equals(bookId).toArray()
  ]);
  await pushAnnotationsToCloud(bookId, allBms, allChs);
}

function resetModuleRuntime() {
  if (sleepInterval !== null) {
    window.clearInterval(sleepInterval);
    sleepInterval = null;
  }
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (autoRewindClearTimer !== null) {
    window.clearTimeout(autoRewindClearTimer);
    autoRewindClearTimer = null;
  }
  sessionAccumMs = 0;
  lastSavedProgressMs = 0;
  bookRepeatDone = 0;
  lastRepeatBookId = '';
  loadedTrackKey = '';
  webOutroSkippedKey = '';
  syncAuthBlocked = false;
  lastSyncAttemptMs = 0;
  aiCuesBuffer.clear();
  aiLastFlushMs.clear();
}

async function rehydrateLocalBookBlobs(books: AudiobookItem[]): Promise<AudiobookItem[]> {
  const out: AudiobookItem[] = [];
  for (const b of books) {
    const needsCover = b.cover?.startsWith('idb-blob://');
    const needsChapter = b.chapters.some((c) => c.url?.startsWith('idb-blob://'));
    if (!needsCover && !needsChapter) {
      out.push(b);
      continue;
    }
    const rows = await db.localBlobs.where('bookId').equals(b.bookId).toArray().catch(() => []);
    const byKey = new Map(rows.map((r) => [r.key, r.blob]));
    const mint = (ref: string): string => {
      if (!ref.startsWith('idb-blob://')) return ref;
      const key = ref.slice('idb-blob://'.length);
      const cached = activeBlobUrls.get(key);
      if (cached) return cached;
      const blob = byKey.get(key);
      if (!blob) return '';
      const url = URL.createObjectURL(blob);
      registerLiveBlobUrl(key, url);
      return url;
    };
    out.push({
      ...b,
      cover: needsCover ? mint(b.cover) : b.cover,
      chapters: b.chapters.map((c) => ({ ...c, url: c.url?.startsWith('idb-blob://') ? mint(c.url) : c.url }))
    });
  }
  return out;
}

async function pruneHistoryTable(): Promise<void> {
  try {
    const total = await db.history.count();
    if (total > 50) {
      const oldest = await db.history.orderBy('timestamp').limit(total - 50).primaryKeys();
      await db.history.bulkDelete(oldest);
    }
  } catch {
    // Non-fatal history prune
  }
}

async function migrateBookFingerprint(oldBookId: string, newBookId: string): Promise<void> {
  if (!oldBookId || !newBookId || oldBookId === newBookId) return;
  await db.transaction(
    'rw',
    [db.progress, db.bookmarks, db.characters, db.bookRules, db.subtitles, db.ebooks, db.ebookSyncMaps, db.history, db.sessions, db.offlineChapters, db.syncQueue, db.settings],
    async () => {
      const oldProg = await db.progress.get(oldBookId);
      if (oldProg) {
        await db.progress.put({ ...oldProg, bookId: newBookId, sourceKind: 'local', updatedAt: new Date().toISOString() });
        await db.progress.delete(oldBookId);
      }
      const bms = await db.bookmarks.where('bookId').equals(oldBookId).toArray();
      if (bms.length) {
        await db.bookmarks.bulkPut(bms.map((b) => ({ ...b, bookId: newBookId })));
      }
      const chars = await db.characters.where('bookId').equals(oldBookId).toArray();
      if (chars.length) {
        await db.characters.bulkPut(chars.map((c) => ({ ...c, bookId: newBookId })));
      }
      const oldRule = await db.bookRules.get(oldBookId);
      if (oldRule) {
        await db.bookRules.put({ ...oldRule, bookId: newBookId });
        await db.bookRules.delete(oldBookId);
      }
      const subs = await db.subtitles.where('bookId').equals(oldBookId).toArray();
      if (subs.length) {
        await db.subtitles.bulkDelete(subs.map((s) => s.key));
        await db.subtitles.bulkPut(subs.map((s) => ({ ...s, bookId: newBookId, key: `${newBookId}:${s.chapterIndex}` })));
      }
      const ebs = await db.ebooks.where('bookId').equals(oldBookId).toArray();
      if (ebs.length) {
        await db.ebooks.bulkDelete(ebs.map((e) => e.id));
        await db.ebooks.bulkPut(ebs.map((e) => ({ ...e, bookId: newBookId, id: `${newBookId}:${e.lang}` })));
      }
      const maps = await db.ebookSyncMaps.where('bookId').equals(oldBookId).toArray();
      if (maps.length) {
        await db.ebookSyncMaps.bulkDelete(maps.map((m) => m.key));
        await db.ebookSyncMaps.bulkPut(maps.map((m) => ({ ...m, bookId: newBookId, key: `${newBookId}:${m.lang}` })));
      }
      const hist = await db.history.where('bookId').equals(oldBookId).toArray();
      if (hist.length) {
        await db.history.bulkPut(hist.map((h) => ({ ...h, bookId: newBookId })));
      }
      const sess = await db.sessions.where('bookId').equals(oldBookId).toArray();
      if (sess.length) {
        await db.sessions.bulkDelete(sess.map((s) => s.id));
        for (const s of sess) {
          const nextId = `${newBookId}:${s.dayIso}`;
          const existing = await db.sessions.get(nextId);
          await db.sessions.put({
            ...s,
            bookId: newBookId,
            id: nextId,
            listenedMs: Math.max(s.listenedMs, existing?.listenedMs ?? 0),
            savedBySpeedMs: Math.max(s.savedBySpeedMs ?? 0, existing?.savedBySpeedMs ?? 0),
            savedBySilenceMs: Math.max(s.savedBySilenceMs ?? 0, existing?.savedBySilenceMs ?? 0)
          });
        }
      }
      const offs = await db.offlineChapters.where('bookId').equals(oldBookId).toArray();
      if (offs.length) {
        await db.offlineChapters.where('bookId').equals(oldBookId).delete();
        await db.offlineChapters.bulkPut(offs.map((o) => ({ ...o, bookId: newBookId })));
      }
      const queued = await db.syncQueue.where('bookId').equals(oldBookId).toArray();
      if (queued.length) {
        await db.syncQueue.bulkDelete(queued.map((q) => q.id));
        await db.syncQueue.bulkPut(
          queued.map((q) => {
            const payload = q.payload && typeof q.payload === 'object' ? { ...(q.payload as Record<string, unknown>), bookId: newBookId } : q.payload;
            return { ...q, id: `${q.kind}:${newBookId}`, bookId: newBookId, payload };
          })
        );
      }
      const qRow = await db.settings.get('queueBookIds');
      const qIds = Array.isArray(qRow?.value) ? (qRow.value as string[]) : [];
      if (qIds.includes(oldBookId)) {
        await db.settings.put({ key: 'queueBookIds', value: Array.from(new Set(qIds.map((id) => (id === oldBookId ? newBookId : id)))) });
      }
      const metaRow = await db.settings.get('userEditedMetaMap');
      if (metaRow?.value && typeof metaRow.value === 'object') {
        const meta = { ...(metaRow.value as Record<string, string[]>) };
        if (meta[oldBookId]) {
          meta[newBookId] = Array.from(new Set([...(meta[newBookId] || []), ...meta[oldBookId]]));
          delete meta[oldBookId];
          userEditedMetaMap = meta;
          await db.settings.put({ key: 'userEditedMetaMap', value: meta });
        }
      }
      const lastRow = await db.settings.get('lastBookId');
      if (lastRow?.value === oldBookId) await db.settings.put({ key: 'lastBookId', value: newBookId });
    }
  );
}

function applyEvictedOfflineItems(
  evicted: Array<{ bookIdDir: string; chapterIndex: number }> | undefined,
  state: VibeStoreState,
  setState: (fn: (s: VibeStoreState) => Partial<VibeStoreState>) => void
) {
  if (!evicted || evicted.length === 0) return;
  const knownIds = [...state.localBooks, ...state.catalog].map((b) => b.bookId);
  const bySafeDir = new Map<string, string>();
  for (const id of knownIds) {
    bySafeDir.set(id.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96), id);
  }
  const keysToDrop: string[] = [];
  for (const ev of evicted) {
    const bookId = bySafeDir.get(ev.bookIdDir) ?? ev.bookIdDir;
    db.offlineChapters.delete([bookId, ev.chapterIndex]).catch(() => {});
    keysToDrop.push(`${bookId}:${ev.chapterIndex}`);
  }
  if (keysToDrop.length > 0) {
    setState((s) => {
      const nextMap = { ...s.offlineMap };
      for (const k of keysToDrop) delete nextMap[k];
      return { offlineMap: nextMap };
    });
  }
}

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
      cover: b.cover ? stripUrlToken(b.cover) : b.cover,
      url: ch?.url ? stripUrlToken(ch.url) : '',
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
  playerTrayOpen: false,
  driveModeOpen: false,
  readerOpen: false,
  activeSheet: null,
  sheetSubTab: null,
  activeBookDetailId: null,
  editingBookmarkId: null,
  editingBookmarkBookId: null,
  libraryIntent: null,
  librarySourceTab: null,
  librarySourceUserPicked: false,
  toastMessage: null,
  toastAction: null,

  controlsLocked: false,
  readoutMode: 'chapter_left',
  subtitleOverlayOpen: false,
  syncNudgeMs: 0,
  audioRoute: 'speaker',
  lastAutoRewindFeedback: null,
  liveAiCues: [],
  aiRunning: false,
  aiStatusText: '',
  autoCcPhase: 'idle',
  autoCcMessage: '',
  autoCcDownloadPct: 0,
  autoCcRecommendedPackId: null,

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
  asrPrefsMap: {},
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
    if (initPromise) return initPromise;
    initPromise = (async () => {

    const [
      themePref,
      blurEnabled,
      lockPortrait,
      readoutMode,
      subtitleOverlayOpenSaved,
      syncNudgeMsSaved,
      savedEffects,
      autoDel,
      capGb,
      queueBookIds,
      savedEditedMeta,
      cachedCat,
      savedLocalBooksRaw,
      savedFolders,
      savedProg,
      savedBookmarks,
      savedChars,
      savedRules,
      savedSubs,
      savedHistory,
      savedSessions,
      savedOffline,
      lastBookId,
      savedAsrPrefs
    ] = await Promise.all([
      getSetting<ThemePreference>('themePreference', 'system'),
      getSetting<boolean>('blurEnabled', true),
      getSetting<boolean>('lockPortrait', true),
      getSetting<ProgressReadoutMode>('readoutMode', 'chapter_left'),
      getSetting<boolean>('subtitleOverlayOpen', false),
      getSetting<number>('syncNudgeMs', 0),
      getSetting<AudioEffectsConfig>('audioEffects', DEFAULT_AUDIO_EFFECTS),
      getSetting<boolean>('autoDeleteFinished', false),
      getSetting<number>('cacheCapGb', 4),
      getSetting<string[]>('queueBookIds', []),
      getSetting<Record<string, string[]>>('userEditedMetaMap', {}),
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
      getSetting<string>('lastBookId', ''),
      getSetting<Record<string, AsrBookPref>>('asrPrefsMap', {})
    ]);
    userEditedMetaMap = savedEditedMeta || {};
    const savedLocalBooks = await rehydrateLocalBookBlobs(savedLocalBooksRaw);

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
      if (c.deletedAt) return;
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
    const lastBookRaw = lastBookId ? allKnown.find((b) => b.bookId === lastBookId) || null : null;
    const savedLastProg = lastBookRaw ? progressMap[lastBookRaw.bookId] : undefined;
    // Restore active bilingual language (EN vs HI) across cold launches
    const lastBook = lastBookRaw && savedLastProg?.activeAudioLang === 'en' && lastBookRaw.chaptersEn?.length
      ? {
          ...lastBookRaw,
          chapters: lastBookRaw.chaptersEn,
          chaptersHi: lastBookRaw.chaptersHi ?? lastBookRaw.chapters,
          totalChapters: lastBookRaw.chaptersEn.length
        }
      : lastBookRaw && savedLastProg?.activeAudioLang === 'hi' && lastBookRaw.chaptersHi?.length
        ? {
            ...lastBookRaw,
            chapters: lastBookRaw.chaptersHi,
            totalChapters: lastBookRaw.chaptersHi.length
          }
        : lastBookRaw;

    set({
      initialized: true,
      themePreference: themePref,
      resolvedTheme,
      blurEnabled,
      lockPortrait,
      readoutMode,
      subtitleOverlayOpen: Boolean(subtitleOverlayOpenSaved),
      syncNudgeMs: Number.isFinite(syncNudgeMsSaved) ? Math.max(-1500, Math.min(1500, Math.round(syncNudgeMsSaved))) : 0,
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
      asrPrefsMap: savedAsrPrefs || {},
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
      const curTrackKey = state.currentBook ? `${state.currentBook.bookId}:${state.currentChapterIndex}` : '';
      const snapExt = snap as typeof snap & { bookId?: string; chapterIndex?: number };
      const snapTrackKey =
        snapExt.bookId !== undefined && snapExt.chapterIndex !== undefined
          ? `${snapExt.bookId}:${snapExt.chapterIndex}`
          : '';
      const trackMatches =
        (Boolean(loadedTrackKey) &&
          loadedTrackKey === curTrackKey &&
          (!snapTrackKey || snapTrackKey === curTrackKey)) ||
        (!loadedTrackKey && Boolean(snapTrackKey) && snapTrackKey === curTrackKey);

      if (trackMatches && !loadedTrackKey && snapTrackKey) {
        setLoadedTrackKey(snapTrackKey);
      }

      if (snap.error && (!snapTrackKey || snapTrackKey === curTrackKey)) {
        state.showToast(snap.error);
      }

      if (!trackMatches) {
        lastTickMs = now;
        return;
      }

      if (snap.isPlaying && state.currentBook) {
        const dt = Math.min(2500, Math.max(0, now - lastTickMs));
        sessionAccumMs += dt;
        if (sessionAccumMs >= 15_000) {
          const add = sessionAccumMs;
          sessionAccumMs = 0;
          const dayIso = todayIso();
          const sid = `${state.currentBook.bookId}:${dayIso}`;
          const existing = state.sessions.find((s) => s.id === sid);
          let measuredSilenceDelta: number | undefined;
          if (isAndroidNative() && typeof snap.skippedSilenceMs === 'number' && Number.isFinite(snap.skippedSilenceMs)) {
            const rawTotal = Math.max(0, snap.skippedSilenceMs);
            if (rawTotal >= lastObservedSkippedSilenceMs) {
              measuredSilenceDelta = rawTotal - lastObservedSkippedSilenceMs;
            } else {
              measuredSilenceDelta = rawTotal;
            }
            lastObservedSkippedSilenceMs = rawTotal;
          }
          const { savedBySpeedMs, savedBySilenceMs } = computeTimeSavedMs(
            add,
            state.playbackSpeed,
            state.effects.skipSilence,
            measuredSilenceDelta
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

      // Web fallback Skip Outro check (guarded per chapter so it never multi-skips)
      if (!isAndroidNative() && snap.isPlaying && state.currentBook && snap.durationMs > 0) {
        const rules = state.bookRulesMap[state.currentBook.bookId];
        const chKey = `${state.currentBook.bookId}:${state.currentChapterIndex}`;
        if (
          rules &&
          rules.skipOutroSec > 0 &&
          rules.repeatMode !== 'file' &&
          !(state.sleep.active && state.sleep.mode === 'end_of_chapter') &&
          snap.durationMs > rules.skipOutroSec * 1000 + 3000 &&
          snap.positionMs >= snap.durationMs - rules.skipOutroSec * 1000 &&
          webOutroSkippedKey !== chKey
        ) {
          webOutroSkippedKey = chKey;
          if (state.currentChapterIndex + 1 < state.currentBook.chapters.length) {
            state.changeChapter(state.currentChapterIndex + 1, true).catch(() => {});
          }
        }
      }

      const nextDur = snap.durationMs > 0 ? snap.durationMs : state.durationMs;
      set({
        isPlaying: snap.isPlaying,
        isBuffering: snap.isBuffering,
        positionMs: snap.positionMs,
        durationMs: nextDur,
        ...(snap.audioRoute && snap.audioRoute !== state.audioRoute ? { audioRoute: snap.audioRoute } : {})
      });

      // Persist progress periodically (~5s), guarded by trackMatches so old ticks never stamp onto a new book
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
          durationMs: Math.round(nextDur),
          totalChapters,
          manualStatus: prev?.manualStatus ?? null,
          activeAudioLang: prev?.activeAudioLang,
          status: deriveBookStatus({
            chapterIndex: state.currentChapterIndex,
            positionMs: snap.positionMs,
            durationMs: nextDur,
            totalChapters,
            manualStatus: prev?.manualStatus ?? null
          }),
          playbackSpeed: state.playbackSpeed,
          updatedAt: new Date().toISOString()
        };
        db.progress.put(nextProg).catch(() => {});
        set((s) => ({ progressMap: { ...s.progressMap, [nextProg.bookId]: nextProg } }));
        // Seamless Auto-Pilot CC: keep the entire chapter generated ahead (and instantly recover after seeks even mid-stream)
        if (
          snap.isPlaying &&
          state.subtitleOverlayOpen &&
          (state.autoCcPhase === 'idle' || state.autoCcPhase === 'generating') &&
          vibeAiAdapter.supported
        ) {
          const curLang = resolveActiveAudioLang(state.currentBook, prev?.activeAudioLang);
          const curSubId = resolveSubtitleBookId(state.currentBook, curLang);
          const subKey = `${curSubId}:${state.currentChapterIndex}`;
          const existingCues = state.subtitleMap[subKey]?.cues ?? [];
          if (existingCues.length > 0) {
            const lastEnd = existingCues[existingCues.length - 1].endMs;
            const firstStart = existingCues[0].startMs;
            const seekedOutside = snap.positionMs + 5_000 < firstStart || snap.positionMs > lastEnd + 8_000;
            const nearEnd =
              state.autoCcPhase === 'idle' &&
              !state.aiRunning &&
              (nextDur <= 0 || lastEnd < nextDur - 3_000) &&
              snap.positionMs >= lastEnd - 60_000;
            const cooldownMs = seekedOutside ? 3_500 : 12_000;
            if ((seekedOutside || nearEnd) && now - autoCcLastExtendAtMs >= cooldownMs) {
              void get().ensureLiveCaptionsForCurrentChapter();
            }
          }
        }
        if (!syncAuthBlocked && (nextProg.sourceKind === 'cloud' || nextProg.positionMs > 5000)) {
          pushProgressToCloud(nextProg).then((r) => {
            if (r.status === 401 || r.status === 403) {
              syncAuthBlocked = true;
              set({ syncStatus: 'error' });
            }
          }).catch(() => {});
        }
        if (isAndroidNative() && engine instanceof NativeMedia3AudioEngine) {
          const ch = state.currentBook.chapters[state.currentChapterIndex];
          const remainingText = formatProgressReadout({
            mode: state.readoutMode,
            positionMs: snap.positionMs,
            durationMs: nextDur,
            chapterIndex: state.currentChapterIndex,
            totalChapters,
            playbackSpeed: state.playbackSpeed
          });
          engine.updateWidget({
            bookId: state.currentBook.bookId,
            title: state.currentBook.title,
            author: state.currentBook.author,
            chapterName: formatShortChapterLabel(ch?.name, state.currentChapterIndex),
            coverUrl: state.currentBook.cover,
            isPlaying: snap.isPlaying,
            progressRatio: nextDur > 0 ? Math.min(1, snap.positionMs / nextDur) : 0,
            remainingText
          }).catch(() => {});
        }
      }
    });

    engine.onChapterEnded(() => {
      const state = get();
      const rules = state.currentBook ? state.bookRulesMap[state.currentBook.bookId] : undefined;
      const finishedBookId = state.currentBook?.bookId;
      const finishedChIdx = state.currentChapterIndex;
      const finishedChUrl = state.currentBook?.chapters[finishedChIdx]?.url;
      const finishedUsedElsewhere = Boolean(
        state.currentBook?.chapters.some((c, i) => i !== finishedChIdx && c.url === finishedChUrl)
      );
      const finishedHasBookmark = Boolean(
        finishedBookId && (state.bookmarksMap[finishedBookId] || []).some(
          (b) => !b.deletedAt && b.chapterIndex === finishedChIdx
        )
      );
      const finishedOffBookId =
        finishedBookId && state.currentBook?.bookId === finishedBookId
          ? resolveSubtitleBookId(state.currentBook, state.progressMap[finishedBookId]?.activeAudioLang)
          : (finishedBookId ?? '');
      const canAutoDeleteBase =
        Boolean(state.autoDeleteFinished && finishedBookId && finishedOffBookId) &&
        rules?.repeatMode !== 'file' &&
        !finishedUsedElsewhere &&
        !finishedHasBookmark &&
        state.offlineMap[`${finishedOffBookId}:${finishedChIdx}`]?.status === 'downloaded';

      const deleteFinishedOffline = (requireChapterAdvance = false, ignoreBookRepeatGuard = false) => {
        if (!canAutoDeleteBase || !finishedBookId || !finishedOffBookId) return;
        if (!ignoreBookRepeatGuard && rules?.repeatMode === 'book') return;
        const cur = get();
        if (requireChapterAdvance && cur.currentBook?.bookId === finishedBookId && cur.currentChapterIndex === finishedChIdx) {
          return;
        }
        const key = `${finishedOffBookId}:${finishedChIdx}`;
        void (async () => {
          if (isAndroidNative()) {
            const del = await VibeDownloader.deleteChapterFile({ bookId: finishedOffBookId, chapterIndex: finishedChIdx }).catch(() => ({ deleted: false }));
            // Also clean phantom Dexie row if native file is already gone (missing on disk)
            if (del && del.deleted === false && (del as { reason?: string }).reason && !(del as { reason?: string }).reason!.toLowerCase().includes('not found')) {
              return;
            }
          }
          await db.offlineChapters.delete([finishedOffBookId, finishedChIdx]).catch(() => {});
          set((st) => {
            const nextMap = { ...st.offlineMap };
            delete nextMap[key];
            return { offlineMap: nextMap };
          });
        })();
      };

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
        state.changeChapter(state.currentChapterIndex + 1, true)
          .then(() => deleteFinishedOffline(true))
          .catch(() => {});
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
          deleteFinishedOffline(false, true);
          state.showToast(`Completed ${limit} book repeat${limit === 1 ? '' : 's'}`);
        }
      } else if (state.queueBookIds.length > 0 && rules?.endOfBookAction !== 'library') {
        const eobAction = rules?.endOfBookAction ?? 'autoplay_preserve_dsp';
        const auto = eobAction === 'autoplay_next' || eobAction === 'autoplay_preserve_dsp';
        const allAvailable = [...state.localBooks, ...state.catalog];
        let nextBook: AudiobookItem | undefined;
        for (const qId of state.queueBookIds) {
          const found = allAvailable.find((b) => b.bookId === qId);
          if (found) {
            nextBook = found;
            state.removeFromQueue(qId);
            break;
          }
          // Prune missing queued book IDs so the queue doesn't stall permanently
          state.removeFromQueue(qId);
        }
        if (nextBook) {
          state.openBook(nextBook, 0, auto)
            .then(() => deleteFinishedOffline())
            .catch(() => {});
          state.showToast(
            eobAction === 'autoplay_preserve_dsp'
              ? `Playing "${nextBook.title}" (DSP preserved)`
              : `Switched to queued "${nextBook.title}"`
          );
        } else {
          engine.pause().catch(() => {});
          deleteFinishedOffline();
        }
      } else if (rules?.endOfBookAction === 'library') {
        engine.pause().catch(() => {});
        deleteFinishedOffline();
        set({ playerOpen: false, activeTab: 'library' });
      } else {
        engine.pause().catch(() => {});
        deleteFinishedOffline();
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
          if (sleepInterval !== null) {
            window.clearInterval(sleepInterval);
            sleepInterval = null;
          }
          if (ev.mode === 'minutes' && ev.endsAtMs > 0) {
            sleepInterval = window.setInterval(() => {
              const s = get();
              if (!s.sleep.active || s.sleep.mode !== 'minutes' || !s.sleep.endsAtMs) {
                if (sleepInterval !== null) {
                  window.clearInterval(sleepInterval);
                  sleepInterval = null;
                }
                return;
              }
              const rem = Math.max(0, Math.ceil((s.sleep.endsAtMs - Date.now()) / 1000));
              set((st) => ({ sleep: { ...st.sleep, remainingSec: rem } }));
            }, 1000);
          }
        }
      });
      engine.onPlaybackError((message) => {
        get().showToast(message || 'Audio playback error');
      });
      engine.onShakeDetected(() => {
        get().showToast('Shake detected — sleep timer reset (+15m)');
      });
      engine.onAutoRewindApplied((arg1: number | { rewindMs: number; pauseGapMs?: number; previousPosMs?: number }, pauseGapArg?: number, prevPosArg?: number) => {
        const s = get();
        const rewindMs = typeof arg1 === 'object' ? arg1.rewindMs : arg1;
        const pauseGapMs = typeof arg1 === 'object' ? (arg1.pauseGapMs ?? 0) : (pauseGapArg ?? 0);
        const nativePrevPos = typeof arg1 === 'object' ? arg1.previousPosMs : prevPosArg;
        if (!rewindMs || rewindMs <= 0 || !s.currentBook) return;
        const rewindSec = Math.max(1, Math.round(rewindMs / 1000));
        const pauseGapMin = Math.max(0, Math.round(pauseGapMs / 60000));
        const feedback: AutoRewindFeedback = {
          bookId: s.currentBook.bookId,
          chapterIndex: s.currentChapterIndex,
          rewindSec,
          pauseGapMin,
          previousPosMs: typeof nativePrevPos === 'number' ? nativePrevPos : s.positionMs + rewindMs,
          expiresAtMs: Date.now() + 8000
        };
        set({ lastAutoRewindFeedback: feedback });
        if (autoRewindClearTimer !== null) window.clearTimeout(autoRewindClearTimer);
        autoRewindClearTimer = window.setTimeout(() => set({ lastAutoRewindFeedback: null }), 8200);
        if (s.playerOpen || s.activeTab !== 'listen') {
          s.showToast(`Rewound ${rewindSec}s after pause`, {
            label: 'Undo',
            onClick: () => get().undoAutoRewind()
          });
        }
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
        if (nextStack[0]) {
          db.history.put(nextStack[0]).then(() => pruneHistoryTable()).catch(() => {});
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
        const key = `${ev.bookId}:${ev.chapterIndex}`;
        if (autoCcWaitingDownloadKey === key) {
          if (ev.status === 'downloading' || ev.status === 'queued') {
            set({
              autoCcPhase: 'downloading_audio',
              autoCcDownloadPct: ev.progressPercent ?? 0,
              autoCcMessage: `${ev.progressPercent ?? 0}% · Caching offline`
            });
          } else if (ev.status === 'downloaded') {
            autoCcWaitingDownloadKey = '';
            set({ autoCcDownloadPct: 100 });
            const cur = get();
            const curLang = cur.currentBook ? resolveActiveAudioLang(cur.currentBook, cur.progressMap[cur.currentBook.bookId]?.activeAudioLang) : 'hi';
            const curOffBookId = cur.currentBook ? resolveSubtitleBookId(cur.currentBook, curLang) : '';
            const matchesBook = ev.bookId === curOffBookId || (!isBilingualAudioBook(cur.currentBook) && cur.currentBook?.bookId === ev.bookId);
            if (cur.subtitleOverlayOpen && matchesBook && cur.currentChapterIndex === ev.chapterIndex) {
              void get().ensureLiveCaptionsForCurrentChapter();
            }
          } else if (ev.status === 'failed') {
            autoCcWaitingDownloadKey = '';
            set({
              autoCcPhase: 'error',
              autoCcMessage: ev.error || 'Chapter download failed for captions'
            });
          }
        }
        if (ev.status === 'downloaded') {
          const st = get();
          if (st.cacheCapGb > 0) {
            const protBookId = st.currentBook
              ? resolveSubtitleBookId(st.currentBook, st.progressMap[st.currentBook.bookId]?.activeAudioLang)
              : undefined;
            VibeDownloader.enforceCacheCap({
              maxBytes: Math.round(st.cacheCapGb * 1024 * 1024 * 1024),
              protectBookId: protBookId,
              protectChapterIndex: st.currentChapterIndex
            }).then((res) => applyEvictedOfflineItems(res?.evictedItems, get(), set)).catch(() => {});
          }
        }
      }).catch(() => {});
      if (capGb > 0) {
        VibeDownloader.enforceCacheCap({
          maxBytes: Math.round(capGb * 1024 * 1024 * 1024),
          protectBookId: lastBook?.bookId,
          protectChapterIndex: lastBook ? (progressMap[lastBook.bookId]?.chapterIndex ?? 0) : 0
        }).then((res) => applyEvictedOfflineItems(res?.evictedItems, get(), set)).catch(() => {});
      }
    }

    // Helper: canonical AI subtitle upsert so both 5s flush and terminal status keep source='ai'
    const upsertAiSubtitleTrack = (bookId: string, chapterIndex: number, lang: string, cues: SubtitleCue[]) => {
      const trackKey = `${bookId}:${chapterIndex}`;
      const aiTrack: SubtitleTrackRecord = {
        key: trackKey,
        bookId,
        chapterIndex,
        lang,
        source: 'ai',
        cues,
        updatedAt: new Date().toISOString()
      };
      db.subtitles.put(aiTrack).catch(() => {});
      set((cur) => ({ subtitleMap: { ...cur.subtitleMap, [trackKey]: aiTrack } }));
    };

    const matchesCurrentSub = (evBookId: string, evChIdx: number): boolean => {
      const st = get();
      if (!st.currentBook || st.currentChapterIndex !== evChIdx) return false;
      const curLang = resolveActiveAudioLang(st.currentBook, st.progressMap[st.currentBook.bookId]?.activeAudioLang);
      const curSubBookId = resolveSubtitleBookId(st.currentBook, curLang);
      return evBookId === curSubBookId || (!isBilingualAudioBook(st.currentBook) && evBookId === st.currentBook.bookId);
    };

    // Background AI subtitle listeners so closing SubtitlesAiSheet never drops cues or strands aiRunning
    if (!aiUnsubCues) {
      aiUnsubCues = vibeAiAdapter.onSubtitleCue((ev) => {
        const st = get();
        const key = `${ev.bookId}:${ev.chapterIndex}`;
        if (aiSuppressedKeys.has(key)) return;
        const existingTrack = st.subtitleMap[key];
        const isCurrent = matchesCurrentSub(ev.bookId, ev.chapterIndex);
        const lang = aiActiveRunLang.get(key) || existingTrack?.lang || 'auto';
        const isReplace = aiReplaceModeKeys.has(key);
        const incoming: SubtitleCue = {
          index: ev.index,
          startMs: ev.startMs,
          endMs: ev.endMs,
          text: ev.text,
          lang
        };
        const buffered = aiCuesBuffer.get(key);
        const base = isReplace
          ? (buffered ?? [])
          : buffered && buffered.length >= (existingTrack?.cues.length ?? 0)
            ? buffered
            : isCurrent && st.liveAiCues.length >= (existingTrack?.cues.length ?? 0)
              ? st.liveAiCues
              : (existingTrack?.cues ?? []);
        let merged: SubtitleCue[];
        const last = base[base.length - 1];
        if (!last || incoming.startMs >= last.startMs + 1200) {
          // O(1) monotonic tail-append fast path (avoids O(N^2) sort/reindex on long live ASR streams)
          merged = [...base, { ...incoming, index: base.length + 1 }];
        } else {
          // Check tail window first for near-latest duplicates; only sort when genuinely out-of-order
          const tailStart = Math.max(0, base.length - 8);
          let replacedIdx = -1;
          for (let i = base.length - 1; i >= tailStart; i -= 1) {
            if (Math.abs(base[i].startMs - incoming.startMs) < 1200) {
              replacedIdx = i;
              break;
            }
          }
          if (replacedIdx >= 0) {
            merged = base.slice();
            merged[replacedIdx] = { ...incoming, index: replacedIdx + 1 };
          } else {
            const exists = base.some((c) => Math.abs(c.startMs - incoming.startMs) < 1200);
            merged = (exists
              ? base.map((c) => (Math.abs(c.startMs - incoming.startMs) < 1200 ? incoming : c))
              : [...base, incoming]
            )
              .sort((a, b) => a.startMs - b.startMs)
              .map((c, idx) => ({ ...c, index: idx + 1 }));
          }
        }
        aiCuesBuffer.set(key, merged);
        if (isCurrent) {
          set({ liveAiCues: merged });
        }
        const nowMs = Date.now();
        if (nowMs - (aiLastFlushMs.get(key) ?? 0) >= 5000) {
          aiLastFlushMs.set(key, nowMs);
          upsertAiSubtitleTrack(ev.bookId, ev.chapterIndex, lang, merged);
        }
      });
    }
    if (!aiUnsubStatus) {
      aiUnsubStatus = vibeAiAdapter.onSubtitleStatus((ev) => {
        const st = get();
        const isCurrent = matchesCurrentSub(ev.bookId, ev.chapterIndex);
        const key = `${ev.bookId}:${ev.chapterIndex}`;
        if (aiSuppressedKeys.has(key)) {
          if (ev.status === 'done' || ev.status === 'error' || ev.status === 'paused' || ev.status === 'cancelled') {
            aiLastFlushMs.delete(key);
            aiCuesBuffer.delete(key);
            aiActiveRunLang.delete(key);
            aiReplaceModeKeys.delete(key);
          }
          return;
        }
        const isTerminal =
          ev.status === 'done' ||
          ev.status === 'error' ||
          ev.status === 'paused' ||
          ev.status === 'cancelled';
        if (isTerminal) {
          const pending = aiCuesBuffer.get(key);
          const resolvedLang = aiActiveRunLang.get(key) || st.subtitleMap[key]?.lang || 'auto';
          if (pending && pending.length > 0 && !(aiReplaceModeKeys.has(key) && ev.status === 'paused')) {
            upsertAiSubtitleTrack(ev.bookId, ev.chapterIndex, resolvedLang, pending);
          }
          aiLastFlushMs.delete(key);
          aiCuesBuffer.delete(key);
          aiActiveRunLang.delete(key);
          aiReplaceModeKeys.delete(key);
        }
        if (ev.status === 'done') {
          const cuesToIndex = isCurrent && st.liveAiCues.length > 0
            ? st.liveAiCues
            : (st.subtitleMap[key]?.cues ?? []);
          if (cuesToIndex.length > 0 && vibeAiAdapter.supported) {
            vibeAiAdapter.indexBookCues(ev.bookId, ev.chapterIndex, cuesToIndex).catch(() => {});
          }
        }
        if (isCurrent) {
          const autoCcPatch: Partial<Pick<VibeStoreState, 'autoCcPhase' | 'autoCcMessage'>> = {};
          if (isTerminal && st.autoCcPhase === 'generating') {
            if (ev.status === 'error' || ev.status === 'paused') {
              autoCcPatch.autoCcPhase = 'error';
              autoCcPatch.autoCcMessage = ev.message || 'Unable to generate live captions.';
            } else {
              autoCcPatch.autoCcPhase = 'idle';
              autoCcPatch.autoCcMessage = '';
            }
          }
          set({
            aiStatusText: ev.message,
            ...(isTerminal ? { aiRunning: false } : {}),
            ...autoCcPatch
          });
        } else if (isTerminal) {
          aiCuesBuffer.delete(key);
        }
      });
    }

    get().refreshCatalog(false).catch(() => {});
    get().syncWithCloud().catch(() => {});
    })().catch((err) => {
      initPromise = null;
      get().showToast(err instanceof Error ? `Init failed: ${err.message}` : 'Failed to load local library');
      throw err;
    });
    return initPromise;
  },

  async reloadFromDb(opts) {
    const preservePlayback = Boolean(opts?.preservePlayback);
    // Stop active playback ONLY on destructive reloads (backup restore), never during background SAF rescans
    if (!preservePlayback) {
      await engine.pause().catch(() => {});
      set({ isPlaying: false });
      resetModuleRuntime();
    }
    const [
      themePref,
      blurEnabled,
      lockPortrait,
      readoutMode,
      subtitleOverlayOpenSaved,
      syncNudgeMsSaved,
      savedEffects,
      autoDel,
      capGb,
      queueBookIds,
      savedEditedMeta,
      savedLocalBooksRaw,
      savedFolders,
      savedProg,
      savedBookmarks,
      savedChars,
      savedSessions,
      savedRules,
      savedSubs,
      savedHistory,
      savedOffline
    ] = await Promise.all([
      getSetting<ThemePreference>('themePreference', 'system'),
      getSetting<boolean>('blurEnabled', true),
      getSetting<boolean>('lockPortrait', true),
      getSetting<ProgressReadoutMode>('readoutMode', 'chapter_left'),
      getSetting<boolean>('subtitleOverlayOpen', false),
      getSetting<number>('syncNudgeMs', 0),
      getSetting<AudioEffectsConfig>('audioEffects', DEFAULT_AUDIO_EFFECTS),
      getSetting<boolean>('autoDeleteFinished', false),
      getSetting<number>('cacheCapGb', 4),
      getSetting<string[]>('queueBookIds', []),
      getSetting<Record<string, string[]>>('userEditedMetaMap', {}),
      db.localBooks.toArray(),
      db.safFolders.toArray(),
      db.progress.toArray(),
      db.bookmarks.toArray(),
      db.characters.toArray(),
      db.sessions.toArray(),
      db.bookRules.toArray().catch(() => []),
      db.subtitles.toArray().catch(() => []),
      db.history.orderBy('timestamp').reverse().limit(50).toArray().catch(() => []),
      db.offlineChapters.toArray().catch(() => [])
    ]);
    userEditedMetaMap = savedEditedMeta || {};
    const savedLocalBooks = await rehydrateLocalBookBlobs(savedLocalBooksRaw);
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
      if (c.deletedAt) return;
      if (!charactersMap[c.bookId]) charactersMap[c.bookId] = [];
      charactersMap[c.bookId].push(c);
    });
    const bookRulesMap: Record<string, PerBookRules> = {};
    savedRules.forEach((r) => { bookRulesMap[r.bookId] = r; });
    const subtitleMap: Record<string, SubtitleTrackRecord> = {};
    savedSubs.forEach((s) => { subtitleMap[s.key] = s; });
    const offlineMap: Record<string, OfflineChapterState> = {};
    savedOffline.forEach((o) => { offlineMap[`${o.bookId}:${o.chapterIndex}`] = o; });
    const lastBookId = await getSetting<string>('lastBookId', '');
    const allKnown = [...savedLocalBooks, ...get().catalog];
    const prevCur = get().currentBook;
    const targetBookId = lastBookId && (!prevCur || !allKnown.some((b) => b.bookId === prevCur.bookId))
      ? lastBookId
      : prevCur?.bookId || lastBookId;
    const rawMatchedBook = targetBookId ? allKnown.find((b) => b.bookId === targetBookId) || null : null;
    const savedLastProg = rawMatchedBook ? progressMap[rawMatchedBook.bookId] : undefined;
    // Restore bilingual audio track selection matching saved activeAudioLang
    const matchedBook = rawMatchedBook && savedLastProg?.activeAudioLang === 'en' && rawMatchedBook.chaptersEn?.length
      ? {
          ...rawMatchedBook,
          chapters: rawMatchedBook.chaptersEn,
          chaptersHi: rawMatchedBook.chaptersHi ?? rawMatchedBook.chapters,
          totalChapters: rawMatchedBook.chaptersEn.length
        }
      : rawMatchedBook && savedLastProg?.activeAudioLang === 'hi' && rawMatchedBook.chaptersHi?.length
        ? {
            ...rawMatchedBook,
            chapters: rawMatchedBook.chaptersHi,
            totalChapters: rawMatchedBook.chaptersHi.length
          }
        : rawMatchedBook;
    const rawChapterIndex = matchedBook ? (savedLastProg?.chapterIndex ?? 0) : get().currentChapterIndex;
    const nextChapterIndex = matchedBook
      ? (matchedBook.chapters.length > 0 ? Math.max(0, Math.min(matchedBook.chapters.length - 1, Math.floor(rawChapterIndex))) : 0)
      : rawChapterIndex;
    const nextPositionMs = matchedBook ? (savedLastProg?.positionMs ?? 0) : get().positionMs;
    const nextDurationMs = matchedBook ? (savedLastProg?.durationMs ?? matchedBook.chapters[nextChapterIndex]?.durationMs ?? 0) : get().durationMs;
    const nextPlaybackSpeed = matchedBook ? (savedLastProg?.playbackSpeed ?? get().playbackSpeed) : get().playbackSpeed;
    set({
      themePreference: themePref,
      resolvedTheme,
      blurEnabled,
      lockPortrait,
      readoutMode,
      subtitleOverlayOpen: Boolean(subtitleOverlayOpenSaved),
      syncNudgeMs: Number.isFinite(syncNudgeMsSaved) ? Math.max(-1500, Math.min(1500, Math.round(syncNudgeMsSaved))) : 0,
      effects: mergedEffects,
      autoDeleteFinished: autoDel,
      cacheCapGb: capGb,
      queueBookIds,
      localBooks: savedLocalBooks,
      safFolders: savedFolders,
      progressMap,
      bookmarksMap,
      charactersMap,
      sessions: savedSessions,
      bookRulesMap,
      subtitleMap,
      asrPrefsMap: await getSetting<Record<string, AsrBookPref>>('asrPrefsMap', {}),
      historyStack: savedHistory,
      offlineMap,
      ...(preservePlayback
        ? {}
        : matchedBook
          ? {
              currentBook: matchedBook,
              currentChapterIndex: nextChapterIndex,
              positionMs: nextPositionMs,
              durationMs: nextDurationMs,
              playbackSpeed: nextPlaybackSpeed,
              liveAiCues: [],
              aiRunning: false,
              aiStatusText: ''
            }
          : {
              currentBook: null,
              currentChapterIndex: 0,
              positionMs: 0,
              durationMs: 0,
              playerOpen: false,
              liveAiCues: [],
              aiRunning: false,
              aiStatusText: ''
            })
    });
    await engine.applyEffects(mergedEffects);
  },

  setTab(tab) {
    set({ activeTab: tab });
  },

  openLibrary(intent) {
    set({ activeTab: 'library', libraryIntent: intent ?? null });
  },

  consumeLibraryIntent() {
    set({ libraryIntent: null });
  },

  setLibrarySourceTab(tab, userPicked = false) {
    set((s) => ({
      librarySourceTab: tab,
      librarySourceUserPicked: userPicked ? true : s.librarySourceUserPicked
    }));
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
    set(open ? { playerOpen: true } : { playerOpen: false, playerTrayOpen: false });
  },

  setPlayerTrayOpen(open) {
    set({ playerTrayOpen: open });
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
    set({ activeSheet: null, sheetSubTab: null, editingBookmarkId: null, editingBookmarkBookId: null });
  },

  openBookDetails(bookId) {
    set({ activeBookDetailId: bookId, activeSheet: 'details', sheetSubTab: null });
  },

  openBookmarkEditor(bookmarkId, bookId) {
    set({
      editingBookmarkId: bookmarkId,
      editingBookmarkBookId: bookId ?? get().currentBook?.bookId ?? null,
      activeSheet: 'mark',
      sheetSubTab: 'bookmark'
    });
  },

  openQuoteCard(bookmarkId, bookId) {
    set({
      editingBookmarkId: bookmarkId,
      editingBookmarkBookId: bookId ?? get().currentBook?.bookId ?? null,
      activeSheet: 'mark',
      sheetSubTab: 'quote'
    });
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
    setSetting('subtitleOverlayOpen', open).catch(() => {});
    if (open) {
      void get().ensureLiveCaptionsForCurrentChapter();
    } else {
      if (get().autoCcPhase !== 'idle' || get().aiRunning) {
        void get().cancelAutoCc();
      }
      // Free native ONNX recognizer arena (~250-350 MB) cleanly when user turns CC off
      void vibeAiAdapter.releaseAsrMemory?.();
    }
  },

  setSyncNudgeMs(ms) {
    const clamped = Number.isFinite(ms) ? Math.max(-1500, Math.min(1500, Math.round(ms))) : 0;
    set({ syncNudgeMs: clamped });
    setSetting('syncNudgeMs', clamped).catch(() => {});
  },

  setFastSyncPolling(enabled) {
    engine.setFastSyncPolling?.(enabled).catch(() => {});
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
        const edited = new Set(userEditedMetaMap[item.bookId] || []);
        const useUpstream = force || !(prev.chapters?.length);
        const mergedChapters = useUpstream && item.chapters?.length ? item.chapters : (prev.chapters?.length ? prev.chapters : item.chapters);
        const mergedChaptersHi = useUpstream && item.chaptersHi?.length ? item.chaptersHi : (prev.chaptersHi?.length ? prev.chaptersHi : item.chaptersHi);
        const mergedChaptersEn = useUpstream && item.chaptersEn?.length ? item.chaptersEn : (prev.chaptersEn?.length ? prev.chaptersEn : item.chaptersEn);
        return {
          ...item,
          title: edited.has('title') ? prev.title : item.title,
          author: edited.has('author') ? prev.author : item.author,
          cover: edited.has('cover') ? (prev.cover || item.cover) : (item.cover || prev.cover),
          description: edited.has('description') ? prev.description : (item.description ?? prev.description),
          narrator: edited.has('narrator') ? prev.narrator : (prev.narrator ?? item.narrator),
          series: edited.has('series') ? prev.series : (prev.series ?? item.series),
          chapters: mergedChapters,
          chaptersEn: mergedChaptersEn,
          chaptersHi: mergedChaptersHi,
          totalChapters: mergedChapters.length || item.totalChapters
        };
      });
      await db.catalog.bulkPut(mergedCatalog.map((b) => ({ ...b, cachedAt: nowIso })));
      set((s) => {
        const external = s.catalog.filter(
          (b) => (b.bookId.startsWith('abs_') || b.bookId.startsWith('opds_')) && !mergedCatalog.some((m) => m.bookId === b.bookId)
        );
        return { catalog: [...external, ...mergedCatalog], catalogLoading: false, catalogError: null };
      });
      pushAutoLibrarySnapshot(get());
    } catch (err) {
      set({
        catalogLoading: false,
        catalogError: err instanceof Error ? err.message : 'Unable to refresh catalog'
      });
    }
  },

  async openBook(book, chapterIndex, autoPlay = true, overrideStartMs) {
    const seq = ++openSeq;
    loadedTrackKey = '__loading__';
    const restoreLoadedKey = () => {
      if (openSeq === seq && loadedTrackKey === '__loading__') {
        loadedTrackKey = lastStableLoadedTrackKey;
      }
    };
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
        if (openSeq !== seq) return;
        const cleanChapters = normalizeChapterList(detail.chapters);
        const cleanChaptersEn = normalizeChapterList(detail.chapters_en);
        if (cleanChapters.length === 0 && cleanChaptersEn.length === 0) {
          restoreLoadedKey();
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
        if (openSeq === seq) {
          restoreLoadedKey();
          get().showToast('Failed to load chapter list (check connection)');
        }
        return;
      }
    }

    if (openSeq !== seq) return;
    if (!resolvedBook.chapters.length) {
      restoreLoadedKey();
      get().showToast('No playable chapters in this book');
      return;
    }

    const saved = get().progressMap[resolvedBook.bookId];
    // Respect saved bilingual activeAudioLang even when jumping directly to a chapterIndex
    // (bookmarks, characters, undo history), unless caller already passed that language's chapter list.
    const callerPassedEn = Boolean(resolvedBook.chaptersEn?.length && resolvedBook.chapters === resolvedBook.chaptersEn);
    const callerPassedHi = Boolean(resolvedBook.chaptersHi?.length && resolvedBook.chapters === resolvedBook.chaptersHi);
    if (saved?.activeAudioLang === 'en' && resolvedBook.chaptersEn?.length && !callerPassedEn) {
      resolvedBook = {
        ...resolvedBook,
        chapters: resolvedBook.chaptersEn,
        chaptersHi: resolvedBook.chaptersHi ?? resolvedBook.chapters,
        totalChapters: resolvedBook.chaptersEn.length
      };
    } else if (saved?.activeAudioLang === 'hi' && resolvedBook.chaptersHi?.length && !callerPassedHi) {
      resolvedBook = {
        ...resolvedBook,
        chapters: resolvedBook.chaptersHi,
        totalChapters: resolvedBook.chaptersHi.length
      };
    }
    const targetIdx = Math.min(
      resolvedBook.chapters.length - 1,
      Math.max(0, chapterIndex ?? saved?.chapterIndex ?? 0)
    );
    const rules = get().bookRulesMap[resolvedBook.bookId] ?? createDefaultBookRules(resolvedBook.bookId);
    const baseStartMs = overrideStartMs !== undefined
      ? Math.max(0, Math.round(overrideStartMs))
      : chapterIndex === undefined
        ? (saved?.positionMs ?? 0)
        : 0;
    const ch = resolvedBook.chapters[targetIdx];
    const rawIntroMs = overrideStartMs === undefined && baseStartMs === 0 ? rules.skipIntroSec * 1000 : 0;
    const safeIntroMs = ch.durationMs && ch.durationMs > 1000
      ? Math.min(rawIntroMs, ch.durationMs - 1000)
      : ch.durationMs && ch.durationMs > 0
        ? 0
        : rawIntroMs;
    const startMs = Math.max(baseStartMs, safeIntroMs);
    const speed = saved?.playbackSpeed ?? get().playbackSpeed ?? 1;

    const nextLang = resolveActiveAudioLang(
      resolvedBook,
      callerPassedEn ? 'en' : callerPassedHi ? 'hi' : saved?.activeAudioLang
    );
    const offBookId = resolveSubtitleBookId(resolvedBook, nextLang);
    const off = get().offlineMap[`${offBookId}:${targetIdx}`];
    let playUrl = off?.status === 'downloaded' && off.localUri ? off.localUri : ch.url;
    if (off?.status !== 'downloaded' && resolvedBook.bookId.startsWith('abs_')) {
      const [servers, tokens] = await Promise.all([
        db.servers.toArray().catch(() => [] as RemoteServerConfig[]),
        getSetting<Record<string, string>>('serverTokens', {})
      ]);
      const srv = servers.find((sr) => resolvedBook.bookId.startsWith(`abs_${sr.id}_`));
      if (srv && tokens[srv.id]) {
        playUrl = attachAbsToken(playUrl, srv.baseUrl, tokens[srv.id], Boolean(srv.allowLanHttp));
      }
    }
    const ambient = await extractCoverAmbient(resolvedBook.cover);
    if (openSeq !== seq) return;

    const prevBook = get().currentBook;
    const prevLang = prevBook ? resolveActiveAudioLang(prevBook, get().progressMap[prevBook.bookId]?.activeAudioLang) : undefined;
    const prevTrackKey = prevBook ? resolveTrackKey(prevBook, get().currentChapterIndex, prevLang) : '';
    const prevChUrl = prevBook?.chapters[get().currentChapterIndex]?.url ?? '';
    const nextTrackKey = resolveTrackKey(resolvedBook, targetIdx, nextLang);
    const switchedTrack = prevTrackKey !== nextTrackKey || prevChUrl !== ch.url;
    if (lastRepeatBookId !== resolvedBook.bookId) {
      lastRepeatBookId = resolvedBook.bookId;
      bookRepeatDone = 0;
    }
    webOutroSkippedKey = '';
    if (autoRewindClearTimer !== null) {
      window.clearTimeout(autoRewindClearTimer);
      autoRewindClearTimer = null;
    }
    if (switchedTrack) {
      if (get().aiRunning) {
        vibeAiAdapter.stopLookaheadSubtitles().catch(() => {});
      }
      autoCcSeq += 1;
      autoCcTargetKey = '';
      autoCcWaitingDownloadKey = '';
      if (!autoCcWaitingModelPackId && autoCcModelUnsub) {
        autoCcModelUnsub();
        autoCcModelUnsub = null;
      }
    }

    // Lazily probe remaining chapter durations for multi-file local SAF books so book_left / Page Match stay exact
    if (
      isAndroidNative() &&
      resolvedBook.sourceKind === 'local' &&
      resolvedBook.chapters.length > 1 &&
      resolvedBook.chapters.some((c) => !(c.durationMs && c.durationMs > 0)) &&
      resolvedBook.chapters.every((c) => c.url.startsWith('content://') || c.url.startsWith('file://'))
    ) {
      const targetBookId = resolvedBook.bookId;
      SafLibrary.probeChapterDurations({ uris: resolvedBook.chapters.map((c) => c.url) })
        .then(({ durationsMs }) => {
          if (openSeq !== seq || !Array.isArray(durationsMs) || durationsMs.length === 0) return;
          const patched = resolvedBook.chapters.map((c, idx) =>
            durationsMs[idx] > 0 ? { ...c, durationMs: durationsMs[idx] } : c
          );
          const updatedBook: AudiobookItem = { ...resolvedBook, chapters: patched };
          db.localBooks.put({ ...dehydrateLocalBook(updatedBook), cachedAt: new Date().toISOString() }).catch(() => {});
          set((st) => ({
            localBooks: st.localBooks.map((b) => (b.bookId === targetBookId ? updatedBook : b)),
            ...(st.currentBook?.bookId === targetBookId ? { currentBook: updatedBook } : {})
          }));
        })
        .catch(() => {});
    }

    set({
      currentBook: resolvedBook,
      currentChapterIndex: targetIdx,
      positionMs: startMs,
      durationMs: ch.durationMs ?? 0,
      playbackSpeed: speed,
      ambientGlow: ambient,
      playerOpen: true,
      lastAutoRewindFeedback: null,
      ...(switchedTrack
        ? {
            liveAiCues: [],
            aiRunning: false,
            aiStatusText: '',
            ...(!autoCcWaitingModelPackId ? { autoCcPhase: 'idle' as const, autoCcMessage: '', autoCcDownloadPct: 0 } : {})
          }
        : {})
    });

    setSetting('lastBookId', resolvedBook.bookId).catch(() => {});

    const pitch = semitonesToPitchRatio(get().effects.pitchSemitones);
    if (openSeq !== seq) return;
    try {
      await engine.setSpeed(speed, pitch);
      if (openSeq !== seq) return;
      if (engine.setBookRules) await engine.setBookRules(rules);
      if (openSeq !== seq) return;
      const clipChapter = Boolean(resolvedBook.chapters.some((c) => (c.startMs ?? 0) > 0 && c.url === ch.url));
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
          isLocal: resolvedBook.sourceKind === 'local' || off?.status === 'downloaded',
          clipChapter
        } as Parameters<AudioEngineAdapter['loadAndPlay']>[0],
        startMs,
        autoPlay
      );
      if (openSeq === seq) {
        setLoadedTrackKey(`${resolvedBook.bookId}:${targetIdx}`);
        if (switchedTrack && get().subtitleOverlayOpen && !autoCcWaitingModelPackId) {
          void get().ensureLiveCaptionsForCurrentChapter();
        }
      }
    } catch (err) {
      if (openSeq === seq && loadedTrackKey === '__loading__') {
        loadedTrackKey = lastStableLoadedTrackKey;
      }
      get().showToast(err instanceof Error ? `Playback error: ${err.message}` : 'Unable to start playback');
    }
  },

  async persistExternalBook(book) {
    const scrubbed: AudiobookItem = {
      ...book,
      cover: book.cover ? stripUrlToken(book.cover) : book.cover,
      chapters: book.chapters.map((c) => ({ ...c, url: stripUrlToken(c.url) }))
    };
    await db.catalog.put({ ...scrubbed, cachedAt: new Date().toISOString() });
    set((s) => ({
      catalog: [scrubbed, ...s.catalog.filter((b) => b.bookId !== scrubbed.bookId)]
    }));
  },

  async switchAudioLanguage(lang) {
    const mySeq = ++langSwitchSeq;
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
    const nextDur = targetList[nextIdx]?.durationMs ?? 0;
    const prevDur = s.durationMs > 0 ? s.durationMs : (book.chapters[s.currentChapterIndex]?.durationMs ?? 0);
    const ratio = prevDur > 0 && s.positionMs > 0 ? Math.max(0, Math.min(0.98, s.positionMs / prevDur)) : 0;
    const mappedStartMs = nextDur > 0 && ratio > 0 ? Math.round(ratio * nextDur) : 0;
    const swapped: AudiobookItem = {
      ...book,
      chapters: targetList,
      chaptersHi: book.chaptersHi ?? (lang === 'en' ? book.chapters : undefined),
      chaptersEn: book.chaptersEn,
      totalChapters: targetList.length
    };
    const prevProg = s.progressMap[book.bookId];
    const updatedProg: BookProgress = prevProg
      ? {
          ...prevProg,
          activeAudioLang: lang,
          chapterIndex: nextIdx,
          positionMs: mappedStartMs,
          durationMs: nextDur,
          totalChapters: targetList.length,
          updatedAt: new Date().toISOString()
        }
      : {
          bookId: book.bookId,
          sourceKind: book.sourceKind,
          fileFingerprint: book.fileFingerprint,
          chapterIndex: nextIdx,
          positionMs: mappedStartMs,
          durationMs: nextDur,
          totalChapters: targetList.length,
          manualStatus: null,
          activeAudioLang: lang,
          status: deriveBookStatus({ chapterIndex: nextIdx, positionMs: mappedStartMs, durationMs: nextDur, totalChapters: targetList.length }),
          playbackSpeed: s.playbackSpeed,
          updatedAt: new Date().toISOString()
        };
    await db.progress.put(updatedProg);
    // Cancel any in-flight ASR / auto-CC watcher for the previous audio language immediately
    if (get().aiRunning) {
      await vibeAiAdapter.stopLookaheadSubtitles().catch(() => {});
    }
    autoCcSeq += 1;
    autoCcTargetKey = '';
    autoCcWaitingDownloadKey = '';
    autoCcWaitingModelPackId = '';
    autoCcLastExtendAtMs = 0;
    autoCcLastExtendKey = '';
    autoCcLastExtendTargetMs = -1;
    if (autoCcModelUnsub) {
      autoCcModelUnsub();
      autoCcModelUnsub = null;
    }
    set((st) => ({
      progressMap: { ...st.progressMap, [book.bookId]: updatedProg },
      liveAiCues: [],
      aiRunning: false,
      autoCcPhase: 'idle',
      autoCcMessage: '',
      autoCcDownloadPct: 0
    }));
    const seqBeforeOpen = openSeq;
    await s.openBook(swapped, nextIdx, s.isPlaying, mappedStartMs);
    if (
      langSwitchSeq === mySeq &&
      openSeq === seqBeforeOpen + 1 &&
      get().currentBook?.bookId === book.bookId &&
      get().currentChapterIndex === nextIdx
    ) {
      get().showToast(`Audio switched to ${lang === 'hi' ? 'Hindi' : 'English'} · Ch ${chNum}`);
    }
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
              bookId: s.currentBook.bookId,
              chapterIndex: s.currentChapterIndex,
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
      if (nextStack[0]) db.history.put(nextStack[0]).then(() => pruneHistoryTable()).catch(() => {});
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
      // Cold-launched paused state: delegate to openBook so ABS token, speed, rules & openSeq apply cleanly
      const expectedKey = `${s.currentBook.bookId}:${s.currentChapterIndex}`;
      if (isAndroidNative() && (loadedTrackKey !== expectedKey || !s.currentBook.chapters.length)) {
        await s.openBook(s.currentBook, s.currentChapterIndex, false, clampedMs);
        return;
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
    if (nextStack[0]) db.history.put(nextStack[0]).then(() => pruneHistoryTable()).catch(() => {});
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
      await s.openBook(book, target.chapterIndex, true, target.positionMs);
    } else if (s.currentBook && target.chapterIndex !== s.currentChapterIndex) {
      await s.openBook(s.currentBook, target.chapterIndex, s.isPlaying, target.positionMs);
    } else {
      await engine.seekTo(target.positionMs);
    }
    s.showToast('Returned to previous position');
  },

  async undoAutoRewind() {
    const fb = get().lastAutoRewindFeedback;
    if (!fb) return;
    const cur = get();
    if (cur.currentBook?.bookId !== fb.bookId || cur.currentChapterIndex !== fb.chapterIndex) {
      set({ lastAutoRewindFeedback: null });
      return;
    }
    set({ lastAutoRewindFeedback: null });
    get().clearToast();
    await engine.seekTo(fb.previousPosMs);
  },

  async setSpeed(speed) {
    if (!Number.isFinite(speed)) return;
    const clamped = Math.min(3.0, Math.max(0.5, Number(speed.toFixed(2))));
    const before = get();
    const bookId = before.currentBook?.bookId;
    set({ playbackSpeed: clamped });
    await engine.setSpeed(clamped, semitonesToPitchRatio(before.effects.pitchSemitones));
    const s = get();
    if (bookId && s.currentBook?.bookId === bookId) {
      const prev = s.progressMap[bookId];
      const totalChapters = s.currentBook.chapters.length || s.currentBook.totalChapters || 1;
      const updated: BookProgress = prev
        ? { ...prev, playbackSpeed: clamped, updatedAt: new Date().toISOString() }
        : {
            bookId,
            sourceKind: s.currentBook.sourceKind,
            fileFingerprint: s.currentBook.fileFingerprint,
            chapterIndex: s.currentChapterIndex,
            positionMs: Math.round(s.positionMs),
            durationMs: Math.round(s.durationMs),
            totalChapters,
            manualStatus: null,
            status: deriveBookStatus({
              chapterIndex: s.currentChapterIndex,
              positionMs: s.positionMs,
              durationMs: s.durationMs,
              totalChapters
            }),
            playbackSpeed: clamped,
            updatedAt: new Date().toISOString()
          };
      db.progress.put(updated).catch(() => {});
      set((st) => ({ progressMap: { ...st.progressMap, [bookId]: updated } }));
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
        const reverted: AudioEffectsConfig = { ...get().effects, denoiseMode: 'off' };
        set({ effects: reverted });
        await setSetting('audioEffects', reverted);
        await engine.applyEffects(reverted).catch(() => {});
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
    const fields = Object.keys(partial);
    if (fields.length > 0) {
      const mergedFields = Array.from(new Set([...(userEditedMetaMap[bookId] || []), ...fields]));
      userEditedMetaMap = { ...userEditedMetaMap, [bookId]: mergedFields };
      setSetting('userEditedMetaMap', userEditedMetaMap).catch(() => {});
    }
    const isLocal = s.localBooks.some((b) => b.bookId === bookId);
    if (isLocal) {
      const nextLocal = s.localBooks.map((b) => (b.bookId === bookId ? { ...b, ...partial } : b));
      set({ localBooks: nextLocal });
      const found = nextLocal.find((b) => b.bookId === bookId);
      if (found) await db.localBooks.put({ ...dehydrateLocalBook(found), cachedAt: new Date().toISOString() });
    } else {
      const nextCat = s.catalog.map((b) => (b.bookId === bookId ? { ...b, ...partial } : b));
      set({ catalog: nextCat });
      const found = nextCat.find((b) => b.bookId === bookId);
      if (found) await db.catalog.put({ ...found, cachedAt: new Date().toISOString() });
    }
    if (s.currentBook?.bookId === bookId) {
      const ambient = partial.cover ? await extractCoverAmbient(partial.cover) : s.ambientGlow;
      set((st) =>
        st.currentBook?.bookId === bookId
          ? { currentBook: { ...st.currentBook, ...partial }, ambientGlow: ambient }
          : st
      );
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
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const finalLabel = label?.trim() || `${formatShortChapterLabel(ch?.name, s.currentChapterIndex)} mark`;
    // Prevent rapid double-tap duplicates
    const existingList = s.bookmarksMap[s.currentBook.bookId] || [];
    const rapidDup = existingList.find(
      (b) =>
        !b.deletedAt &&
        b.chapterIndex === s.currentChapterIndex &&
        b.label === finalLabel &&
        Math.abs(b.positionMs - targetMs) < 1000 &&
        nowMs - (Date.parse(b.createdAt) || 0) < 1500
    );
    if (rapidDup) return rapidDup;
    const bm = {
      id: `bm_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      bookId: s.currentBook.bookId,
      chapterIndex: s.currentChapterIndex,
      fileName: ch?.sourceUri || ch?.name,
      positionMs: targetMs,
      label: finalLabel,
      note: note.trim(),
      quoteText: quoteText?.trim() || undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null
    } as BookmarkItem & { updatedAt: string };
    await db.bookmarks.put(bm);
    set((st) => {
      const cur = st.bookmarksMap[bm.bookId] || [];
      if (cur.some((x) => x.id === bm.id)) return {};
      return { bookmarksMap: { ...st.bookmarksMap, [bm.bookId]: [...cur, bm] } };
    });
    pushAllBookAnnotations(bm.bookId).catch(() => {});
    s.showToast('Bookmark saved', {
      label: 'Edit',
      onClick: () => get().openBookmarkEditor(bm.id, bm.bookId)
    });
    return bm;
  },

  async updateBookmark(bookId, id, partial) {
    const nowIso = new Date().toISOString();
    const existing = await db.bookmarks.get(id);
    const localMatch = (get().bookmarksMap[bookId] || []).find((b) => b.id === id);
    const baseBm = existing ?? localMatch;
    const updated = baseBm
      ? ({ ...baseBm, ...partial, updatedAt: nowIso } as BookmarkItem & { updatedAt: string })
      : undefined;
    if (updated) await db.bookmarks.put(updated);
    set((st) => {
      const cur = st.bookmarksMap[bookId] || [];
      const next = cur.map((b) => (b.id === id ? { ...b, ...partial, updatedAt: nowIso } : b));
      return { bookmarksMap: { ...st.bookmarksMap, [bookId]: next } };
    });
    pushAllBookAnnotations(bookId).catch(() => {});
  },

  async deleteBookmark(bookId, id) {
    const allRows = await db.bookmarks.where('bookId').equals(bookId).toArray();
    const target = allRows.find((b) => b.id === id);
    const nowIso = new Date().toISOString();
    if (target) {
      const tombstone = { ...target, deletedAt: nowIso, updatedAt: nowIso } as BookmarkItem & { updatedAt: string };
      await db.bookmarks.put(tombstone);
      const nextWithTombstone = allRows.map((b) => (b.id === id ? tombstone : b));
      pushAnnotationsToCloud(bookId, nextWithTombstone, await db.characters.where('bookId').equals(bookId).toArray()).catch(() => {});
    }
    set((st) => ({
      bookmarksMap: {
        ...st.bookmarksMap,
        [bookId]: (st.bookmarksMap[bookId] || []).filter((b) => b.id !== id)
      }
    }));
  },

  async addCharacter(bookId, name, roleNote, firstHeardMs) {
    const trimmed = name.trim();
    if (!trimmed) return;
    const nowIso = new Date().toISOString();
    const stNow = get();
    const entry: CharacterEntry = {
      id: `ch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      bookId,
      name: trimmed,
      roleNote: roleNote.trim(),
      firstHeardChapterIndex: stNow.currentBook?.bookId === bookId ? stNow.currentChapterIndex : undefined,
      firstHeardMs: firstHeardMs ?? (stNow.currentBook?.bookId === bookId ? Math.round(stNow.positionMs) : undefined),
      updatedAt: nowIso
    };
    await db.characters.put(entry);
    set((st) => {
      const cur = st.charactersMap[bookId] || [];
      if (cur.some((x) => x.id === entry.id)) return {};
      return { charactersMap: { ...st.charactersMap, [bookId]: [...cur, entry] } };
    });
    pushAllBookAnnotations(bookId).catch(() => {});
  },

  async deleteCharacter(bookId, id) {
    const allChars = await db.characters.where('bookId').equals(bookId).toArray();
    const target = allChars.find((c) => c.id === id);
    const nowIso = new Date().toISOString();
    if (target) {
      const tombstone: CharacterEntry = { ...target, deletedAt: nowIso, updatedAt: nowIso };
      await db.characters.put(tombstone);
      const nextWithTombstone = allChars.map((c) => (c.id === id ? tombstone : c));
      pushAnnotationsToCloud(bookId, await db.bookmarks.where('bookId').equals(bookId).toArray(), nextWithTombstone).catch(() => {});
    }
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
    const nowIso = new Date().toISOString();
    let count = 0;
    const additions: CharacterEntry[] = [];
    for (const c of src) {
      if (existingNames.has(c.name.toLowerCase())) continue;
      existingNames.add(c.name.toLowerCase());
      const cloned: CharacterEntry = {
        ...c,
        id: `ch_imp_${Date.now()}_${count}_${Math.random().toString(36).slice(2, 5)}`,
        bookId: targetBookId,
        deletedAt: null,
        updatedAt: nowIso
      };
      additions.push(cloned);
      count += 1;
    }
    if (count > 0) {
      await db.characters.bulkPut(additions);
      set((s) => {
        const cur = s.charactersMap[targetBookId] || [];
        const existingIds = new Set(cur.map((x) => x.id));
        const uniqueAdds = additions.filter((a) => !existingIds.has(a.id));
        return {
          charactersMap: {
            ...s.charactersMap,
            [targetBookId]: [...cur, ...uniqueAdds]
          }
        };
      });
      pushAllBookAnnotations(targetBookId).catch(() => {});
      get().showToast(`Imported ${count} characters`);
    } else {
      get().showToast('No new characters to import');
    }
    return count;
  },

  async importSrtText(bookId, chapterIndex, rawSrt, lang = 'auto', silent = false, source = 'imported') {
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
      source,
      cues,
      updatedAt: new Date().toISOString()
    };
    await db.subtitles.put(record);
    set((s) => ({
      subtitleMap: { ...s.subtitleMap, [key]: record },
      ...(silent ? {} : { subtitleOverlayOpen: true })
    }));
    if (!silent && isAndroidNative()) {
      vibeAiAdapter.indexBookCues(bookId, chapterIndex, cues).catch(() => {});
    }
    if (!silent) get().showToast(`Loaded ${cues.length} subtitle cues`);
    return cues.length;
  },

  getActiveCues(bookId, chapterIndex) {
    return get().subtitleMap[`${bookId}:${chapterIndex}`]?.cues ?? [];
  },

  setLiveAiState(partial) {
    set(partial);
  },

  prepareAiSubtitleRun(bookId, chapterIndex, lang, replaceExisting) {
    const key = `${bookId}:${chapterIndex}`;
    aiSuppressedKeys.delete(key);
    aiActiveRunLang.set(key, lang);
    aiCuesBuffer.delete(key);
    aiLastFlushMs.delete(key);
    if (replaceExisting) {
      aiReplaceModeKeys.add(key);
      set((s) => {
        const next = { ...s.subtitleMap };
        delete next[key];
        return { subtitleMap: next, liveAiCues: [] };
      });
    } else {
      aiReplaceModeKeys.delete(key);
    }
  },

  async setBookAsrPref(bookId, partial) {
    const prev = get().asrPrefsMap[bookId] ?? {};
    const next: Record<string, AsrBookPref> = {
      ...get().asrPrefsMap,
      [bookId]: { ...prev, ...partial }
    };
    set({ asrPrefsMap: next });
    await setSetting('asrPrefsMap', next).catch(() => {});
  },

  async clearChapterSubtitles(bookId, chapterIndex) {
    const key = `${bookId}:${chapterIndex}`;
    aiSuppressedKeys.add(key);
    if (get().aiRunning) {
      await vibeAiAdapter.stopLookaheadSubtitles().catch(() => {});
    }
    aiCuesBuffer.delete(key);
    aiLastFlushMs.delete(key);
    aiActiveRunLang.delete(key);
    aiReplaceModeKeys.delete(key);
    if (autoCcTargetKey === key) {
      autoCcSeq += 1;
      autoCcTargetKey = '';
      autoCcWaitingDownloadKey = '';
    }
    await db.subtitles.delete(key).catch(() => {});
    await vibeAiAdapter.clearCachedSrt(bookId, chapterIndex).catch(() => false);
    set((s) => {
      const next = { ...s.subtitleMap };
      delete next[key];
      const curLang = s.currentBook ? resolveActiveAudioLang(s.currentBook, s.progressMap[s.currentBook.bookId]?.activeAudioLang) : 'hi';
      const curSubId = s.currentBook ? resolveSubtitleBookId(s.currentBook, curLang) : '';
      const isActiveSub =
        Boolean(s.currentBook) &&
        s.currentChapterIndex === chapterIndex &&
        (bookId === curSubId || (!isBilingualAudioBook(s.currentBook!) && bookId === s.currentBook!.bookId));
      if (!isActiveSub) {
        return { subtitleMap: next };
      }
      return {
        subtitleMap: next,
        liveAiCues: [],
        aiRunning: false,
        aiStatusText: 'Cleared saved captions.',
        autoCcPhase: 'idle',
        autoCcMessage: '',
        autoCcDownloadPct: 0
      };
    });
    get().showToast('Cleared captions for this chapter');
  },

  async ensureLiveCaptionsForCurrentChapter() {
    const s = get();
    const book = s.currentBook;
    if (!book) return;
    const chIdx = s.currentChapterIndex;
    const activeLang = resolveActiveAudioLang(book, s.progressMap[book.bookId]?.activeAudioLang);
    const subBookId = resolveSubtitleBookId(book, activeLang);
    const bookPref = s.asrPrefsMap[subBookId] ?? (isBilingualAudioBook(book) ? undefined : s.asrPrefsMap[book.bookId]);
    const key = `${subBookId}:${chIdx}`;
    const existing = s.subtitleMap[key]?.cues ?? [];
    const effectiveLang = resolveEffectiveSubtitleLang(book, activeLang, bookPref, chIdx);
    const isHindi = effectiveLang === 'hi';
    // Detect corrupted legacy AI cues (Urdu/Arabic/Tamil hallucination) on Hindi books & self-heal
    const hasScriptGarbage =
      isHindi &&
      existing.length > 0 &&
      s.subtitleMap[key]?.source === 'ai' &&
      existing.filter((c) => /[\u0600-\u06FF\u0B80-\u0BFF]/.test(c.text)).length / existing.length >= 0.3;

    // Rolling auto-extension: if cues already exist & clean, check if playback is near/past the end
    const posMs = s.positionMs;
    const durMs = s.durationMs;
    const lastCueEnd = existing.length > 0 ? existing[existing.length - 1].endMs : 0;
    const firstCueStart = existing.length > 0 ? existing[0].startMs : 0;
    const needsRollingExtend =
      existing.length > 0 &&
      !hasScriptGarbage &&
      (durMs <= 0 || lastCueEnd < durMs - 3_000) &&
      (posMs >= lastCueEnd - 35_000 || posMs + 5_000 < firstCueStart);
    if (existing.length > 0 && !hasScriptGarbage && !needsRollingExtend) {
      set({ autoCcPhase: 'idle', autoCcMessage: '', autoCcDownloadPct: 0 });
      return;
    }
    if (hasScriptGarbage) {
      await get().clearChapterSubtitles(subBookId, chIdx);
    }

    const mySeq = ++autoCcSeq;
    autoCcTargetKey = key;
    const stillActive = () =>
      autoCcSeq === mySeq &&
      get().subtitleOverlayOpen &&
      get().currentBook?.bookId === book.bookId &&
      get().currentChapterIndex === chIdx;

    if (!vibeAiAdapter.supported) {
      set({ autoCcPhase: 'idle', autoCcMessage: '', autoCcDownloadPct: 0 });
      return;
    }

    set({ autoCcPhase: 'checking', autoCcMessage: 'Checking cached captions…', autoCcDownloadPct: 0 });

    // 1. Check native cached .srt first (instant, zero download!) when we don't already have cues needing extension
    if (!needsRollingExtend) {
      try {
        const cached = await vibeAiAdapter.getCachedSrt(subBookId, chIdx);
        if (!stillActive()) return;
        if (cached.found && cached.srt) {
          const count = await get().importSrtText(subBookId, chIdx, cached.srt, effectiveLang, true, 'ai');
          if (count > 0) {
            set({ autoCcPhase: 'idle', autoCcMessage: '', autoCcDownloadPct: 0 });
            return;
          }
        }
      } catch {
        // Fall through to model/audio pipeline
      }
      if (!stillActive()) return;
    }

    // 2. Pick strictly language-compatible offline ASR model pack (ZERO cross-language fallback!)
    const compatibleOrder = getCompatibleAsrModels(effectiveLang);
    const recommendedId = resolvePreferredAsrModel(effectiveLang, bookPref?.modelId);

    const packs = await vibeAiAdapter.listModelPacks().catch(() => null);
    if (!stillActive()) return;
    // Silently ensure tiny 0.6 MB Silero VAD is installed for crisp speech boundaries
    if (packs && packs.states['silero-vad']?.status !== 'ready') {
      void vibeAiAdapter.downloadModelPack('silero-vad').catch(() => {});
    }
    const preferredReady =
      packs?.states[recommendedId]?.status === 'ready' ? recommendedId : null;
    const readyPackId =
      preferredReady ?? compatibleOrder.find((id) => packs?.states[id]?.status === 'ready') ?? null;

    // 3. Ensure local or offline chapter audio exists for THIS language (never reuse the other language's MP3!)
    const ch = book.chapters[chIdx];
    const offKey = `${subBookId}:${chIdx}`;
    const off = get().offlineMap[offKey];
    const localUri =
      (off?.status === 'downloaded' && off.localUri ? off.localUri : null) ||
      (ch?.sourceUri && (ch.sourceUri.startsWith('content://') || ch.sourceUri.startsWith('file://')) ? ch.sourceUri : null) ||
      (ch?.url && (ch.url.startsWith('content://') || ch.url.startsWith('file://')) ? ch.url : null);

    if (!readyPackId) {
      if (autoCcWaitingModelPackId === recommendedId) return;
      // Zero-tap auto-download of the single best fast+accurate model for detected language (with Cancel intact)
      set({
        autoCcPhase: 'downloading_model',
        autoCcRecommendedPackId: recommendedId,
        autoCcMessage: isHindi
          ? 'Auto-downloading Hindi pack (188 MB)… 0%'
          : 'Auto-downloading English pack (153 MB)… 0%',
        autoCcDownloadPct: 0
      });
      void get().quickDownloadModelPack(recommendedId);
      return;
    }

    if (!localUri) {
      if (off?.status === 'downloading' || off?.status === 'queued') {
        autoCcWaitingDownloadKey = offKey;
        set({
          autoCcPhase: 'downloading_audio',
          autoCcDownloadPct: off.progressPercent ?? 0,
          autoCcMessage: `${off.progressPercent ?? 0}% · Caching offline`
        });
        return;
      }
      autoCcWaitingDownloadKey = offKey;
      set({
        autoCcPhase: 'downloading_audio',
        autoCcDownloadPct: 0,
        autoCcMessage: '0% · Caching offline'
      });
      await get().downloadChapter(book, chIdx, { silent: true, audioLang: activeLang });
      return;
    }

    // 4. Both model pack and local audio are ready -> launch live lookahead ASR immediately!
    const chStartOffsetMs = off?.status === 'downloaded' ? 0 : (ch?.startMs ?? 0);
    const resolvedLang: AsrLangPref =
      readyPackId === 'indic-conformer-hi'
        ? 'hi'
        : bookPref?.lang === 'hi' || bookPref?.lang === 'en'
          ? bookPref.lang
          : isHindi
            ? 'hi'
            : 'auto';
    const extendStartMs =
      needsRollingExtend && posMs >= lastCueEnd - 35_000 && posMs <= lastCueEnd + 5_000
        ? Math.max(0, lastCueEnd - 2_000)
        : Math.max(0, get().positionMs);
    if (
      needsRollingExtend &&
      autoCcLastExtendKey === key &&
      Date.now() - autoCcLastExtendAtMs < 12_000 &&
      Math.abs(extendStartMs - autoCcLastExtendTargetMs) < 10_000
    ) {
      return;
    }
    autoCcLastExtendKey = key;
    autoCcLastExtendAtMs = Date.now();
    autoCcLastExtendTargetMs = extendStartMs;
    const totalChDurMs = get().durationMs || ch?.durationMs || 0;
    const remainSec = totalChDurMs > 0 ? Math.ceil((totalChDurMs - extendStartMs) / 1000) + 15 : 1800;
    const wholeChapterSec = Math.max(120, Math.min(3600, remainSec));
    get().prepareAiSubtitleRun(subBookId, chIdx, resolvedLang, false);
    set({
      autoCcPhase: 'generating',
      autoCcMessage: 'Preparing captions…',
      autoCcDownloadPct: 0,
      aiRunning: true,
      aiStatusText: 'Preparing captions…'
    });
    const res = await vibeAiAdapter.startLookaheadSubtitles({
      bookId: subBookId,
      chapterIndex: chIdx,
      fileUri: localUri,
      lang: resolvedLang,
      modelId: readyPackId as AsrModelId,
      startMs: extendStartMs,
      chapterOffsetMs: chStartOffsetMs,
      lookaheadSec: wholeChapterSec,
      keepRecognizerLoaded: true
    });
    if (!stillActive()) return;
    if (!res.ok) {
      aiActiveRunLang.delete(key);
      aiReplaceModeKeys.delete(key);
      set({
        aiRunning: false,
        autoCcPhase: 'error',
        autoCcMessage: res.reason || 'Unable to start live captions'
      });
    }
  },

  async cancelAutoCc() {
    autoCcSeq += 1;
    const dlKey = autoCcWaitingDownloadKey;
    autoCcWaitingDownloadKey = '';
    autoCcWaitingModelPackId = '';
    autoCcTargetKey = '';
    if (autoCcModelUnsub) {
      autoCcModelUnsub();
      autoCcModelUnsub = null;
    }
    if (get().aiRunning) {
      await vibeAiAdapter.stopLookaheadSubtitles().catch(() => {});
    }
    if (dlKey) {
      // Bilingual keys contain two colons (e.g. "book-id:hi:0") -> split on the LAST colon!
      const sep = dlKey.lastIndexOf(':');
      const bId = sep > 0 ? dlKey.slice(0, sep) : '';
      const cStr = sep > 0 ? dlKey.slice(sep + 1) : '';
      if (bId && cStr !== '' && Number.isFinite(Number(cStr))) {
        await get().cancelOfflineChapter(bId, Number(cStr)).catch(() => {});
      }
    }
    set({
      aiRunning: false,
      autoCcPhase: 'idle',
      autoCcMessage: '',
      autoCcDownloadPct: 0
    });
  },

  async quickDownloadModelPack(packId) {
    if (!vibeAiAdapter.supported) return;
    autoCcWaitingModelPackId = packId;
    if (autoCcModelUnsub) autoCcModelUnsub();
    autoCcModelUnsub = vibeAiAdapter.onDownloadProgress((ev) => {
      if (ev.id !== autoCcWaitingModelPackId) return;
      if (ev.status === 'downloading') {
        set({
          autoCcPhase: 'downloading_model',
          autoCcDownloadPct: ev.percent ?? 0,
          autoCcMessage: `Downloading speech pack… ${ev.percent ?? 0}%`
        });
      } else if (ev.status === 'ready') {
        autoCcWaitingModelPackId = '';
        if (autoCcModelUnsub) {
          autoCcModelUnsub();
          autoCcModelUnsub = null;
        }
        set({ autoCcDownloadPct: 100 });
        if (get().subtitleOverlayOpen) {
          void get().ensureLiveCaptionsForCurrentChapter();
        }
      } else if (ev.status === 'error') {
        autoCcWaitingModelPackId = '';
        if (autoCcModelUnsub) {
          autoCcModelUnsub();
          autoCcModelUnsub = null;
        }
        set({
          autoCcPhase: 'error',
          autoCcMessage: ev.error || 'Model pack download failed'
        });
      }
    });
    set({
      autoCcPhase: 'downloading_model',
      autoCcDownloadPct: 0,
      autoCcMessage: 'Connecting to speech pack…'
    });
    const res = await vibeAiAdapter.downloadModelPack(packId);
    if (!res.ok) {
      autoCcWaitingModelPackId = '';
      if (autoCcModelUnsub) {
        autoCcModelUnsub();
        autoCcModelUnsub = null;
      }
      set({
        autoCcPhase: 'error',
        autoCcMessage: res.reason || 'Could not download speech pack'
      });
    }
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
    const book = [...get().localBooks, ...get().catalog].find((b) => b.bookId === bookId);
    const nowIso = new Date().toISOString();
    if (kind === 'bookmarks') {
      const parseFn = parseSabpBookmarksXml as (
        xml: string,
        bookId: string,
        chapters?: AudiobookItem['chapters']
      ) => BookmarkItem[];
      const parsed = parseFn(xml, bookId, book?.chapters).map((bm) => {
        let chIdx = bm.chapterIndex;
        if (chIdx === 0 && bm.fileName && book?.chapters.length) {
          const needle = bm.fileName.toLowerCase();
          const idx = book.chapters.findIndex(
            (c) =>
              (c.name && c.name.toLowerCase() === needle) ||
              (c.sourceUri && decodeURIComponent(c.sourceUri).toLowerCase().endsWith(needle))
          );
          if (idx >= 0) chIdx = idx;
        }
        return { ...bm, chapterIndex: chIdx, updatedAt: nowIso };
      });
      if (!parsed.length) return 0;
      await db.bookmarks.bulkPut(parsed);
      set((s) => {
        const byId = new Map((s.bookmarksMap[bookId] || []).map((b) => [b.id, b]));
        for (const p of parsed) byId.set(p.id, p);
        return {
          bookmarksMap: {
            ...s.bookmarksMap,
            [bookId]: Array.from(byId.values())
          }
        };
      });
      pushAllBookAnnotations(bookId).catch(() => {});
      return parsed.length;
    }
    const parsed = parseSabpCharactersXml(xml, bookId).map((c) => ({ ...c, updatedAt: nowIso }));
    if (!parsed.length) return 0;
    await db.characters.bulkPut(parsed);
    set((s) => {
      const byId = new Map((s.charactersMap[bookId] || []).map((c) => [c.id, c]));
      for (const p of parsed) byId.set(p.id, p);
      return {
        charactersMap: {
          ...s.charactersMap,
          [bookId]: Array.from(byId.values())
        }
      };
    });
    pushAllBookAnnotations(bookId).catch(() => {});
    return parsed.length;
  },

  async deleteFinishedFiles(bookId, uris, includeBookmarked) {
    if (!isAndroidNative() || !localLib.deleteFinishedFiles) {
      get().showToast('File deletion runs on Android SAF folders');
      return 0;
    }
    const book = [...get().localBooks, ...get().catalog].find((b) => b.bookId === bookId);
    // CRITICAL single-file audiobook guard: never delete a URI still used by any remaining/active chapter!
    const curIdx = get().currentBook?.bookId === bookId ? get().currentChapterIndex : (get().progressMap[bookId]?.chapterIndex ?? 0);
    const activeAndRemainingUris = new Set(
      (book?.chapters || [])
        .filter((_, idx) => idx >= curIdx)
        .map((c) => c.url)
        .filter(Boolean)
    );
    const uniqueUris = Array.from(new Set(uris.filter((u) => !activeAndRemainingUris.has(u))));
    if (uniqueUris.length === 0) {
      get().showToast('Skipped: file is still used by active/remaining chapters');
      return 0;
    }
    const getDecodedBasename = (rawUri: string): string => {
      try {
        const decoded = decodeURIComponent(rawUri);
        const tail = decoded.split(/[/:]/).pop() || decoded;
        return tail.toLowerCase();
      } catch {
        return (rawUri.split(/[/:]/).pop() || rawUri).toLowerCase();
      }
    };
    const activeBookmarks = (get().bookmarksMap[bookId] || []).filter((b) => !b.deletedAt);
    const bookmarkedChapterIndices = new Set(activeBookmarks.map((b) => b.chapterIndex));
    const bookmarkedSet = new Set<string>();
    for (const b of activeBookmarks) {
      const ch = book?.chapters[b.chapterIndex];
      for (const raw of [b.fileName, ch?.sourceUri, ch?.url]) {
        if (!raw) continue;
        const base = getDecodedBasename(raw);
        bookmarkedSet.add(base);
        bookmarkedSet.add(base.replace(/\.[a-z0-9]+$/i, ''));
      }
    }
    const safeUris = includeBookmarked
      ? uniqueUris
      : uniqueUris.filter((u) => {
          const base = getDecodedBasename(u);
          const baseNoExt = base.replace(/\.[a-z0-9]+$/i, '');
          if (bookmarkedSet.has(base) || bookmarkedSet.has(baseNoExt)) return false;
          const matchingChapter = book?.chapters.find((c) => c.url === u || c.sourceUri === u);
          if (matchingChapter && bookmarkedChapterIndices.has(matchingChapter.index)) return false;
          return true;
        });
    if (safeUris.length === 0) {
      get().showToast('All candidate files have bookmarks (protected)');
      return 0;
    }
    const delResult = await localLib.deleteFinishedFiles(safeUris, includeBookmarked);
    const count = delResult.deletedCount;
    const confirmedUris = delResult.deletedUris;
    if (count > 0 && book) {
      const deletedSet = new Set(confirmedUris);
      const remaining = book.chapters
        .filter((c) => !deletedSet.has(c.url) && !(c.sourceUri && deletedSet.has(c.sourceUri)))
        .map((c, idx) => ({ ...c, index: idx }));
      if (remaining.length > 0 && remaining.length < book.chapters.length) {
        const updatedBook: AudiobookItem = { ...book, chapters: remaining, totalChapters: remaining.length };
        set((st) => {
          const isActiveBook = st.currentBook?.bookId === bookId;
          const activeUrl = isActiveBook ? book.chapters[st.currentChapterIndex]?.url : undefined;
          const removedBefore = isActiveBook
            ? book.chapters.slice(0, st.currentChapterIndex).filter((c) => deletedSet.has(c.url)).length
            : 0;
          const nextIdx = isActiveBook
            ? Math.max(0, Math.min(remaining.length - 1, st.currentChapterIndex - removedBefore))
            : st.currentChapterIndex;
          if (isActiveBook) {
            if (activeUrl && !deletedSet.has(activeUrl) && loadedTrackKey === `${bookId}:${st.currentChapterIndex}`) {
              loadedTrackKey = `${bookId}:${nextIdx}`;
            } else if (activeUrl && deletedSet.has(activeUrl)) {
              loadedTrackKey = '';
            }
          }
          return {
            localBooks: st.localBooks.map((b) => (b.bookId === bookId ? updatedBook : b)),
            currentBook: isActiveBook ? updatedBook : st.currentBook,
            currentChapterIndex: nextIdx
          };
        });
      }
      get().rescanSafFolders().catch(() => {});
    }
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
      if (!s.sleep.active || !s.sleep.endsAtMs) {
        if (sleepInterval !== null) {
          window.clearInterval(sleepInterval);
          sleepInterval = null;
        }
        return;
      }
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
    if (s.sleep.active && s.sleep.mode === 'end_of_chapter') {
      return;
    }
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
    const result = await parseLocalFilesToBook(files, folderLabel);
    if (!result) {
      get().showToast('No supported audio files found (.m4b, .m4a, .mp3, .ogg, .flac)');
      return;
    }
    const { book: liveBook, blobs, blobSlotByChapterUrl } = result;
    // Clean old persisted blobs & revoke stale object URLs when re-importing same bookId
    const oldRows = await db.localBlobs.where('bookId').equals(liveBook.bookId).toArray().catch(() => []);
    if (oldRows.length > 0) {
      await db.localBlobs.where('bookId').equals(liveBook.bookId).delete();
      const curBook = get().currentBook;
      for (const r of oldRows) {
        const oldUrl = activeBlobUrls.get(r.key);
        const isCurrentlyPlaying = Boolean(
          oldUrl && curBook && (curBook.cover === oldUrl || curBook.chapters.some((c) => c.url === oldUrl))
        );
        if (oldUrl && !blobSlotByChapterUrl[oldUrl] && !isCurrentlyPlaying) {
          activeBlobUrls.delete(r.key);
          blobUrlToMarker.delete(oldUrl);
          try { URL.revokeObjectURL(oldUrl); } catch { /* ignore */ }
        }
      }
    }
    const blobRows = Object.entries(blobs).map(([slot, blob]) => ({
      key: `${liveBook.bookId}:${slot}`,
      bookId: liveBook.bookId,
      blob,
      mimeType: blob.type || undefined
    }));
    if (blobRows.length > 0) {
      await db.localBlobs.bulkPut(blobRows);
    }
    // Map explicit live blob: URLs -> stable `idb-blob://` markers (zero size/mime collision!)
    const urlToMarker = new Map<string, string>();
    for (const [url, slot] of Object.entries(blobSlotByChapterUrl)) {
      const key = `${liveBook.bookId}:${slot}`;
      registerLiveBlobUrl(key, url);
      urlToMarker.set(url, `idb-blob://${key}`);
    }
    const persistedBook: AudiobookItem = {
      ...liveBook,
      cover: urlToMarker.get(liveBook.cover) ?? liveBook.cover,
      chapters: liveBook.chapters.map((c) => ({ ...c, url: urlToMarker.get(c.url) ?? c.url }))
    };
    await db.localBooks.put({ ...persistedBook, cachedAt: new Date().toISOString() });
    set((s) => ({
      localBooks: [liveBook, ...s.localBooks.filter((b) => b.bookId !== liveBook.bookId)]
    }));
    get().showToast(`Imported "${liveBook.title}" (${liveBook.chapters.length} ch)`);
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
      // Full 10-table rename-proof SHA-256 fingerprint migration inside one Dexie rw transaction!
      const prevProg = get().progressMap;
      const byFp = new Map<string, BookProgress>();
      for (const p of Object.values(prevProg)) {
        if (p.fileFingerprint) byFp.set(p.fileFingerprint, p);
      }
      let migratedCount = 0;
      for (const nb of books) {
        if (!nb.fileFingerprint || prevProg[nb.bookId]) continue;
        const match = byFp.get(nb.fileFingerprint);
        if (match && match.bookId !== nb.bookId) {
          await migrateBookFingerprint(match.bookId, nb.bookId);
          byFp.delete(nb.fileFingerprint);
          migratedCount += 1;
        }
      }
      const record: SafFolderRecord = { ...folder, bookCount: books.length };
      await db.safFolders.put(record);
      const nowIso = new Date().toISOString();
      await db.localBooks.bulkPut(books.map((b) => ({ ...b, cachedAt: nowIso })));
      if (migratedCount > 0) {
        await get().reloadFromDb({ preservePlayback: true });
      }
      set((s) => ({
        safFolders: [record, ...s.safFolders.filter((f) => f.uri !== record.uri)],
        localBooks: [
          ...books,
          ...s.localBooks.filter((existing) => !books.some((nb) => nb.bookId === existing.bookId))
        ]
      }));
      pushAutoLibrarySnapshot(get());
      get().showToast(
        migratedCount > 0
          ? `Added ${books.length} books (${migratedCount} restored across rename)`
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
    const prevProg = get().progressMap;
    const byFp = new Map<string, BookProgress>();
    for (const p of Object.values(prevProg)) {
      if (p.fileFingerprint) byFp.set(p.fileFingerprint, p);
    }
    const deletedIds: string[] = [];
    let scannedCount = 0;
    let migrated = 0;
    let anyFolderSucceeded = false;

    for (const f of folders) {
      try {
        const scanned = await localLib.scanFolder(f.uri);
        anyFolderSucceeded = true;
        scannedCount += scanned.length;
        for (const nb of scanned) {
          if (!nb.fileFingerprint || prevProg[nb.bookId]) continue;
          const match = byFp.get(nb.fileFingerprint);
          if (match && match.bookId !== nb.bookId) {
            await migrateBookFingerprint(match.bookId, nb.bookId);
            byFp.delete(nb.fileFingerprint);
            migrated += 1;
          }
        }
        // Match exact folder URI or strict child prefix (prevents `/Books` colliding with `/Books2`)
        const prevInFolder = Array.from(updatedMap.values()).filter(
          (b) => b.localFolderUri === f.uri || Boolean(b.localFolderUri && b.localFolderUri.startsWith(`${f.uri}/`))
        );
        // Protect mounted entries against transient SAF glitches returning empty list
        if (scanned.length === 0 && prevInFolder.length > 0) continue;
        const scannedIds = new Set(scanned.map((b) => b.bookId));
        for (const [id, b] of Array.from(updatedMap.entries())) {
          const belongs = b.localFolderUri === f.uri || Boolean(b.localFolderUri && b.localFolderUri.startsWith(`${f.uri}/`));
          if (belongs) {
            updatedMap.delete(id);
            if (!scannedIds.has(id)) deletedIds.push(id);
          }
        }
        scanned.forEach((b) => updatedMap.set(b.bookId, b));
        await db.safFolders.put({ ...f, bookCount: scanned.length });
      } catch {
        // Keep previously indexed entries if folder temporarily unmounted
      }
    }
    if (anyFolderSucceeded) {
      if (deletedIds.length > 0) await db.localBooks.bulkDelete(deletedIds);
      const merged = Array.from(updatedMap.values());
      const nowIso = new Date().toISOString();
      await db.localBooks.bulkPut(merged.map((b) => ({ ...dehydrateLocalBook(b), cachedAt: nowIso })));
      if (migrated > 0) await get().reloadFromDb({ preservePlayback: true });
      set((st) => {
        const freshMap = new Map(st.localBooks.filter((b) => !deletedIds.includes(b.bookId)).map((b) => [b.bookId, b]));
        for (const b of merged) freshMap.set(b.bookId, b);
        return { localBooks: Array.from(freshMap.values()) };
      });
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

  async downloadChapter(book, chapterIndex, opts) {
    let resolvedBook = book;
    if ((!resolvedBook.chapters || resolvedBook.chapters.length === 0) && resolvedBook.sourceKind === 'cloud') {
      if (resolvedBook.dataPath) {
        try {
          const res = await fetch(resolvedBook.dataPath);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const detail = (await res.json()) as RawCatalogEntry;
          const cleanChapters = normalizeChapterList(detail.chapters);
          const cleanChaptersEn = normalizeChapterList(detail.chapters_en);
          resolvedBook = {
            ...resolvedBook,
            chapters: cleanChapters.length ? cleanChapters : cleanChaptersEn,
            chaptersHi: cleanChapters.length ? cleanChapters : undefined,
            chaptersEn: cleanChaptersEn.length ? cleanChaptersEn : undefined,
            totalChapters: cleanChapters.length || cleanChaptersEn.length
          };
          await db.catalog.put({ ...resolvedBook, cachedAt: new Date().toISOString() });
          set((s) => ({
            catalog: s.catalog.map((b) => (b.bookId === resolvedBook.bookId ? resolvedBook : b))
          }));
        } catch {
          get().showToast('Could not load chapter list for download');
          return;
        }
      }
    }
    const ch = resolvedBook.chapters[chapterIndex];
    if (!ch) {
      get().showToast('No playable chapter found to download');
      return;
    }
    const targetLang = opts?.audioLang ?? resolveActiveAudioLang(resolvedBook, get().progressMap[resolvedBook.bookId]?.activeAudioLang);
    const offBookId = resolveSubtitleBookId(resolvedBook, targetLang);
    const queued: OfflineChapterState = {
      bookId: offBookId,
      chapterIndex,
      status: 'queued',
      progressPercent: 0
    };
    await db.offlineChapters.put(queued);
    set((s) => ({
      offlineMap: { ...s.offlineMap, [`${offBookId}:${chapterIndex}`]: queued }
    }));

    if (isAndroidNative()) {
      let downloadUrl = ch.url;
      if (resolvedBook.bookId.startsWith('abs_')) {
        const [servers, tokens] = await Promise.all([
          db.servers.toArray().catch(() => [] as RemoteServerConfig[]),
          getSetting<Record<string, string>>('serverTokens', {})
        ]);
        const srv = servers.find((sr) => resolvedBook.bookId.startsWith(`abs_${sr.id}_`));
        if (srv && tokens[srv.id]) {
          downloadUrl = attachAbsToken(downloadUrl, srv.baseUrl, tokens[srv.id], Boolean(srv.allowLanHttp));
        }
      }
      const inferExt = (): string => {
        const mime = (ch.mimeType || '').toLowerCase();
        if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('m4b')) return '.m4a';
        if (mime.includes('opus')) return '.opus';
        if (mime.includes('ogg')) return '.ogg';
        if (mime.includes('flac')) return '.flac';
        if (mime.includes('wav')) return '.wav';
        try {
          const p = new URL(ch.url).pathname;
          const m = /\.([a-z0-9]{2,5})$/i.exec(p);
          if (m && ['mp3', 'm4a', 'm4b', 'opus', 'ogg', 'flac', 'wav', 'aac', 'mka'].includes(m[1].toLowerCase())) {
            return `.${m[1].toLowerCase()}`;
          }
        } catch { /* ignore */ }
        return '.mp3';
      };
      const fileName = `${offBookId}_${chapterIndex}${inferExt()}`.replace(/[^a-zA-Z0-9._-]/g, '_');
      await VibeDownloader.enqueueChapter({ bookId: offBookId, chapterIndex, url: downloadUrl, fileName });
      if (!opts?.silent) {
        get().showToast(`Downloading "${ch.name}"`);
      }
    } else {
      get().showToast('Background offline download runs natively in the Android APK');
    }
  },

  async cancelOfflineChapter(bookId, chapterIndex) {
    if (isAndroidNative()) {
      await VibeDownloader.cancelChapterDownload({ bookId, chapterIndex }).catch(() => {});
    }
    const key = `${bookId}:${chapterIndex}`;
    await db.offlineChapters.delete([bookId, chapterIndex]).catch(() => {});
    set((s) => {
      const nextMap = { ...s.offlineMap };
      delete nextMap[key];
      return { offlineMap: nextMap };
    });
  },

  async deleteOfflineBook(bookId) {
    const ids = [bookId, `${bookId}:hi`, `${bookId}:en`];
    if (isAndroidNative()) {
      for (const id of ids) {
        await VibeDownloader.deleteBookFiles({ bookId: id }).catch(() => {});
      }
    }
    for (const id of ids) {
      await db.offlineChapters.where('bookId').equals(id).delete().catch(() => {});
    }
    const nextMap = { ...get().offlineMap };
    for (const k of Object.keys(nextMap)) {
      if (ids.some((id) => k.startsWith(`${id}:`))) delete nextMap[k];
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
          applyEvictedOfflineItems(res.evictedItems, get(), set);
          get().showToast(`Freed ${Math.round(res.freedBytes / (1024 * 1024))} MB to match ${partial.cacheCapGb}G cap`);
        }
      }
    }
  },

  async syncWithCloud(force = false) {
    if (syncInFlight) return syncInFlight;
    const run = async () => {
      const cfg = await getSyncConfig();
      if (!cfg.passkey) {
        set({ syncStatus: 'local' });
        return;
      }
      const now = Date.now();
      if (!force && syncAuthBlocked && now - lastSyncAttemptMs < 60_000) return;
      lastSyncAttemptMs = now;
      try {
        const qRes = await flushSyncQueue();
        if (qRes.authFailed) {
          syncAuthBlocked = true;
          set({ syncStatus: 'error' });
          return;
        }
        if (!qRes.transientError) {
          syncAuthBlocked = false;
        }
        const cloud = await pullProgressFromCloud();
        if (cloud.length > 0) {
          const mergedWrites: BookProgress[] = [];
          set((st) => {
            const nextMap = { ...st.progressMap };
            let changed = false;
            for (const remote of cloud) {
              const cur = nextMap[remote.bookId];
              if (!cur || compareProgressFreshness(remote, cur) > 0) {
                const merged = cur ? mergeProgress(cur, remote) : remote;
                nextMap[remote.bookId] = merged;
                mergedWrites.push(merged);
                changed = true;
              }
            }
            return changed ? { progressMap: nextMap } : {};
          });
          if (mergedWrites.length > 0) await db.progress.bulkPut(mergedWrites);
        }

        // Sync listening sessions both directions using functional merge against live state
        const localSessionsSnap = get().sessions;
        const pushSessionsOk = localSessionsSnap.length > 0 ? await pushSessionsToCloud(localSessionsSnap) : true;
        const remoteSessions = await pullSessionsFromCloud();
        if (remoteSessions.length > 0) {
          const sessWrites: ListeningSession[] = [];
          set((st) => {
            const sessMap = new Map(st.sessions.map((s) => [s.id, s]));
            let changed = false;
            for (const rs of remoteSessions) {
              const cur = sessMap.get(rs.id);
              if (!cur) {
                sessMap.set(rs.id, rs);
                sessWrites.push(rs);
                changed = true;
              } else {
                const listenedMs = Math.max(cur.listenedMs || 0, rs.listenedMs || 0);
                const savedBySpeedMs = Math.max(cur.savedBySpeedMs || 0, rs.savedBySpeedMs || 0);
                const savedBySilenceMs = Math.max(cur.savedBySilenceMs || 0, rs.savedBySilenceMs || 0);
                if (
                  listenedMs > (cur.listenedMs || 0) ||
                  savedBySpeedMs > (cur.savedBySpeedMs || 0) ||
                  savedBySilenceMs > (cur.savedBySilenceMs || 0)
                ) {
                  const merged: ListeningSession = {
                    ...cur,
                    ...((Date.parse(rs.updatedAt || '') || 0) > (Date.parse(cur.updatedAt || '') || 0) ? rs : {}),
                    listenedMs,
                    savedBySpeedMs,
                    savedBySilenceMs
                  };
                  sessMap.set(rs.id, merged);
                  sessWrites.push(merged);
                  changed = true;
                }
              }
            }
            return changed ? { sessions: Array.from(sessMap.values()) } : {};
          });
          if (sessWrites.length > 0) await db.sessions.bulkPut(sessWrites);
        }

        // Pull annotations across ALL books (bulk GET /v1/annotations with per-bookId fallback for older Workers)
        const mergeAnnotationsForBooks = async (bms: BookmarkItem[], chs: CharacterEntry[]) => {
          const touchedBooks = new Set<string>();
          for (const bm of bms) {
            const cur = await db.bookmarks.get(bm.id);
            if (shouldApplyAnnotationRow(cur, bm)) {
              await db.bookmarks.put(bm);
              touchedBooks.add(bm.bookId);
            }
          }
          for (const ch of chs) {
            const cur = await db.characters.get(ch.id);
            if (shouldApplyAnnotationRow(cur, ch)) {
              await db.characters.put(ch);
              touchedBooks.add(ch.bookId);
            }
          }
          if (touchedBooks.size === 0) return;
          const nextBmPatches: Record<string, BookmarkItem[]> = {};
          const nextChPatches: Record<string, CharacterEntry[]> = {};
          for (const bId of touchedBooks) {
            nextBmPatches[bId] = (await db.bookmarks.where('bookId').equals(bId).toArray()).filter((b) => !b.deletedAt);
            nextChPatches[bId] = (await db.characters.where('bookId').equals(bId).toArray()).filter((c) => !c.deletedAt);
          }
          set((st) => ({
            bookmarksMap: { ...st.bookmarksMap, ...nextBmPatches },
            charactersMap: { ...st.charactersMap, ...nextChPatches }
          }));
        };

        let annotationsOk = true;
        const bulkAnns = await pullAllAnnotationsFromCloud().catch(() => undefined);
        if (bulkAnns) {
          await mergeAnnotationsForBooks(bulkAnns.bookmarks, bulkAnns.characters);
        } else if (bulkAnns === undefined) {
          annotationsOk = false;
        } else {
          // 404 fallback: older Worker without bulk GET /v1/annotations
          const bookIds = new Set<string>();
          const activeBookId = get().currentBook?.bookId;
          if (activeBookId) bookIds.add(activeBookId);
          for (const rp of cloud) bookIds.add(rp.bookId);
          for (const localId of Object.keys(get().progressMap)) bookIds.add(localId);
          const ids = Array.from(bookIds).slice(0, 40);
          for (let i = 0; i < ids.length; i += 4) {
            const batch = ids.slice(i, i + 4);
            const results = await Promise.all(
              batch.map((bId) => pullAnnotationsFromCloud(bId).catch(() => null))
            );
            for (const anns of results) {
              if (!anns) {
                annotationsOk = false;
                continue;
              }
              await mergeAnnotationsForBooks(anns.bookmarks, anns.characters);
            }
          }
        }

        if (!qRes.transientError && pushSessionsOk && annotationsOk) {
          set({ syncStatus: 'synced' });
        } else {
          const pending = await db.syncQueue.count();
          set({ syncStatus: pending > 0 ? 'pending' : 'error' });
        }
      } catch {
        const pending = await db.syncQueue.count();
        set({ syncStatus: pending > 0 ? 'pending' : 'error' });
      }
    };
    syncInFlight = run().finally(() => { syncInFlight = null; });
    return syncInFlight;
  }
}));

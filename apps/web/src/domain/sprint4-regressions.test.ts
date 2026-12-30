import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  memSettings,
  memEbooks,
  memEbookSyncMaps,
  memProgress,
  memBookmarks,
  memCharacters,
  memSessions,
  memSyncQueue
} = vi.hoisted(() => ({
  memSettings: new Map<string, unknown>(),
  memEbooks: new Map<string, Record<string, unknown>>(),
  memEbookSyncMaps: new Map<string, Record<string, unknown>>(),
  memProgress: new Map<string, Record<string, unknown>>(),
  memBookmarks: new Map<string, Record<string, unknown>>(),
  memCharacters: new Map<string, Record<string, unknown>>(),
  memSessions: new Map<string, Record<string, unknown>>(),
  memSyncQueue: new Map<string, Record<string, unknown>>()
}));

function makeTable(map: Map<string, Record<string, unknown>>, keyField = 'id') {
  return {
    get: async (k: string) => map.get(k),
    put: async (row: Record<string, unknown>) => {
      map.set(String(row[keyField] ?? row.key ?? row.bookId ?? row.id), row);
    },
    bulkPut: async (rows: Array<Record<string, unknown>>) => {
      for (const row of rows) map.set(String(row[keyField] ?? row.key ?? row.bookId ?? row.id), row);
    },
    delete: async (k: string) => {
      map.delete(k);
    },
    clear: async () => {
      map.clear();
    },
    count: async () => map.size,
    toArray: async () => [...map.values()]
  };
}

vi.mock('../adapters/local-db.ts', () => ({
  getSetting: async (k: string, fallback: unknown) => (memSettings.has(k) ? memSettings.get(k) : fallback),
  setSetting: async (k: string, v: unknown) => {
    memSettings.set(k, v);
  },
  db: {
    settings: {
      get: async (k: string) => (memSettings.has(k) ? { key: k, value: memSettings.get(k) } : undefined),
      put: async (row: { key: string; value: unknown }) => {
        memSettings.set(row.key, row.value);
      },
      delete: async (k: string) => {
        memSettings.delete(k);
      }
    },
    ebooks: makeTable(memEbooks, 'id'),
    ebookSyncMaps: makeTable(memEbookSyncMaps, 'key'),
    progress: makeTable(memProgress, 'bookId'),
    bookmarks: makeTable(memBookmarks, 'id'),
    characters: makeTable(memCharacters, 'id'),
    sessions: makeTable(memSessions, 'id'),
    bookRules: makeTable(new Map(), 'bookId'),
    subtitles: makeTable(new Map(), 'key'),
    history: makeTable(new Map(), 'id'),
    servers: makeTable(new Map(), 'id'),
    syncQueue: makeTable(memSyncQueue, 'id'),
    transaction: async (...args: unknown[]) => {
      const fn = args[args.length - 1] as () => Promise<unknown>;
      return fn();
    }
  }
}));

import { restorePortableBackup } from '../adapters/sync-client.ts';
import { WebAudioEngine } from '../adapters/web-audio-engine.ts';

describe('Sprint 4 Round-3 audit regressions', () => {
  beforeEach(() => {
    memSettings.clear();
    memEbooks.clear();
    memEbookSyncMaps.clear();
    memProgress.clear();
    memBookmarks.clear();
    memCharacters.clear();
    memSessions.clear();
    memSyncQueue.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('REG-02 & STA-03: replace restore bumps updatedAt, queues bookmarks/characters, and clears stale ebookSyncMaps', async () => {
    memSettings.set('syncPasskey', 'paired-key');
    memEbooks.set('old:en', { id: 'old:en', bookId: 'old', chapters: [] });
    memEbookSyncMaps.set('old:en', { key: 'old:en', chapterAlignments: {} });
    const staleIso = '2020-01-01T00:00:00.000Z';
    const beforeMs = Date.now();

    await restorePortableBackup(
      {
        schemaVersion: 3,
        exportedAt: staleIso,
        progress: [
          {
            bookId: 'b1',
            sourceKind: 'cloud',
            chapterIndex: 2,
            positionMs: 12000,
            durationMs: 60000,
            totalChapters: 5,
            status: 'started',
            playbackSpeed: 1,
            updatedAt: staleIso
          }
        ],
        bookmarks: [
          {
            id: 'bm-1',
            bookId: 'b1',
            chapterIndex: 2,
            positionMs: 12000,
            label: 'Restored note',
            note: '',
            createdAt: staleIso,
            updatedAt: staleIso
          }
        ],
        characters: [
          {
            id: 'ch-1',
            bookId: 'b2',
            name: 'Aria',
            roleNote: 'Scout',
            updatedAt: staleIso
          }
        ],
        listeningSessions: [],
        ebooks: [
          {
            id: 'new:en',
            bookId: 'new',
            lang: 'en',
            format: 'epub',
            title: 'New Book',
            chapters: [],
            importedAt: staleIso
          }
        ],
        ebookSyncMaps: []
      },
      'replace'
    );

    // STA-03: stale sync map wiped when backup replaces ebooks even with ebookSyncMaps: []
    expect(memEbookSyncMaps.has('old:en')).toBe(false);
    expect(memEbooks.has('new:en')).toBe(true);

    // REG-02: updatedAt bumped fresh so D1 LWW accepts restore
    const queuedProg = memSyncQueue.get('progress:b1') as { updatedAt: string; payload: { updatedAt: string } };
    expect(queuedProg).toBeDefined();
    expect(Date.parse(queuedProg.payload.updatedAt)).toBeGreaterThanOrEqual(beforeMs - 1000);

    // REG-02: bookmarks and characters enqueued per bookId
    const queuedB1 = memSyncQueue.get('annotations:b1') as { payload: { bookmarks: Array<{ id: string; updatedAt: string }> } };
    const queuedB2 = memSyncQueue.get('annotations:b2') as { payload: { characters: Array<{ id: string; updatedAt: string }> } };
    expect(queuedB1?.payload.bookmarks.map((b) => b.id)).toEqual(['bm-1']);
    expect(Date.parse(queuedB1.payload.bookmarks[0].updatedAt)).toBeGreaterThanOrEqual(beforeMs - 1000);
    expect(queuedB2?.payload.characters.map((c) => c.id)).toEqual(['ch-1']);
    expect(Date.parse(queuedB2.payload.characters[0].updatedAt)).toBeGreaterThanOrEqual(beforeMs - 1000);
  });

  it('PAR-01: WebAudioEngine isolates non-CORS remote MP3s from the DSP-latched audio element', async () => {
    const created: Array<{
      src: string;
      crossOrigin: string | null;
      volume: number;
      playbackRate: number;
      defaultPlaybackRate: number;
      paused: boolean;
      readyState: number;
      duration: number;
      currentTime: number;
      preload: string;
      addEventListener: () => void;
      removeAttribute: (k: string) => void;
      load: () => void;
      play: () => Promise<void>;
      pause: () => void;
    }> = [];

    class FakeAudio {
      src = '';
      crossOrigin: string | null = null;
      volume = 1;
      playbackRate = 1;
      defaultPlaybackRate = 1;
      paused = true;
      ended = false;
      readyState = 4;
      duration = 120;
      currentTime = 0;
      preload = 'metadata';
      preservesPitch = true;
      constructor() {
        created.push(this);
      }
      addEventListener() {}
      removeAttribute(k: string) {
        if (k === 'crossorigin') this.crossOrigin = null;
      }
      load() {}
      async play() {
        this.paused = false;
      }
      pause() {
        this.paused = true;
      }
    }

    const origAudio = (globalThis as { Audio?: unknown }).Audio;
    (globalThis as { Audio?: unknown }).Audio = FakeAudio;
    try {
      const engine = new WebAudioEngine();
      // First load a local/blob track (CORS-safe -> dspAudio)
      await engine.loadAndPlay(
        {
          bookId: 'local-1',
          title: 'Local',
          author: 'A',
          chapterName: 'Ch 1',
          chapterIndex: 0,
          url: 'blob:http://localhost/local.mp3',
          isLocal: true
        },
        0,
        false
      );
      // Next load an opaque remote MP3 without CORS headers -> must use separate rawAudio element
      await engine.loadAndPlay(
        {
          bookId: 'remote-1',
          title: 'Remote',
          author: 'B',
          chapterName: 'Ch 1',
          chapterIndex: 0,
          url: 'https://thirdparty-audio.example.com/book.mp3',
          isLocal: false
        },
        0,
        false
      );
      expect(created).toHaveLength(2);
      const dspEl = created.find((el) => el.src.startsWith('blob:'));
      const rawEl = created.find((el) => el.src.includes('thirdparty-audio.example.com'));
      expect(dspEl).toBeDefined();
      expect(rawEl).toBeDefined();
      expect(dspEl).not.toBe(rawEl);
      expect(rawEl?.crossOrigin).toBeNull();
      expect(dspEl?.paused).toBe(true);
      engine.dispose();
    } finally {
      (globalThis as { Audio?: unknown }).Audio = origAudio;
    }
  });
});

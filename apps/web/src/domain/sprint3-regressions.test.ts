import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { krutiDevToUnicode } from '@vibeaudio/core';

const {
  memSettings,
  memEbooks,
  memProgress,
  memBookmarks,
  memCharacters,
  memSessions,
  memSyncQueue
} = vi.hoisted(() => ({
  memSettings: new Map<string, unknown>(),
  memEbooks: new Map<string, Record<string, unknown>>(),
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
    count: async () => map.size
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
    ebookSyncMaps: makeTable(new Map(), 'key'),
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

import { pullProgressFromCloud, restorePortableBackup, saveSyncConfig } from '../adapters/sync-client.ts';

describe('Sprint 3 audit regressions (REG-09..REG-11)', () => {
  beforeEach(() => {
    memSettings.clear();
    memEbooks.clear();
    memProgress.clear();
    memBookmarks.clear();
    memCharacters.clear();
    memSessions.clear();
    memSyncQueue.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('REG-11: krutiDevToUnicode preserves "Plan A" while still fixing Kruti Dev splits', () => {
    expect(krutiDevToUnicode('Plan A')).toContain(' ');
    expect(krutiDevToUnicode('vk Sj')).toBe('और');
    expect(krutiDevToUnicode('u gh')).toBe('नही');
  });

  it('REG-09: authedFetch throws without calling fetch when syncApiUrl is empty', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    memSettings.set('syncApiUrl', '');
    await saveSyncConfig({ passkey: 'test-passkey' });

    await expect(pullProgressFromCloud()).rejects.toThrow(/Sync API URL/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('REG-10: replace restore ignores unknown settings, keeps local ebooks on empty array, and queues restored progress', async () => {
    memSettings.set('syncPasskey', 'paired-key');
    memEbooks.set('b1:en', {
      id: 'b1:en',
      bookId: 'b1',
      lang: 'en',
      title: 'Keep Me'
    });

    await restorePortableBackup(
      {
        schemaVersion: 3,
        exportedAt: '2026-12-30T00:00:00.000Z',
        progress: [
          {
            bookId: 'b1',
            sourceKind: 'cloud',
            chapterIndex: 1,
            positionMs: 5000,
            durationMs: 20000,
            totalChapters: 3,
            status: 'started',
            playbackSpeed: 1,
            updatedAt: '2026-12-30T00:00:00.000Z'
          }
        ],
        bookmarks: [],
        characters: [],
        listeningSessions: [],
        ebooks: [],
        settings: {
          themePreference: 'amoled',
          evilArbitraryKey: 'should-be-dropped',
          asrPrefsMap: {
            'book-1': { modelId: 'indic-conformer-hi', lang: 'hi' },
            'bad-book': { modelId: 'evil-model', lang: 'xx' }
          }
        }
      },
      'replace'
    );

    expect(memEbooks.get('b1:en')?.title).toBe('Keep Me');
    expect(memSettings.has('evilArbitraryKey')).toBe(false);
    expect(memSettings.get('themePreference')).toBe('amoled');
    expect(memSettings.get('asrPrefsMap')).toEqual({
      'book-1': { modelId: 'indic-conformer-hi', lang: 'hi' }
    });
    expect(memSyncQueue.has('progress:b1')).toBe(true);
  });
});

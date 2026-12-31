import { useEffect, useRef, useState } from 'react';
import { computeBookElapsedTotal, type AudiobookItem, type BackupPayload, type HeadsetAction, type RemoteServerConfig, type ServerKind } from '@vibeaudio/core';
import {
  Cast,
  Copy,
  Download,
  FileDown,
  FolderOpen,
  HardDrive,
  Loader2,
  Plus,
  Radio,
  Server,
  Trash2,
  Upload
} from 'lucide-react';
import { isAndroidNative, SafLibrary, vibeToolsAdapter } from '../../adapters/capacitor-native-adapter.ts';
import type { OpusProgressEvent, UsbBackupProgressEvent } from '../../adapters/contracts.ts';
import { db, getSetting, setSetting, todayIso } from '../../adapters/local-db.ts';
import { downloadBlob } from '../../domain/download-blob.ts';
import {
  absFetchItemTracks,
  absListItems,
  absListLibraries,
  absPushProgress,
  type AbsBookSummary,
  type AbsLibrary
} from '../../adapters/servers/abs-client.ts';
import { fetchOpdsFeed, type OpdsEntry } from '../../adapters/servers/opds-client.ts';
import { webDavList, webDavPutText, type WebDavEntry } from '../../adapters/servers/webdav-client.ts';
import { buildPortableBackup, isValidServerUrl, restorePortableBackup } from '../../adapters/sync-client.ts';
import { BackupPreviewCard, isValidBackupShape } from '../../components/BackupPreviewCard.tsx';
import { VibeToggle } from '../../components/StudioControls.tsx';
import { VibeSelect } from '../../components/VibeSelect.tsx';
import { useShallow } from 'zustand/react/shallow';
import { useVibeStore } from '../../stores/useVibeStore.ts';

const TASKER_INTENTS = [
  'com.vibeaudio.app.ACTION_PLAY_PAUSE',
  'com.vibeaudio.app.ACTION_PLAY',
  'com.vibeaudio.app.ACTION_PAUSE',
  'com.vibeaudio.app.ACTION_REW_SMALL',
  'com.vibeaudio.app.ACTION_REW_BIG',
  'com.vibeaudio.app.ACTION_FWD_SMALL',
  'com.vibeaudio.app.ACTION_FWD_BIG',
  'com.vibeaudio.app.ACTION_PREV_CHAPTER',
  'com.vibeaudio.app.ACTION_NEXT_CHAPTER',
  'com.vibeaudio.app.ACTION_ADD_BOOKMARK',
  'com.vibeaudio.app.ACTION_SLEEP_ON',
  'com.vibeaudio.app.ACTION_SLEEP_OFF',
  'com.vibeaudio.app.ACTION_TOGGLE_SPEED',
  'com.vibeaudio.app.ACTION_EXIT'
];

const HEADSET_OPTIONS: Array<{ value: HeadsetAction; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'play_pause', label: 'Play / Pause' },
  { value: 'seek_back', label: 'Rewind Small' },
  { value: 'seek_back_big', label: 'Rewind Big' },
  { value: 'seek_fwd', label: 'Forward Small' },
  { value: 'seek_fwd_big', label: 'Forward Big' },
  { value: 'prev_chapter', label: 'Previous Chapter' },
  { value: 'next_chapter', label: 'Next Chapter' },
  { value: 'bookmark', label: 'Add Bookmark' },
  { value: 'toggle_speed', label: 'Toggle Speed' }
];

function fmtMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function hashStableId(seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function isCharactersSabpXml(xml: string): boolean {
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  return parsed.getElementsByTagName('character').length > 0 && parsed.getElementsByTagName('bookmark').length === 0;
}

export function PowerToolsSheet({ mode }: { mode: 'opus' | 'integrations' | 'backup' }) {
  const {
    effects,
    currentBook,
    currentChapterIndex,
    offlineMap,
    safFolders,
    setEffects,
    openBook,
    persistExternalBook,
    closeSheet,
    exportSabpXmlForBook,
    importSabpXmlForBook,
    reloadFromDb,
    showToast
  } = useVibeStore(
    useShallow((s) => ({
      effects: s.effects,
      currentBook: s.currentBook,
      currentChapterIndex: s.currentChapterIndex,
      offlineMap: s.offlineMap,
      safFolders: s.safFolders,
      setEffects: s.setEffects,
      openBook: s.openBook,
      persistExternalBook: s.persistExternalBook,
      closeSheet: s.closeSheet,
      exportSabpXmlForBook: s.exportSabpXmlForBook,
      importSabpXmlForBook: s.importSabpXmlForBook,
      reloadFromDb: s.reloadFromDb,
      showToast: s.showToast
    }))
  );

  const jsonRef = useRef<HTMLInputElement>(null);
  const xmlRef = useRef<HTMLInputElement>(null);

  // ── Opus batch state ──
  const [opusFolderUri, setOpusFolderUri] = useState(safFolders[0]?.uri ?? '');
  const [opusBitrate, setOpusBitrate] = useState<24 | 32 | 48>(32);
  const [keepOriginals, setKeepOriginals] = useState(true);
  const [minBatteryPct, setMinBatteryPct] = useState(25);
  const [opusRunning, setOpusRunning] = useState(false);
  const [opusProg, setOpusProg] = useState<OpusProgressEvent | null>(null);
  const [taskerHasToken, setTaskerHasToken] = useState(false);
  const [taskerRequireAll, setTaskerRequireAll] = useState(true);
  const [taskerTokenInput, setTaskerTokenInput] = useState('');

  useEffect(() => {
    if (!isAndroidNative() || mode !== 'integrations') return;
    let alive = true;
    import('../../adapters/capacitor-native-adapter.ts').then(({ VibeTools }) => {
      VibeTools.getTaskerSecurity()
        .then((r) => {
          if (!alive) return;
          setTaskerHasToken(Boolean(r.hasToken));
          setTaskerRequireAll(Boolean(r.requireTokenForAll));
        })
        .catch(() => {});
    });
    return () => { alive = false; };
  }, [mode]);

  // ── USB backup state ──
  const [usbSrcUri, setUsbSrcUri] = useState(safFolders[0]?.uri ?? '');
  const [usbDstUri, setUsbDstUri] = useState('');
  const [usbDstLabel, setUsbDstLabel] = useState('');
  const [usbRunning, setUsbRunning] = useState(false);
  const [usbProg, setUsbProg] = useState<UsbBackupProgressEvent | null>(null);
  const [backupPreview, setBackupPreview] = useState<{ payload: BackupPayload; fileName: string } | null>(null);
  const [confirmDeleteServerId, setConfirmDeleteServerId] = useState<string | null>(null);

  // ── Self-hosted servers + Cast state ──
  const [servers, setServers] = useState<RemoteServerConfig[]>([]);
  const [addingServer, setAddingServer] = useState(false);
  const [srvKind, setSrvKind] = useState<ServerKind>('audiobookshelf');
  const [srvLabel, setSrvLabel] = useState('');
  const [srvUrl, setSrvUrl] = useState('');
  const [srvUser, setSrvUser] = useState('');
  const [srvSecret, setSrvSecret] = useState('');
  const [srvAllowLan, setSrvAllowLan] = useState(false);
  const browseSeqRef = useRef(0);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [browsingId, setBrowsingId] = useState<string | null>(null);
  const [absLibraries, setAbsLibraries] = useState<AbsLibrary[]>([]);
  const [absItems, setAbsItems] = useState<AbsBookSummary[]>([]);
  const [opdsEntries, setOpdsEntries] = useState<OpdsEntry[]>([]);
  const [davEntries, setDavEntries] = useState<WebDavEntry[]>([]);
  const [castUrl, setCastUrl] = useState<string | null>(null);

  useEffect(() => {
    if (safFolders[0]?.uri) {
      setOpusFolderUri((prev) => prev || safFolders[0].uri);
      setUsbSrcUri((prev) => prev || safFolders[0].uri);
    }
  }, [safFolders]);

  useEffect(() => {
    if (mode !== 'opus') return;
    const unsubOpus = vibeToolsAdapter.onOpusProgress((ev) => {
      setOpusProg(ev);
      if (ev.status === 'finished') {
        setOpusRunning(false);
        showToast(ev.reason || `Converted ${ev.converted ?? 0} MP3 → Opus (${fmtMb(ev.savedBytes ?? 0)} saved)`);
      }
    });
    return () => {
      unsubOpus();
    };
  }, [mode, showToast]);

  useEffect(() => {
    if (mode !== 'backup') return;
    const unsubUsb = vibeToolsAdapter.onUsbBackupProgress((ev) => {
      setUsbProg(ev);
      if (ev.status === 'finished') {
        setUsbRunning(false);
        showToast(ev.reason || `Backup done: ${ev.copied} copied, ${ev.skipped} unchanged`);
      }
    });
    return () => {
      unsubUsb();
    };
  }, [mode, showToast]);

  useEffect(() => {
    if (mode === 'integrations') {
      db.servers.toArray().then(setServers).catch(() => {});
    }
  }, [mode]);

  const pickSafDir = async (): Promise<{ uri: string; label: string } | null> => {
    if (!isAndroidNative()) {
      showToast('Folder selection requires the Android app');
      return null;
    }
    try {
      return await SafLibrary.pickFolder();
    } catch {
      return null;
    }
  };

  if (mode === 'opus') {
    return (
      <div className="flex flex-col gap-3">
        <div className="paper-card flex flex-col gap-3 rounded-[20px] p-4">
          <div>
            <p className="font-display text-[20px] font-semibold text-[var(--ink-primary)]">
              MP3 → Opus Storage Saver
            </p>
            <p className="mt-0.5 text-[12px] text-[var(--ink-secondary)]">
              Shrink voice MP3s to crisp Opus (typically 50–75% smaller) with cover &amp; duration safety checks.
            </p>
          </div>

          <button
            type="button"
            onClick={async () => {
              const p = await pickSafDir();
              if (p?.uri) setOpusFolderUri(p.uri);
            }}
            className="flex min-h-[44px] items-center justify-between gap-2 rounded-[14px] bg-[var(--surface-sunken)] px-3.5 text-left"
          >
            <span className="inline-flex min-w-0 items-center gap-2 text-[12.5px] font-medium text-[var(--ink-primary)]">
              <FolderOpen className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              <span className="truncate">
                {opusFolderUri
                  ? safFolders.find((f) => f.uri === opusFolderUri)?.label || 'Selected SAF folder'
                  : 'Pick audiobook folder…'}
              </span>
            </span>
            <span className="shrink-0 text-[11px] font-semibold text-[var(--accent)]">Change</span>
          </button>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-semibold text-[var(--ink-secondary)]">Target Bitrate</span>
            <div className="flex rounded-full bg-[var(--surface-sunken)] p-1">
              {([24, 32, 48] as const).map((br) => (
                <button
                  key={br}
                  type="button"
                  onClick={() => setOpusBitrate(br)}
                  className={`font-mono-num h-11 flex-1 rounded-full text-[12px] font-semibold transition ${
                    opusBitrate === br
                      ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                      : 'text-[var(--ink-secondary)]'
                  }`}
                >
                  {br} kbps
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Keep original MP3s</p>
              <p className="text-[11px] text-[var(--ink-secondary)]">Recommended until you confirm playback</p>
            </div>
            <VibeToggle checked={keepOriginals} onChange={setKeepOriginals} label="Keep original MP3 files" />
          </div>

          <div>
            <div className="mb-1 flex justify-between">
              <span className="text-[12px] font-semibold text-[var(--ink-secondary)]">Battery Guard (Unplugged)</span>
              <span className="font-mono-num text-[11.5px] font-semibold text-[var(--accent)]">Pause &lt; {minBatteryPct}%</span>
            </div>
            <input
              type="range"
              min={20}
              max={50}
              step={5}
              value={minBatteryPct}
              onChange={(e) => setMinBatteryPct(Number(e.target.value))}
              style={{ '--va-range-pct': `${((minBatteryPct - 20) / 30) * 100}%` } as React.CSSProperties}
              aria-label="Minimum battery percentage"
              className="va-range"
            />
          </div>

          {opusProg && (
            <div className="rounded-[14px] bg-[var(--surface-sunken)] p-3 text-[11.5px] text-[var(--ink-secondary)]">
              {opusProg.status === 'converting' && (
                <p>
                  Converting {opusProg.index}/{opusProg.total}: <strong className="text-[var(--ink-primary)]">{opusProg.fileName}</strong>
                </p>
              )}
              {opusProg.status === 'finished' && (
                <p className="font-semibold text-[var(--success)]">
                  Done: {opusProg.converted ?? 0} converted · {opusProg.failed ?? 0} failed · {fmtMb(opusProg.savedBytes ?? 0)} saved
                  {opusProg.reason ? ` (${opusProg.reason})` : ''}
                </p>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              disabled={!vibeToolsAdapter.supported || !opusFolderUri || opusRunning}
              onClick={async () => {
                setOpusRunning(true);
                setOpusProg(null);
                const res = await vibeToolsAdapter.convertMp3ToOpus({
                  folderUri: opusFolderUri,
                  bitrateKbps: opusBitrate,
                  keepOriginals,
                  minBatteryPct,
                  preserveCovers: true
                });
                if (!res.ok) {
                  setOpusRunning(false);
                  showToast(res.reason || 'Conversion could not start');
                }
              }}
              className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-[var(--accent)] text-[13px] font-semibold text-[var(--accent-ink)] disabled:bg-[var(--surface-sunken)] disabled:text-[var(--ink-tertiary)]"
            >
              {opusRunning && <Loader2 className="h-4 w-4 animate-spin" />}
              {opusRunning ? 'Converting…' : 'Start Batch Convert'}
            </button>
            {opusRunning && (
              <button
                type="button"
                onClick={() => vibeToolsAdapter.cancelOpusBatch()}
                className="h-11 rounded-full bg-[var(--danger-soft)] px-4 text-[12.5px] font-semibold text-[var(--danger)]"
              >
                Cancel
              </button>
            )}
          </div>
          {!vibeToolsAdapter.supported && (
            <p className="text-[11px] text-[var(--ink-tertiary)]">Runs natively on Android using bundled FFmpeg audio encoder.</p>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'integrations') {
    const saveServer = async () => {
      const cleanedUrl = srvUrl.trim().replace(/\/+$/, '');
      if (!cleanedUrl || !isValidServerUrl(cleanedUrl, srvAllowLan)) {
        showToast('Enter a valid HTTPS URL (or enable Allow local LAN HTTP)');
        return;
      }
      if (srvKind === 'opds' && !srvUser.trim() && srvSecret.trim().includes(':')) {
        showToast('For OPDS Basic auth, put username in the Username field instead of user:pass');
        return;
      }
      try {
        const id = `srv_${Date.now()}`;
        const record: RemoteServerConfig = {
          id,
          kind: srvKind,
          label: srvLabel.trim() || `${srvKind.toUpperCase()} Server`,
          baseUrl: cleanedUrl,
          allowLanHttp: srvAllowLan,
          username: srvUser.trim() || undefined
        };
        await db.servers.put(record);
        if (srvSecret.trim()) {
          // Secrets stay in local secure settings ONLY (scrubbed on backup export)
          const tokens = await getSetting<Record<string, string>>('serverTokens', {});
          await setSetting('serverTokens', { ...tokens, [id]: srvSecret.trim() });
        }
        setServers((prev) => [...prev, record]);
        setAddingServer(false);
        setSrvLabel('');
        setSrvUrl('');
        setSrvUser('');
        setSrvSecret('');
        setSrvAllowLan(false);
        showToast(`Saved ${record.label}`);
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'Could not save server');
      }
    };

    const browseServer = async (srv: RemoteServerConfig) => {
      const seq = ++browseSeqRef.current;
      setTestingId(srv.id);
      setBrowsingId(srv.id);
      setAbsLibraries([]);
      setAbsItems([]);
      setOpdsEntries([]);
      setDavEntries([]);
      try {
        const tokens = await getSetting<Record<string, string>>('serverTokens', {});
        const secret = tokens[srv.id] || '';
        if (srv.kind === 'audiobookshelf') {
          const libs = await absListLibraries(srv, secret);
          if (browseSeqRef.current !== seq) return;
          setAbsLibraries(libs);
          if (libs[0]) {
            const items = await absListItems(srv, secret, libs[0].id, 30);
            if (browseSeqRef.current !== seq) return;
            setAbsItems(items);
          }
          showToast(`ABS connected · ${libs.length} librar${libs.length === 1 ? 'y' : 'ies'}`);
        } else if (srv.kind === 'opds') {
          if (!srv.username && secret.includes(':')) {
            showToast('Note: bare token containing ":" is sent as HTTP Basic auth');
          }
          const items = await fetchOpdsFeed(srv, srv.username ? `${srv.username}:${secret}` : secret);
          if (browseSeqRef.current !== seq) return;
          setOpdsEntries(items);
          showToast(`OPDS loaded · ${items.length} entries`);
        } else {
          const rows = await webDavList(srv, secret);
          if (browseSeqRef.current !== seq) return;
          setDavEntries(rows);
          showToast(`WebDAV loaded · ${rows.length} entries`);
        }
        const nowIso = new Date().toISOString();
        await db.servers.update(srv.id, { lastSyncedAt: nowIso });
        setServers((prev) => prev.map((s) => (s.id === srv.id ? { ...s, lastSyncedAt: nowIso } : s)));
      } catch (e) {
        if (browseSeqRef.current === seq) showToast(e instanceof Error ? e.message : 'Connection failed');
      } finally {
        if (browseSeqRef.current === seq) setTestingId(null);
      }
    };

    const loadAbsLibraryItems = async (srv: RemoteServerConfig, libId: string) => {
      const seq = ++browseSeqRef.current;
      setTestingId(srv.id);
      try {
        const tokens = await getSetting<Record<string, string>>('serverTokens', {});
        const items = await absListItems(srv, tokens[srv.id] || '', libId, 30);
        if (browseSeqRef.current !== seq) return;
        setAbsItems(items);
      } catch (e) {
        if (browseSeqRef.current === seq) showToast(e instanceof Error ? e.message : 'Could not load ABS items');
      } finally {
        if (browseSeqRef.current === seq) setTestingId(null);
      }
    };

    const playAbsItem = async (srv: RemoteServerConfig, item: AbsBookSummary) => {
      const seq = ++browseSeqRef.current;
      setTestingId(srv.id);
      try {
        const tokens = await getSetting<Record<string, string>>('serverTokens', {});
        const tracks = await absFetchItemTracks(srv, tokens[srv.id] || '', item.id);
        if (browseSeqRef.current !== seq) return;
        if (!tracks.length) {
          showToast('No playable audio tracks in this ABS item');
          return;
        }
        const book: AudiobookItem = {
          bookId: `abs_${srv.id}_${item.id}`,
          title: item.title,
          author: item.author,
          narrator: item.narrator,
          cover: item.coverUrl || '',
          genre: 'Self-Hosted',
          moods: ['ABS'],
          sourceKind: 'cloud',
          totalChapters: tracks.length,
          chapters: tracks.map((t) => ({
            index: t.index,
            name: t.title,
            url: t.contentUrl,
            durationMs: t.durationMs
          }))
        };
        await persistExternalBook(book);
        if (browseSeqRef.current !== seq) return;
        await openBook(book, 0, true);
        closeSheet();
      } catch (e) {
        if (browseSeqRef.current === seq) showToast(e instanceof Error ? e.message : 'Could not play ABS item');
      } finally {
        if (browseSeqRef.current === seq) setTestingId(null);
      }
    };

    const pushAbsActiveProgress = async (srv: RemoteServerConfig) => {
      const prefix = `abs_${srv.id}_`;
      if (!currentBook || !currentBook.bookId.startsWith(prefix)) {
        showToast('Open an audiobook from this ABS server first');
        return;
      }
      try {
        const itemId = currentBook.bookId.slice(prefix.length);
        const tokens = await getSetting<Record<string, string>>('serverTokens', {});
        const liveState = useVibeStore.getState();
        const chs = currentBook.chapters;
        const { bookTotalMs, bookElapsedMs } = computeBookElapsedTotal(chs, currentChapterIndex, liveState.positionMs);
        const totalMs = bookTotalMs !== undefined && bookTotalMs > 0
          ? bookTotalMs
          : Math.max(liveState.durationMs || 1, (chs[currentChapterIndex]?.durationMs ?? 0));
        const elapsedMs = bookTotalMs !== undefined && bookTotalMs > 0 && bookElapsedMs !== undefined ? bookElapsedMs : liveState.positionMs;
        const durSec = Math.max(1, totalMs / 1000);
        const curSec = Math.max(0, Math.min(durSec, elapsedMs / 1000));
        const isLastChapter = currentChapterIndex >= Math.max(0, chs.length - 1);
        const ok = await absPushProgress(srv, tokens[srv.id] || '', itemId, {
          duration: durSec,
          currentTime: curSec,
          progress: Math.min(1, curSec / durSec),
          isFinished: isLastChapter && curSec >= durSec * 0.96
        });
        showToast(ok ? 'Progress pushed to Audiobookshelf' : 'ABS progress push failed');
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'ABS progress push failed');
      }
    };

    const playOpdsItem = async (entry: OpdsEntry) => {
      if (!entry.downloadUrl) {
        showToast('This OPDS entry has no direct audio link');
        return;
      }
      const book: AudiobookItem = {
        bookId: `opds_${hashStableId(entry.id)}`,
        title: entry.title,
        author: entry.author,
        description: entry.summary,
        cover: entry.coverUrl || '',
        genre: 'OPDS',
        moods: ['Feed'],
        sourceKind: 'cloud',
        totalChapters: 1,
        chapters: [{ index: 0, name: entry.title, url: entry.downloadUrl, mimeType: entry.mimeType }]
      };
      await persistExternalBook(book);
      await openBook(book, 0, true);
      closeSheet();
    };

    const pushWebDavBackup = async (srv: RemoteServerConfig) => {
      const seq = ++browseSeqRef.current;
      setTestingId(srv.id);
      try {
        const tokens = await getSetting<Record<string, string>>('serverTokens', {});
        const secret = tokens[srv.id] || '';
        const payload = await buildPortableBackup();
        const okJson = await webDavPutText(
          srv,
          'vibeaudio-backup.json',
          JSON.stringify(payload, null, 2),
          'application/json',
          secret
        );
        let okXml = true;
        if (currentBook) {
          const xml = await exportSabpXmlForBook(currentBook.bookId, 'bookmarks');
          const slug = currentBook.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || currentBook.bookId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
          okXml = await webDavPutText(srv, `${slug}.bookmarks.sabp.xml`, xml, 'application/xml', secret);
        }
        if (browseSeqRef.current === seq) {
          showToast(okJson && okXml ? 'Backup pushed to WebDAV' : 'WebDAV upload returned error');
        }
      } catch (e) {
        if (browseSeqRef.current === seq) showToast(e instanceof Error ? e.message : 'WebDAV upload failed');
      } finally {
        if (browseSeqRef.current === seq) setTestingId(null);
      }
    };

    const deleteServer = async (id: string) => {
      try {
        browseSeqRef.current += 1;
        await db.servers.delete(id);
        const tokens = await getSetting<Record<string, string>>('serverTokens', {});
        delete tokens[id];
        await setSetting('serverTokens', tokens);
        setServers((prev) => prev.filter((s) => s.id !== id));
        setConfirmDeleteServerId(null);
        if (browsingId === id) {
          setBrowsingId(null);
          setAbsLibraries([]);
          setAbsItems([]);
          setOpdsEntries([]);
          setDavEntries([]);
        }
        if (testingId === id) setTestingId(null);
        showToast('Server removed');
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'Could not delete server');
      }
    };

    const resolveCurrentUri = (): string | null => {
      if (!currentBook) return null;
      const off = offlineMap[`${currentBook.bookId}:${currentChapterIndex}`];
      if (off?.status === 'downloaded' && off.localUri) return off.localUri;
      const ch = currentBook.chapters[currentChapterIndex];
      if (ch?.sourceUri?.startsWith('content://') || ch?.sourceUri?.startsWith('file://')) return ch.sourceUri;
      if (ch?.url?.startsWith('content://') || ch?.url?.startsWith('file://')) return ch.url;
      return null;
    };

    return (
      <div className="flex flex-col gap-4">
        {!isAndroidNative() && (
          <div className="rounded-[16px] bg-[var(--accent-soft)] p-3 text-[12px] text-[var(--ink-primary)]">
            Headset multi-press, Tasker intents, LAN Cast, and Android Auto run natively inside the Android app.
          </div>
        )}

        {/* Self-Hosted Servers (ABS / OPDS / WebDAV) */}
        <div className="paper-card flex flex-col gap-3 rounded-[20px] p-4">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
              <Server className="h-4 w-4 text-[var(--accent)]" /> Self-Hosted Servers
            </span>
            <button
              type="button"
              onClick={() => setAddingServer((v) => !v)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3.5 text-[11.5px] font-semibold text-[var(--accent)]"
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </div>
          <p className="text-[11.5px] text-[var(--ink-secondary)]">
            Audiobookshelf, OPDS 1.2/2.0 &amp; WebDAV. Server tokens are excluded from portable backups.
          </p>

          {addingServer && (
            <div className="flex flex-col gap-2 rounded-[16px] bg-[var(--surface-sunken)] p-3">
              <VibeSelect
                label="Server type"
                className="w-full"
                value={srvKind}
                onChange={(e) => setSrvKind(e.target.value as ServerKind)}
              >
                <option value="audiobookshelf">Audiobookshelf</option>
                <option value="opds">OPDS 1.2 / 2.0 Feed</option>
                <option value="webdav">WebDAV Storage</option>
              </VibeSelect>
              <input
                type="text"
                aria-label="Server label"
                placeholder="Label (e.g. Home NAS)"
                value={srvLabel}
                onChange={(e) => setSrvLabel(e.target.value)}
                className="h-10 rounded-full bg-[var(--surface-elevated)] px-3.5 text-[12.5px] text-[var(--ink-primary)] focus:outline-none"
              />
              <input
                type="url"
                aria-label="Server URL"
                placeholder="https://books.example.com"
                value={srvUrl}
                onChange={(e) => setSrvUrl(e.target.value)}
                className="h-10 rounded-full bg-[var(--surface-elevated)] px-3.5 text-[12.5px] text-[var(--ink-primary)] focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  aria-label="Server username"
                  placeholder="Username (opt)"
                  value={srvUser}
                  onChange={(e) => setSrvUser(e.target.value)}
                  className="h-10 rounded-full bg-[var(--surface-elevated)] px-3.5 text-[12px] text-[var(--ink-primary)] focus:outline-none"
                />
                <input
                  type="password"
                  aria-label="Server API token or password"
                  placeholder="API token / password"
                  value={srvSecret}
                  onChange={(e) => setSrvSecret(e.target.value)}
                  className="h-10 rounded-full bg-[var(--surface-elevated)] px-3.5 text-[12px] text-[var(--ink-primary)] focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <div>
                  <span className="text-[11.5px] font-medium text-[var(--ink-secondary)]">Allow local LAN HTTP</span>
                  {isAndroidNative() && (
                    <p className="text-[11px] text-[var(--warning)]">
                      Android requires HTTPS (use Tailscale / Cloudflare Tunnel).
                    </p>
                  )}
                </div>
                <VibeToggle
                  checked={isAndroidNative() ? false : srvAllowLan}
                  disabled={isAndroidNative()}
                  onChange={setSrvAllowLan}
                  label="Allow local LAN HTTP"
                />
              </div>
              <button
                type="button"
                onClick={saveServer}
                className="mt-1 h-10 rounded-full bg-[var(--accent)] text-[12.5px] font-semibold text-[var(--accent-ink)]"
              >
                Save Server
              </button>
            </div>
          )}

          {servers.length > 0 && (
            <div className="flex flex-col gap-2">
              {servers.map((srv) => {
                const isOpen = browsingId === srv.id;
                return (
                  <div key={srv.id} className="flex flex-col gap-2 rounded-[14px] bg-[var(--surface-sunken)] p-2.5 pl-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">{srv.label}</p>
                        <p className="truncate text-[11px] text-[var(--ink-tertiary)]">
                          {srv.kind.toUpperCase()} · {srv.baseUrl}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={testingId === srv.id}
                        onClick={() => browseServer(srv)}
                        className="min-h-[44px] shrink-0 rounded-full bg-[var(--surface-elevated)] px-3 text-[11px] font-semibold text-[var(--ink-primary)]"
                      >
                        {testingId === srv.id ? '…' : 'Browse'}
                      </button>
                      {confirmDeleteServerId === srv.id ? (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteServerId(null)}
                            className="min-h-[44px] rounded-full bg-[var(--surface-elevated)] px-2.5 text-[11px] font-semibold text-[var(--ink-primary)]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteServer(srv.id)}
                            className="min-h-[44px] rounded-full bg-[var(--danger)] px-2.5 text-[11px] font-semibold text-[var(--danger-ink)]"
                          >
                            Delete
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Remove ${srv.label}`}
                          onClick={() => setConfirmDeleteServerId(srv.id)}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--danger-soft)] text-[var(--danger)]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    {isOpen && srv.kind === 'audiobookshelf' && (
                      <div className="flex flex-col gap-2 border-t border-[var(--hairline)] pt-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {absLibraries.map((lib) => (
                            <button
                              key={lib.id}
                              type="button"
                              onClick={() => loadAbsLibraryItems(srv, lib.id)}
                              className="min-h-[44px] rounded-full bg-[var(--surface-elevated)] px-3 text-[11px] font-semibold text-[var(--ink-primary)]"
                            >
                              {lib.name}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => pushAbsActiveProgress(srv)}
                            className="min-h-[44px] rounded-full bg-[var(--accent-soft)] px-3 text-[11px] font-semibold text-[var(--accent)]"
                          >
                            Push Progress
                          </button>
                        </div>
                        <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto pr-1">
                          {absItems.map((it) => (
                            <button
                              key={it.id}
                              type="button"
                              onClick={() => playAbsItem(srv, it)}
                              className="flex items-center justify-between gap-2 rounded-[10px] bg-[var(--surface-elevated)] px-3 py-2 text-left"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-[12px] font-semibold text-[var(--ink-primary)]">{it.title}</p>
                                <p className="truncate text-[11px] text-[var(--ink-tertiary)]">{it.author}</p>
                              </div>
                              <span className="shrink-0 text-[11px] font-bold text-[var(--accent)]">Play</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {isOpen && srv.kind === 'opds' && (
                      <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto border-t border-[var(--hairline)] pt-2 pr-1">
                        {opdsEntries.map((en) => (
                          <button
                            key={en.id}
                            type="button"
                            disabled={!en.downloadUrl}
                            onClick={() => playOpdsItem(en)}
                            className="flex items-center justify-between gap-2 rounded-[10px] bg-[var(--surface-elevated)] px-3 py-2 text-left disabled:opacity-50"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[12px] font-semibold text-[var(--ink-primary)]">{en.title}</p>
                              <p className="truncate text-[11px] text-[var(--ink-tertiary)]">{en.author}</p>
                            </div>
                            <span className="shrink-0 text-[11px] font-bold text-[var(--accent)]">
                              {en.downloadUrl ? 'Stream' : 'Info'}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {isOpen && srv.kind === 'webdav' && (
                      <div className="flex flex-col gap-2 border-t border-[var(--hairline)] pt-2">
                        <button
                          type="button"
                          disabled={testingId === srv.id}
                          onClick={() => pushWebDavBackup(srv)}
                          className="h-11 rounded-full bg-[var(--accent)] text-[11.5px] font-semibold text-[var(--accent-ink)] disabled:opacity-40"
                        >
                          Push Backup &amp; Bookmarks XML
                        </button>
                        <div className="flex max-h-40 flex-col gap-1 overflow-y-auto pr-1">
                          {davEntries.map((d) => (
                            <div key={d.href} className="flex items-center justify-between rounded-[8px] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-[11px]">
                              <span className="truncate text-[var(--ink-primary)]">{d.isDirectory ? '📁 ' : ''}{d.name}</span>
                              {!d.isDirectory && d.contentLength > 0 && (
                                <span className="font-mono-num shrink-0 text-[11px] text-[var(--ink-tertiary)]">{fmtMb(d.contentLength)}</span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* LAN / Cast Local HTTP Stream */}
        <div className="paper-card flex flex-col gap-2.5 rounded-[20px] p-4">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
              <Cast className="h-4 w-4 text-[var(--accent)]" /> LAN / VLC Stream Server
            </span>
            {castUrl && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--success-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--success)]">
                <Radio className="h-3 w-3" /> Live
              </span>
            )}
          </div>
          <p className="text-[11.5px] text-[var(--ink-secondary)]">
            Serves current local/offline chapter via tokenized HTTP 206 Range stream for VLC, TVs &amp; browsers (auto-stops after 30m idle; no Cast SDK required).
          </p>
          {castUrl ? (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(castUrl);
                    showToast('Stream URL copied');
                  } catch {
                    showToast('Clipboard unavailable');
                  }
                }}
                className="flex min-h-[44px] items-center justify-between gap-2 rounded-[12px] bg-[var(--surface-sunken)] px-3 text-left"
              >
                <span className="font-mono-num truncate text-[11px] text-[var(--ink-primary)]">{castUrl}</span>
                <Copy className="h-3.5 w-3.5 shrink-0 text-[var(--ink-tertiary)]" />
              </button>
              <button
                type="button"
                onClick={async () => {
                  await vibeToolsAdapter.stopCastServer();
                  setCastUrl(null);
                  showToast('LAN stream stopped');
                }}
                className="h-10 rounded-full bg-[var(--danger-soft)] text-[12.5px] font-semibold text-[var(--danger)]"
              >
                Stop Stream
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!vibeToolsAdapter.supported || !currentBook}
              onClick={async () => {
                const uri = resolveCurrentUri();
                if (!uri) {
                  showToast('Open a local file or download this chapter offline first');
                  return;
                }
                const res = await vibeToolsAdapter.startCastServer({ fileUri: uri });
                if (res.ok && res.url) {
                  setCastUrl(res.url);
                  showToast('LAN stream ready — tap URL to copy');
                } else {
                  showToast(res.reason || 'Could not start stream');
                }
              }}
              className="h-11 rounded-full bg-[var(--surface-sunken)] text-[12.5px] font-semibold text-[var(--ink-primary)] disabled:text-[var(--ink-tertiary)]"
            >
              Start Local Stream
            </button>
          )}
          {!castUrl && (!vibeToolsAdapter.supported || !currentBook || !resolveCurrentUri()) && (
            <p className="text-center text-[11px] text-[var(--ink-tertiary)]">
              Open a local or offline chapter to enable LAN streaming.
            </p>
          )}
        </div>

        {/* Wired & Bluetooth Headset Multi-Press */}
        <div className="paper-card flex flex-col divide-y divide-[var(--hairline)] rounded-[20px] px-4">
          <div className="py-3">
            <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Wired &amp; Bluetooth Headset Multi-Press</p>
            <p className="text-[11.5px] text-[var(--ink-secondary)]">2× / 3× / 4× click actions with soft chimes</p>
          </div>
          {(
            [
              { key: 'doubleTap', label: 'Double Press (2×)' },
              { key: 'tripleTap', label: 'Triple Press (3×)' },
              { key: 'quadTap', label: 'Quadruple Press (4×)' }
            ] as const
          ).map((row) => (
            <div key={row.key} className="flex items-center justify-between gap-2 py-2.5">
              <span className="text-[13px] font-medium text-[var(--ink-primary)]">{row.label}</span>
              <VibeSelect
                label={row.label}
                className="w-[158px] shrink-0"
                value={effects.headsetMap[row.key]}
                onChange={(e) =>
                  setEffects({ headsetMap: { ...effects.headsetMap, [row.key]: e.target.value as HeadsetAction } })
                }
              >
                {HEADSET_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </VibeSelect>
            </div>
          ))}
          <div className="flex items-center justify-between py-2.5">
            <span className="text-[13px] font-medium text-[var(--ink-primary)]">Swap BT Prev / Next Buttons</span>
            <VibeToggle
              checked={effects.headsetMap.btSwap}
              onChange={(v) => setEffects({ headsetMap: { ...effects.headsetMap, btSwap: v } })}
              label="Swap Bluetooth previous and next buttons"
            />
          </div>
        </div>

        {/* Tasker / MacroDroid Intents */}
        <div className="paper-card flex flex-col gap-2.5 rounded-[20px] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Tasker / MacroDroid Intents</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                taskerHasToken
                  ? 'bg-[var(--success-soft)] text-[var(--success)]'
                  : taskerRequireAll
                    ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
                    : 'bg-[var(--warning-soft)] text-[var(--warning)]'
              }`}
            >
              {taskerHasToken ? 'Token Locked' : taskerRequireAll ? 'Blocked' : 'Open'}
            </span>
          </div>
          {isAndroidNative() && (
            <div className="flex flex-col gap-2 rounded-[14px] bg-[var(--surface-sunken)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-[var(--ink-primary)]">Require token for all actions</span>
                <VibeToggle
                  checked={taskerRequireAll}
                  label="Require token for all Tasker actions"
                  onChange={async (v) => {
                    try {
                      const { VibeTools } = await import('../../adapters/capacitor-native-adapter.ts');
                      const res = await VibeTools.setTaskerSecurity({ requireTokenForAll: v });
                      if (res?.ok) {
                        setTaskerRequireAll(v);
                        showToast(v ? 'All Tasker actions require token' : 'Non-exit Tasker actions open');
                      } else {
                        showToast('Could not update Tasker security');
                      }
                    } catch {
                      showToast('Could not update Tasker security');
                    }
                  }}
                />
              </div>
              <div className="flex gap-1.5">
                <input
                  type="password"
                  aria-label="Tasker security token"
                  value={taskerTokenInput}
                  onChange={(e) => setTaskerTokenInput(e.target.value)}
                  placeholder={taskerHasToken ? 'Enter new token to rotate' : 'Set Tasker token extra'}
                  className="h-11 min-w-0 flex-1 rounded-full bg-[var(--surface-elevated)] px-3.5 text-[12px] text-[var(--ink-primary)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const { VibeTools } = await import('../../adapters/capacitor-native-adapter.ts');
                      const res = await VibeTools.setTaskerSecurity({ token: taskerTokenInput });
                      if (res?.ok) {
                        const has = taskerTokenInput.trim().length > 0;
                        setTaskerHasToken(has);
                        setTaskerTokenInput('');
                        showToast(has ? 'Tasker token saved' : 'Tasker token cleared');
                      } else {
                        showToast('Could not save Tasker token');
                      }
                    } catch {
                      showToast('Could not save Tasker token');
                    }
                  }}
                  className="h-11 rounded-full bg-[var(--accent)] px-3.5 text-[11.5px] font-semibold text-[var(--accent-ink)]"
                >
                  Save
                </button>
              </div>
            </div>
          )}
          <p className="text-[11.5px] text-[var(--ink-secondary)]">
            Target service: <span className="font-mono-num">com.vibeaudio.app/.Media3AudioService</span> (Android 8+: send as foreground service when app is idle). Pass string extra <span className="font-mono-num font-semibold text-[var(--ink-primary)]">token</span> matching your configured Tasker token.
          </p>
          <div className="mt-1 flex flex-col gap-1.5">
            {TASKER_INTENTS.map((act) => (
              <button
                key={act}
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(act);
                    showToast('Copied intent action');
                  } catch {
                    showToast('Clipboard unavailable');
                  }
                }}
                className="flex min-h-[44px] items-center justify-between rounded-[12px] bg-[var(--surface-sunken)] px-3 py-1.5 text-left"
              >
                <span className="font-mono-num truncate text-[11px] text-[var(--ink-primary)]">{act}</span>
                <Copy className="ml-2 h-3.5 w-3.5 shrink-0 text-[var(--ink-tertiary)]" />
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const handleExportXml = async (kind: 'bookmarks' | 'characters') => {
    if (!currentBook) return;
    try {
      const xml = await exportSabpXmlForBook(currentBook.bookId, kind);
      const blob = new Blob([xml], { type: 'application/xml' });
      const res = await downloadBlob(blob, `${kind}.sabp.xml`);
      showToast(res.ok ? `Exported ${kind}.sabp.xml` : res.reason || 'Could not export SABP XML');
    } catch {
      showToast('Could not export SABP XML');
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="paper-card flex flex-col gap-3 rounded-[20px] p-4">
        <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Portable JSON Backup (All Books)</p>
        <input
          ref={jsonRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) {
              try {
                if (f.size > 10 * 1024 * 1024) {
                  showToast('Backup file exceeds 10 MB safety limit');
                  return;
                }
                const parsed: unknown = JSON.parse(await f.text());
                if (!isValidBackupShape(parsed)) {
                  showToast('Invalid JSON backup structure');
                  return;
                }
                setBackupPreview({ payload: parsed, fileName: f.name });
              } catch {
                showToast('Invalid JSON backup');
              }
            }
            e.target.value = '';
          }}
        />
        {backupPreview && (
          <BackupPreviewCard
            payload={backupPreview.payload}
            fileName={backupPreview.fileName}
            onCancel={() => setBackupPreview(null)}
            onConfirm={async (mode) => {
              try {
                await restorePortableBackup(backupPreview.payload, mode);
                await reloadFromDb();
                setBackupPreview(null);
                showToast(mode === 'replace' ? 'Backup restored (replaced local data)' : 'Backup restored & merged');
              } catch {
                showToast('Could not restore backup');
              }
            }}
          />
        )}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const payload = await buildPortableBackup();
                const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
                const res = await downloadBlob(blob, `vibeaudio-backup-${todayIso()}.json`);
                showToast(res.ok ? 'Exported JSON backup' : res.reason || 'Could not export JSON backup');
              } catch {
                showToast('Could not export JSON backup');
              }
            }}
            className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] text-[12.5px] font-semibold text-[var(--accent-ink)]"
          >
            <Download className="h-4 w-4 shrink-0" /> Export JSON
          </button>
          <button
            type="button"
            onClick={() => jsonRef.current?.click()}
            className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-sunken)] text-[12.5px] font-semibold text-[var(--ink-primary)]"
          >
            <Upload className="h-4 w-4 shrink-0" /> Import JSON
          </button>
        </div>
      </div>

      {/* USB / External Drive Incremental SAF Backup */}
      <div className="paper-card flex flex-col gap-3 rounded-[20px] p-4">
        <p className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink-primary)]">
          <HardDrive className="h-4 w-4 text-[var(--accent)]" /> USB / External Drive Backup
        </p>
        <p className="text-[11.5px] text-[var(--ink-secondary)]">
          Incrementally mirrors your local library + scrubbed backup JSON. Unchanged files are skipped automatically.
        </p>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={async () => {
              const p = await pickSafDir();
              if (p?.uri) setUsbSrcUri(p.uri);
            }}
            className="flex min-h-[44px] items-center justify-between rounded-[12px] bg-[var(--surface-sunken)] px-3 text-[12px]"
          >
            <span className="truncate text-[var(--ink-primary)]">
              Source: {safFolders.find((f) => f.uri === usbSrcUri)?.label || (usbSrcUri ? 'Selected folder' : 'Pick library folder')}
            </span>
            <span className="font-semibold text-[var(--accent)]">Pick</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const p = await pickSafDir();
              if (p?.uri) {
                setUsbDstUri(p.uri);
                setUsbDstLabel(p.label || 'Backup Drive');
              }
            }}
            className="flex min-h-[44px] items-center justify-between rounded-[12px] bg-[var(--surface-sunken)] px-3 text-[12px]"
          >
            <span className="truncate text-[var(--ink-primary)]">
              Destination: {usbDstLabel || 'Pick USB / target folder'}
            </span>
            <span className="font-semibold text-[var(--accent)]">Pick</span>
          </button>
        </div>

        {usbProg && (
          <p className="font-mono-num text-[11px] text-[var(--ink-secondary)]">
            {usbProg.copied} copied · {usbProg.skipped} skipped · {fmtMb(usbProg.copiedBytes)}
          </p>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            disabled={!vibeToolsAdapter.supported || !usbSrcUri || !usbDstUri || usbRunning}
            onClick={async () => {
              setUsbRunning(true);
              setUsbProg(null);
              let started = false;
              try {
                const payload = await buildPortableBackup();
                const res = await vibeToolsAdapter.runUsbBackup({
                  rootUri: usbSrcUri,
                  targetUri: usbDstUri,
                  backupJson: JSON.stringify(payload, null, 2)
                });
                if (res.ok) {
                  started = true;
                } else {
                  showToast(res.reason || 'Backup could not start');
                }
              } catch (e) {
                showToast(e instanceof Error ? e.message : 'USB backup failed to start');
              } finally {
                if (!started) setUsbRunning(false);
              }
            }}
            className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] text-[12.5px] font-semibold text-[var(--accent-ink)] disabled:bg-[var(--surface-sunken)] disabled:text-[var(--ink-tertiary)]"
          >
            {usbRunning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {usbRunning ? 'Backing up…' : 'Run Incremental Backup'}
          </button>
          {usbRunning && (
            <button
              type="button"
              onClick={() => vibeToolsAdapter.cancelUsbBackup()}
              className="h-11 rounded-full bg-[var(--danger-soft)] px-4 text-[12px] font-semibold text-[var(--danger)]"
            >
              Stop
            </button>
          )}
        </div>
      </div>

      <div className="paper-card flex flex-col gap-3 rounded-[20px] p-4">
        <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">SABP XML Migration (*.sabp.xml)</p>
        <input
          ref={xmlRef}
          type="file"
          accept=".xml,text/xml"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f && currentBook) {
              try {
                const xml = await f.text();
                const kind = isCharactersSabpXml(xml) ? 'characters' : 'bookmarks';
                const count = await importSabpXmlForBook(currentBook.bookId, kind, xml);
                showToast(
                  count > 0 ? `Imported ${count} ${kind} into "${currentBook.title}"` : 'No valid entries found in XML'
                );
              } catch {
                showToast('Could not read XML file');
              }
            }
            e.target.value = '';
          }}
        />
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!currentBook}
            onClick={() => handleExportXml('bookmarks')}
            className="inline-flex h-11 items-center justify-center gap-1 rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)] disabled:opacity-40"
          >
            <FileDown className="h-3.5 w-3.5 shrink-0" /> Bookmarks XML
          </button>
          <button
            type="button"
            disabled={!currentBook}
            onClick={() => handleExportXml('characters')}
            className="inline-flex h-11 items-center justify-center gap-1 rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)] disabled:opacity-40"
          >
            <FileDown className="h-3.5 w-3.5 shrink-0" /> Characters XML
          </button>
        </div>
        <button
          type="button"
          disabled={!currentBook}
          onClick={() => xmlRef.current?.click()}
          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--accent-soft)] text-[12px] font-semibold text-[var(--accent)] disabled:opacity-40"
        >
          <Upload className="h-3.5 w-3.5 shrink-0" /> Import *.sabp.xml
        </button>
      </div>
    </div>
  );
}

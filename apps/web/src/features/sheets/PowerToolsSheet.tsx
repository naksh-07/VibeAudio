import { useRef } from 'react';
import type { BackupPayload, HeadsetAction } from '@vibeaudio/core';
import { Copy, Download, FileDown, Upload } from 'lucide-react';
import { isAndroidNative } from '../../adapters/capacitor-native-adapter.ts';
import { buildPortableBackup, restorePortableBackup } from '../../adapters/sync-client.ts';
import { VibeToggle } from '../../components/StudioControls.tsx';
import { VibeSelect } from '../../components/VibeSelect.tsx';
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

export function PowerToolsSheet({ mode }: { mode: 'opus' | 'integrations' | 'backup' }) {
  const {
    effects,
    currentBook,
    setEffects,
    exportSabpXmlForBook,
    importSabpXmlForBook,
    reloadFromDb,
    showToast
  } = useVibeStore();
  const jsonRef = useRef<HTMLInputElement>(null);
  const xmlRef = useRef<HTMLInputElement>(null);

  if (mode === 'opus') {
    return (
      <div className="flex flex-col gap-3">
        <div className="paper-card rounded-[20px] p-4">
          <p className="font-display text-[20px] font-semibold text-[var(--ink-primary)]">MP3 → Opus Storage Saver</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
            Batch-convert large MP3 audiobooks down to crisp 32 kbps Opus with battery protection and embedded cover preservation. Coming in a future update.
          </p>
        </div>
      </div>
    );
  }

  if (mode === 'integrations') {
    return (
      <div className="flex flex-col gap-4">
        {!isAndroidNative() && (
          <div className="rounded-[16px] bg-[var(--accent-soft)] p-3 text-[12px] text-[var(--ink-primary)]">
            Headset multi-press, Tasker intents, and Android Auto run natively inside the Android app.
          </div>
        )}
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

        <div className="paper-card flex flex-col gap-2 rounded-[20px] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Tasker / MacroDroid Intents</span>
            <span className="rounded-full bg-[var(--success-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--success)]">
              Active
            </span>
          </div>
          <p className="text-[11.5px] text-[var(--ink-secondary)]">
            Target service: <span className="font-mono-num">com.vibeaudio.app/.Media3AudioService</span>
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
                className="flex min-h-[38px] items-center justify-between rounded-[12px] bg-[var(--surface-sunken)] px-3 py-1.5 text-left"
              >
                <span className="font-mono-num truncate text-[11px] text-[var(--ink-primary)]">{act}</span>
                <Copy className="ml-2 h-3.5 w-3.5 shrink-0 text-[var(--ink-tertiary)]" />
              </button>
            ))}
          </div>
        </div>

        <div className="paper-card rounded-[20px] p-4 text-[12.5px] text-[var(--ink-secondary)]">
          <p className="font-semibold text-[var(--ink-primary)]">Android Auto &amp; Self-Hosted Servers</p>
          <p className="mt-1">
            <strong>Android Auto:</strong> Browse Started, New &amp; Finished shelves + voice search directly on your car display.
          </p>
          <p className="mt-1">
            <strong>Audiobookshelf / OPDS / WebDAV:</strong> Coming in a future update.
          </p>
        </div>
      </div>
    );
  }

  const handleExportXml = async (kind: 'bookmarks' | 'characters') => {
    if (!currentBook) return;
    const xml = await exportSabpXmlForBook(currentBook.bookId, kind);
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${kind}.sabp.xml`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${kind}.sabp.xml`);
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
                await restorePortableBackup(JSON.parse(await f.text()) as BackupPayload);
                await reloadFromDb();
                showToast('Backup restored');
              } catch {
                showToast('Invalid JSON backup');
              }
            }
            e.target.value = '';
          }}
        />
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={async () => {
              const payload = await buildPortableBackup();
              const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `vibeaudio-backup-${new Date().toISOString().slice(0, 10)}.json`;
              a.click();
              URL.revokeObjectURL(url);
              showToast('Exported JSON backup');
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
                const kind = xml.includes('<character') ? 'characters' : 'bookmarks';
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
            className="inline-flex h-10 items-center justify-center gap-1 rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)] disabled:opacity-40"
          >
            <FileDown className="h-3.5 w-3.5 shrink-0" /> Bookmarks XML
          </button>
          <button
            type="button"
            disabled={!currentBook}
            onClick={() => handleExportXml('characters')}
            className="inline-flex h-10 items-center justify-center gap-1 rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)] disabled:opacity-40"
          >
            <FileDown className="h-3.5 w-3.5 shrink-0" /> Characters XML
          </button>
        </div>
        <button
          type="button"
          disabled={!currentBook}
          onClick={() => xmlRef.current?.click()}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--accent-soft)] text-[12px] font-semibold text-[var(--accent)] disabled:opacity-40"
        >
          <Upload className="h-3.5 w-3.5 shrink-0" /> Import *.sabp.xml
        </button>
        <p className="text-[11.5px] text-[var(--ink-tertiary)]">
          USB drive incremental backup is planned for a future update.
        </p>
      </div>
    </div>
  );
}

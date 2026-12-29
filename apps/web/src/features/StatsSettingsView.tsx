import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDurationCompact, type BackupPayload, type ThemePreference } from '@vibeaudio/core';
import {
  ChevronRight,
  Cloud,
  Cpu,
  Download,
  FolderPlus,
  HardDrive,
  Headphones,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Upload,
  Wrench
} from 'lucide-react';
import { VibeToggle } from '../components/StudioControls.tsx';
import { isAndroidNative } from '../adapters/capacitor-native-adapter.ts';
import {
  buildPortableBackup,
  DEFAULT_SYNC_API_URL,
  getSyncConfig,
  restorePortableBackup,
  saveSyncConfig,
  verifySyncPasskey
} from '../adapters/sync-client.ts';
import { useVibeStore } from '../stores/useVibeStore.ts';

export function StatsSettingsView() {
  const progressMap = useVibeStore((s) => s.progressMap);
  const sessions = useVibeStore((s) => s.sessions);
  const safFolders = useVibeStore((s) => s.safFolders);
  const localBooks = useVibeStore((s) => s.localBooks);
  const themePreference = useVibeStore((s) => s.themePreference);
  const blurEnabled = useVibeStore((s) => s.blurEnabled);
  const lockPortrait = useVibeStore((s) => s.lockPortrait);
  const autoDeleteFinished = useVibeStore((s) => s.autoDeleteFinished);
  const cacheCapGb = useVibeStore((s) => s.cacheCapGb);
  const syncStatus = useVibeStore((s) => s.syncStatus);
  const setTheme = useVibeStore((s) => s.setTheme);
  const setBlurEnabled = useVibeStore((s) => s.setBlurEnabled);
  const setLockPortrait = useVibeStore((s) => s.setLockPortrait);
  const setStoragePrefs = useVibeStore((s) => s.setStoragePrefs);
  const reloadFromDb = useVibeStore((s) => s.reloadFromDb);
  const pickAndScanSafFolder = useVibeStore((s) => s.pickAndScanSafFolder);
  const rescanSafFolders = useVibeStore((s) => s.rescanSafFolders);
  const createNoMediaInRoots = useVibeStore((s) => s.createNoMediaInRoots);
  const openSheet = useVibeStore((s) => s.openSheet);
  const syncWithCloud = useVibeStore((s) => s.syncWithCloud);
  const showToast = useVibeStore((s) => s.showToast);

  const [passkey, setPasskey] = useState('');
  const [apiUrl, setApiUrl] = useState(DEFAULT_SYNC_API_URL);
  const [verifying, setVerifying] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getSyncConfig()
      .then((cfg) => {
        setApiUrl(cfg.apiUrl || DEFAULT_SYNC_API_URL);
        setPasskey(cfg.passkey || '');
      })
      .catch(() => {});
  }, []);

  const progressValues = Object.values(progressMap);
  const startedCount = progressValues.filter((p) => p.status === 'started').length;
  const finishedCount = progressValues.filter((p) => p.status === 'finished').length;
  const totalListenedMs = sessions.reduce((acc, s) => acc + s.listenedMs, 0);
  const totalSavedMs = sessions.reduce((acc, s) => acc + (s.savedBySpeedMs ?? 0) + (s.savedBySilenceMs ?? 0), 0);

  const weeklyBars = useMemo(() => {
    const out: Array<{ label: string; minutes: number }> = [];
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = d.toLocaleDateString(undefined, { weekday: 'narrow' });
      const totalMs = sessions.filter((s) => s.dayIso === iso).reduce((acc, s) => acc + s.listenedMs, 0);
      out.push({ label, minutes: Math.round(totalMs / 60000) });
    }
    return out;
  }, [sessions]);

  // 35-day tactile listening heatmap
  const heatmapDays = useMemo(() => {
    const out: Array<{ iso: string; minutes: number }> = [];
    for (let i = 34; i >= 0; i -= 1) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const min = Math.round(sessions.filter((s) => s.dayIso === iso).reduce((acc, s) => acc + s.listenedMs, 0) / 60000);
      out.push({ iso, minutes: min });
    }
    return out;
  }, [sessions]);

  const maxMin = Math.max(15, ...weeklyBars.map((b) => b.minutes));

  const handlePair = async () => {
    setVerifying(true);
    const ok = await verifySyncPasskey(apiUrl, passkey);
    setVerifying(false);
    if (!ok) {
      showToast('Invalid passkey or unreachable sync API');
      return;
    }
    await saveSyncConfig({ apiUrl, passkey });
    await syncWithCloud();
    showToast('Cloudflare D1 sync paired!');
  };

  const handleExport = async () => {
    const payload = await buildPortableBackup();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vibeaudio-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup JSON exported');
  };

  const handleImport = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as BackupPayload;
      await restorePortableBackup(parsed);
      await reloadFromDb();
      showToast('Backup restored');
    } catch {
      showToast('Invalid backup JSON file');
    }
  };

  return (
    <div
      className="mx-auto flex w-full max-w-[520px] flex-col gap-5 px-4 pt-3"
      style={{ paddingBottom: 'calc(196px + var(--safe-bottom))' }}
    >
      <header className="pt-[var(--safe-top)]">
        <p className="text-[10px] font-bold tracking-[0.18em] text-[var(--ink-tertiary)] uppercase">
          Stats & Preferences
        </p>
        <h1 className="font-display mt-0.5 text-[32px] leading-none font-semibold text-[var(--ink-primary)]">
          You<span className="text-[var(--accent)]">.</span>
        </h1>
      </header>

      {/* Hero Metrics Row */}
      <section className="paper-card grid grid-cols-3 gap-2 rounded-[22px] p-4 text-center">
        <div>
          <p className="font-mono-num text-[20px] font-semibold text-[var(--ink-primary)]">
            {formatDurationCompact(totalListenedMs)}
          </p>
          <p className="text-[10.5px] font-medium text-[var(--ink-secondary)]">Listened</p>
        </div>
        <div>
          <p className="font-mono-num text-[20px] font-semibold text-[var(--accent)]">
            {formatDurationCompact(totalSavedMs)}
          </p>
          <p className="text-[10.5px] font-medium text-[var(--ink-secondary)]">Time Saved</p>
        </div>
        <div>
          <p className="font-mono-num text-[20px] font-semibold text-[var(--success)]">
            {finishedCount}/{startedCount + finishedCount}
          </p>
          <p className="text-[10.5px] font-medium text-[var(--ink-secondary)]">Finished</p>
        </div>
      </section>

      {/* Weekly Bars + 35-Day Heatmap */}
      <section className="paper-card flex flex-col gap-4 rounded-[22px] p-4">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Listening Cadence</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--success-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--success)]">
            <ShieldCheck className="h-3 w-3" /> Local Only
          </span>
        </div>

        <div className="flex h-[84px] items-end justify-between gap-2 px-1">
          {weeklyBars.map((b, i) => (
            <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
              <div className="flex h-[64px] w-full items-end">
                <div
                  className="w-full rounded-t-[6px] bg-[var(--accent)]/85 transition-[height]"
                  style={{ height: `${Math.max(5, Math.round((b.minutes / maxMin) * 100))}%` }}
                />
              </div>
              <span className="font-mono-num text-[10px] font-medium text-[var(--ink-tertiary)]">{b.label}</span>
            </div>
          ))}
        </div>

        <div className="border-t border-[var(--hairline)] pt-3">
          <p className="mb-2 text-[10.5px] font-semibold text-[var(--ink-tertiary)] uppercase tracking-wider">
            Last 35 Days Heatmap
          </p>
          <div className="grid grid-cols-7 gap-1.5">
            {heatmapDays.map((d) => {
              const alpha = d.minutes === 0 ? 0.1 : Math.min(1, 0.25 + d.minutes / 60);
              return (
                <div
                  key={d.iso}
                  title={`${d.iso}: ${d.minutes} min`}
                  className="h-5 rounded-[6px]"
                  style={{
                    backgroundColor: d.minutes === 0 ? 'var(--surface-sunken)' : 'var(--accent)',
                    opacity: d.minutes === 0 ? 1 : alpha
                  }}
                />
              );
            })}
          </div>
        </div>
      </section>

      {/* Appearance & OLED Battery Mode */}
      <section className="paper-card flex flex-col gap-3 rounded-[22px] p-4">
        <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Appearance</span>
        <div className="flex rounded-full bg-[var(--surface-sunken)] p-1">
          {(
            [
              { id: 'system', label: 'Auto' },
              { id: 'light', label: 'Paper' },
              { id: 'dark', label: 'Charcoal' },
              { id: 'amoled', label: 'AMOLED' }
            ] as Array<{ id: ThemePreference; label: string }>
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTheme(opt.id)}
              className={`h-8 flex-1 rounded-full text-[11.5px] font-semibold transition ${
                themePreference === opt.id
                  ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                  : 'text-[var(--ink-secondary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between border-t border-[var(--hairline)] pt-3">
          <div>
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Liquid Glass Blur</p>
            <p className="text-[11px] text-[var(--ink-secondary)]">Turn off to save battery on OLED screens</p>
          </div>
          <VibeToggle checked={blurEnabled} onChange={setBlurEnabled} label="Toggle liquid glass blur" />
        </div>
        <div className="flex items-center justify-between border-t border-[var(--hairline)] pt-3">
          <div>
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Lock Portrait Orientation</p>
            <p className="text-[11px] text-[var(--ink-secondary)]">Prevent accidental rotation in bed</p>
          </div>
          <VibeToggle checked={lockPortrait} onChange={setLockPortrait} label="Lock portrait orientation" />
        </div>
      </section>

      {/* On-Device Storage & SAF Folders */}
      <section className="paper-card flex flex-col gap-3 rounded-[22px] p-4">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--ink-primary)]">
            <HardDrive className="h-4 w-4 text-[var(--accent)]" /> Local SAF Storage
          </span>
          <div className="flex gap-1.5">
            {isAndroidNative() && (
              <button
                type="button"
                onClick={() => rescanSafFolders()}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-secondary)]"
                aria-label="Rescan local folders"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => pickAndScanSafFolder()}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent)] px-3 text-[11.5px] font-semibold text-[var(--accent-ink)]"
            >
              <FolderPlus className="h-3.5 w-3.5" /> Add
            </button>
          </div>
        </div>
        <p className="font-mono-num text-[11px] text-[var(--ink-tertiary)]">
          {safFolders.length} mounted folder{safFolders.length === 1 ? '' : 's'} · {localBooks.length} local books
        </p>
        <div className="flex items-center justify-between border-t border-[var(--hairline)] pt-2.5">
          <span className="text-[12.5px] font-medium text-[var(--ink-primary)]">Auto-delete finished chapters</span>
          <VibeToggle
            checked={autoDeleteFinished}
            onChange={(v) => setStoragePrefs({ autoDeleteFinished: v })}
            label="Toggle auto-delete finished"
          />
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[12.5px] font-medium text-[var(--ink-secondary)]">Offline cache cap</span>
          <div className="flex gap-1">
            {[1, 2, 4, 8].map((gb) => (
              <button
                key={gb}
                type="button"
                onClick={() => setStoragePrefs({ cacheCapGb: gb })}
                className={`font-mono-num h-7 rounded-full px-2.5 text-[11px] font-semibold ${
                  cacheCapGb === gb
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                }`}
              >
                {gb}G
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={() => createNoMediaInRoots()}
          className="h-9 rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)]"
        >
          Create .nomedia in Root Folders (Hide from Gallery)
        </button>
      </section>

      {/* Power Hub Rows */}
      <section className="paper-card flex flex-col divide-y divide-[var(--hairline)] rounded-[22px] px-4">
        <button
          type="button"
          onClick={() => openSheet('models')}
          className="flex min-h-[56px] items-center justify-between text-left"
        >
          <span className="flex items-center gap-3">
            <Cpu className="h-4.5 w-4.5 text-[var(--accent)]" />
            <span>
              <span className="block text-[14px] font-semibold text-[var(--ink-primary)]">AI Model Pack Manager</span>
              <span className="block text-[11px] text-[var(--ink-secondary)]">Hindi, English &amp; Hinglish offline speech packs</span>
            </span>
          </span>
          <ChevronRight className="h-4 w-4 text-[var(--ink-tertiary)]" />
        </button>
        <button
          type="button"
          onClick={() => openSheet('integrations')}
          className="flex min-h-[56px] items-center justify-between text-left"
        >
          <span className="flex items-center gap-3">
            <Headphones className="h-4.5 w-4.5 text-[var(--accent)]" />
            <span>
              <span className="block text-[14px] font-semibold text-[var(--ink-primary)]">Headset, Tasker & Android Auto</span>
              <span className="block text-[11px] text-[var(--ink-secondary)]">2×/3×/4× multi-press · 14 intents · Auto browse tree</span>
            </span>
          </span>
          <ChevronRight className="h-4 w-4 text-[var(--ink-tertiary)]" />
        </button>
        <button
          type="button"
          onClick={() => openSheet('opus')}
          className="flex min-h-[56px] items-center justify-between text-left"
        >
          <span className="flex items-center gap-3">
            <Wrench className="h-4.5 w-4.5 text-[var(--accent)]" />
            <span>
              <span className="block text-[14px] font-semibold text-[var(--ink-primary)]">MP3 → Opus 32k Converter</span>
              <span className="block text-[11px] text-[var(--ink-secondary)]">Batch shrink audiobooks with libopus 32k</span>
            </span>
          </span>
          <ChevronRight className="h-4 w-4 text-[var(--ink-tertiary)]" />
        </button>
        <button
          type="button"
          onClick={() => openSheet('backup')}
          className="flex min-h-[56px] items-center justify-between text-left"
        >
          <span className="flex items-center gap-3">
            <Download className="h-4.5 w-4.5 text-[var(--accent)]" />
            <span>
              <span className="block text-[14px] font-semibold text-[var(--ink-primary)]">SABP XML & Backup Hub</span>
              <span className="block text-[11px] text-[var(--ink-secondary)]">Import/export bookmarks.sabp.xml & characters.sabp.xml</span>
            </span>
          </span>
          <ChevronRight className="h-4 w-4 text-[var(--ink-tertiary)]" />
        </button>
      </section>

      {/* Optional Cloudflare D1 Sync */}
      <section className="paper-card flex flex-col gap-3 rounded-[22px] p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cloud className="h-4.5 w-4.5 text-[var(--accent)]" />
            <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Optional Sync (D1)</span>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${
              syncStatus === 'synced'
                ? 'bg-[var(--success-soft)] text-[var(--success)]'
                : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
            }`}
          >
            {syncStatus}
          </span>
        </div>
        <div className="flex gap-2">
          <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full bg-[var(--surface-sunken)] px-3">
            <KeyRound className="h-3.5 w-3.5 text-[var(--ink-tertiary)]" />
            <input
              type="password"
              value={passkey}
              onChange={(e) => setPasskey(e.target.value)}
              placeholder="Paste sync passkey (optional)..."
              className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ink-primary)] focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={verifying || !passkey.trim()}
            onClick={handlePair}
            className="h-10 shrink-0 rounded-full bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-[var(--accent-ink)] disabled:opacity-40"
          >
            {verifying ? '...' : 'Pair'}
          </button>
        </div>
        <input
          ref={importRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImport(f);
            e.target.value = '';
          }}
        />
        <div className="grid grid-cols-2 gap-2 border-t border-[var(--hairline)] pt-3">
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)]"
          >
            <Download className="h-3.5 w-3.5" /> Export JSON
          </button>
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-sunken)] text-[12px] font-semibold text-[var(--ink-primary)]"
          >
            <Upload className="h-3.5 w-3.5" /> Import JSON
          </button>
        </div>
      </section>
    </div>
  );
}

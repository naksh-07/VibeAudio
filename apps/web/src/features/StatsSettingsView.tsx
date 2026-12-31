import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDurationCompact, type BackupPayload, type ThemePreference } from '@vibeaudio/core';
import {
  Archive,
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
import { BackupPreviewCard, isValidBackupShape } from '../components/BackupPreviewCard.tsx';
import { VibeToggle } from '../components/StudioControls.tsx';
import { isAndroidNative, VibeDownloader } from '../adapters/capacitor-native-adapter.ts';
import {
  buildPortableBackup,
  DEFAULT_SYNC_API_URL,
  getSyncConfig,
  isValidHttpsOriginUrl,
  restorePortableBackup,
  saveSyncConfig,
  verifySyncPasskey
} from '../adapters/sync-client.ts';
import { todayIso } from '../adapters/local-db.ts';
import { downloadBlob } from '../domain/download-blob.ts';
import { useVibeStore } from '../stores/useVibeStore.ts';

function SyncBadge({ status }: { status: 'local' | 'pending' | 'synced' | 'error' }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
        status === 'synced'
          ? 'bg-[var(--success-soft)] text-[var(--success)]'
          : status === 'error'
            ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
            : status === 'pending'
              ? 'bg-[var(--warning-soft)] text-[var(--warning)]'
              : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
      }`}
    >
      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
      {status === 'synced'
        ? 'Synced'
        : status === 'pending'
          ? 'Pending'
          : status === 'error'
            ? 'Sync Error'
            : 'Local Only'}
    </span>
  );
}

export function StatsSettingsView() {
  const progressMap = useVibeStore((s) => s.progressMap);
  const sessions = useVibeStore((s) => s.sessions);
  const safFolders = useVibeStore((s) => s.safFolders);
  const localBooks = useVibeStore((s) => s.localBooks);
  const offlineMap = useVibeStore((s) => s.offlineMap);
  const themePreference = useVibeStore((s) => s.themePreference);
  const lockPortrait = useVibeStore((s) => s.lockPortrait);
  const blurEnabled = useVibeStore((s) => s.blurEnabled);
  const autoDeleteFinished = useVibeStore((s) => s.autoDeleteFinished);
  const cacheCapGb = useVibeStore((s) => s.cacheCapGb);
  const syncStatus = useVibeStore((s) => s.syncStatus);
  const setTheme = useVibeStore((s) => s.setTheme);
  const setLockPortrait = useVibeStore((s) => s.setLockPortrait);
  const setBlurEnabled = useVibeStore((s) => s.setBlurEnabled);
  const setStoragePrefs = useVibeStore((s) => s.setStoragePrefs);
  const reloadFromDb = useVibeStore((s) => s.reloadFromDb);
  const pickAndScanSafFolder = useVibeStore((s) => s.pickAndScanSafFolder);
  const rescanSafFolders = useVibeStore((s) => s.rescanSafFolders);
  const createNoMediaInRoots = useVibeStore((s) => s.createNoMediaInRoots);
  const openSheet = useVibeStore((s) => s.openSheet);
  const syncWithCloud = useVibeStore((s) => s.syncWithCloud);
  const showToast = useVibeStore((s) => s.showToast);

  const [passkey, setPasskey] = useState('');
  const [hasSavedPasskey, setHasSavedPasskey] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [apiUrl, setApiUrl] = useState(DEFAULT_SYNC_API_URL);
  const [verifying, setVerifying] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [restorePreview, setRestorePreview] = useState<{ payload: BackupPayload; fileName: string } | null>(null);
  const [selectedDay, setSelectedDay] = useState<{ iso: string; minutes: number } | null>(null);
  const [offlineStats, setOfflineStats] = useState<{ usedBytes: number; fileCount: number } | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const syncFormDirtyRef = useRef(false);

  const downloadedOfflineCount = useMemo(
    () => Object.values(offlineMap).filter((v) => v.status === 'downloaded').length,
    [offlineMap]
  );

  useEffect(() => {
    if (!isAndroidNative()) return;
    let alive = true;
    VibeDownloader.getStorageStats()
      .then((res) => { if (alive && typeof res?.usedBytes === 'number') setOfflineStats(res); })
      .catch(() => {});
    return () => { alive = false; };
  }, [localBooks.length, downloadedOfflineCount]);

  useEffect(() => {
    let mounted = true;
    getSyncConfig()
      .then((cfg) => {
        if (!mounted || syncFormDirtyRef.current) return;
        setApiUrl(cfg.apiUrl || DEFAULT_SYNC_API_URL);
        setPasskey(cfg.passkey || '');
        setHasSavedPasskey(Boolean(cfg.passkey?.trim()));
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const progressValues = Object.values(progressMap);
  const startedCount = progressValues.filter((p) => p.status === 'started').length;
  const finishedCount = progressValues.filter((p) => p.status === 'finished').length;
  const totalListenedMs = sessions.reduce((acc, s) => acc + s.listenedMs, 0);
  const totalSavedMs = sessions.reduce((acc, s) => acc + (s.savedBySpeedMs ?? 0) + (s.savedBySilenceMs ?? 0), 0);

  const sessionMinutesByDay = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of sessions) {
      map.set(s.dayIso, (map.get(s.dayIso) ?? 0) + s.listenedMs);
    }
    return map;
  }, [sessions]);

  const weeklyBars = useMemo(() => {
    const out: Array<{ iso: string; label: string; minutes: number }> = [];
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = d.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 3);
      out.push({ iso, label, minutes: Math.round((sessionMinutesByDay.get(iso) ?? 0) / 60000) });
    }
    return out;
  }, [sessionMinutesByDay]);

  // 35-day tactile listening heatmap
  const heatmapDays = useMemo(() => {
    const out: Array<{ iso: string; minutes: number }> = [];
    for (let i = 34; i >= 0; i -= 1) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      out.push({ iso, minutes: Math.round((sessionMinutesByDay.get(iso) ?? 0) / 60000) });
    }
    return out;
  }, [sessionMinutesByDay]);

  const maxMin = Math.max(15, ...weeklyBars.map((b) => b.minutes));

  const handlePair = async () => {
    if (!isValidHttpsOriginUrl(apiUrl)) {
      showToast('Sync API URL must be a public HTTPS URL');
      return;
    }
    setVerifying(true);
    try {
      const ok = await verifySyncPasskey(apiUrl, passkey);
      if (!ok) {
        showToast('Invalid passkey or unreachable sync API');
        return;
      }
      await saveSyncConfig({ apiUrl, passkey });
      setHasSavedPasskey(Boolean(passkey.trim()));
      syncFormDirtyRef.current = false;
      await syncWithCloud(true);
      showToast('Cloudflare D1 sync paired!');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to save sync settings');
    } finally {
      setVerifying(false);
    }
  };

  const handleDisconnect = async () => {
    try {
      await saveSyncConfig({ passkey: '' });
      setPasskey('');
      setHasSavedPasskey(false);
      setConfirmDisconnect(false);
      syncFormDirtyRef.current = false;
      await syncWithCloud(true);
      showToast('Cloud sync disconnected');
    } catch {
      showToast('Could not disconnect sync');
    }
  };

  const handleExport = async () => {
    try {
      const payload = await buildPortableBackup();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const res = await downloadBlob(blob, `vibeaudio-backup-${todayIso()}.json`);
      showToast(res.ok ? 'Backup JSON exported' : res.reason || 'Could not export backup JSON');
    } catch {
      showToast('Could not export backup JSON');
    }
  };

  const handleImport = async (file: File) => {
    try {
      if (file.size > 10 * 1024 * 1024) {
        showToast('Backup file exceeds 10 MB safety limit');
        return;
      }
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (!isValidBackupShape(parsed)) {
        showToast('Invalid backup JSON structure');
        return;
      }
      setRestorePreview({ payload: parsed, fileName: file.name });
    } catch {
      showToast('Invalid backup JSON file');
    }
  };

  return (
    <div
      className="mx-auto flex w-full max-w-[520px] flex-col gap-5 px-5 pt-3"
      style={{ paddingBottom: 'calc(196px + var(--safe-bottom))' }}
    >
      <header className="pt-[var(--safe-top)]">
        <p className="text-[11px] font-bold tracking-[0.16em] text-[var(--ink-tertiary)] uppercase">
          Stats &amp; Preferences
        </p>
        <h1 className="font-display mt-0.5 text-[32px] leading-none font-semibold text-[var(--ink-primary)]">
          You<span className="text-[var(--accent)]">.</span>
        </h1>
      </header>

      {/* Hero Metrics Row */}
      <section className="paper-card grid grid-cols-3 gap-2 rounded-[22px] p-4 text-center">
        <div className="min-w-0">
          <p className="font-mono-num whitespace-nowrap text-[clamp(16px,5vw,20px)] font-semibold text-[var(--ink-primary)]">
            {formatDurationCompact(totalListenedMs)}
          </p>
          <p className="text-[11px] font-medium text-[var(--ink-secondary)]">Listened</p>
        </div>
        <div className="min-w-0">
          <p className="font-mono-num whitespace-nowrap text-[clamp(16px,5vw,20px)] font-semibold text-[var(--accent)]">
            {formatDurationCompact(totalSavedMs)}
          </p>
          <p className="text-[11px] font-medium text-[var(--ink-secondary)]">Time Saved</p>
        </div>
        <div className="min-w-0">
          <p className="font-mono-num whitespace-nowrap text-[clamp(16px,5vw,20px)] font-semibold text-[var(--success)]">
            {finishedCount}/{startedCount + finishedCount}
          </p>
          <p className="text-[11px] font-medium text-[var(--ink-secondary)]">Finished</p>
        </div>
      </section>

      {/* Weekly Bars + 35-Day Heatmap */}
      <section className="paper-card flex flex-col gap-4 rounded-[22px] p-4">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Listening Cadence</span>
          <SyncBadge status={syncStatus} />
        </div>

        <div className="flex h-[104px] items-end justify-between gap-2 px-1">
          {weeklyBars.map((b) => {
            const isSel = selectedDay?.iso === b.iso;
            return (
              <button
                key={b.iso}
                type="button"
                onClick={() => setSelectedDay({ iso: b.iso, minutes: b.minutes })}
                aria-label={`${b.iso}: ${b.minutes} minutes listened`}
                className="flex min-h-[44px] flex-1 flex-col items-center justify-end gap-1 rounded-[8px] pb-0.5 transition active:scale-95"
              >
                <div className="flex h-[78px] w-full flex-col items-center justify-end gap-1">
                  {b.minutes > 0 && (
                    <span className="font-mono-num text-[11px] leading-none font-semibold text-[var(--ink-tertiary)]">
                      {b.minutes}m
                    </span>
                  )}
                  <div
                    className={`w-full transition-[height] ${
                      b.minutes === 0
                        ? 'h-[2px] rounded-full bg-[var(--rule-strong)]'
                        : `rounded-t-[6px] ${isSel ? 'bg-[var(--accent)]' : 'bg-[var(--accent)]/80'}`
                    }`}
                    style={
                      b.minutes === 0
                        ? undefined
                        : { height: `${Math.max(8, Math.round((b.minutes / maxMin) * 60))}px` }
                    }
                  />
                </div>
                <span className="font-mono-num text-[11px] font-medium text-[var(--ink-secondary)]">{b.label}</span>
              </button>
            );
          })}
        </div>

        <div className="border-t border-[var(--hairline)] pt-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold tracking-wider text-[var(--ink-tertiary)] uppercase">
              Last 35 Days
            </p>
            <span className="font-mono-num text-[11px] font-medium text-[var(--ink-secondary)]">
              {selectedDay ? `${selectedDay.iso}: ${selectedDay.minutes}m` : 'Tap a day'}
            </span>
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {heatmapDays.map((d) => {
              const alpha = d.minutes === 0 ? 1 : Math.min(1, 0.28 + d.minutes / 60);
              const isSelected = selectedDay?.iso === d.iso;
              return (
                <button
                  key={d.iso}
                  type="button"
                  onClick={() => setSelectedDay(d)}
                  aria-label={`${d.iso}: ${d.minutes} minutes listened`}
                  className={`relative h-9 overflow-hidden rounded-[8px] transition ${isSelected ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--surface-elevated)]' : ''}`}
                >
                  <span
                    aria-hidden="true"
                    className="block h-full w-full"
                    style={{
                      backgroundColor: d.minutes === 0 ? 'var(--surface-sunken)' : 'var(--accent)',
                      opacity: alpha
                    }}
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-end gap-1.5 text-[11px] text-[var(--ink-tertiary)]">
            <span>Less</span>
            {[0, 0.35, 0.65, 1].map((a, i) => (
              <span
                key={i}
                aria-hidden="true"
                className="h-2.5 w-2.5 rounded-[3px]"
                style={{ backgroundColor: a === 0 ? 'var(--surface-sunken)' : 'var(--accent)', opacity: a === 0 ? 1 : a }}
              />
            ))}
            <span>More</span>
          </div>
        </div>
      </section>

      {/* Appearance & OLED Battery Mode */}
      <section className="paper-card flex flex-col gap-3 rounded-[22px] p-4">
        <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Appearance</span>
        <div className="flex rounded-full bg-[var(--surface-sunken)] p-1" role="tablist" aria-label="Appearance theme">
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
              role="tab"
              aria-selected={themePreference === opt.id}
              onClick={() => setTheme(opt.id)}
              className={`min-h-[44px] flex-1 rounded-full text-[12px] font-semibold transition ${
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
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Lock Portrait Orientation</p>
            <p className="text-[11.5px] text-[var(--ink-secondary)]">Prevent accidental rotation in bed</p>
          </div>
          <VibeToggle checked={lockPortrait} onChange={setLockPortrait} label="Lock portrait orientation" />
        </div>
        <div className="flex items-center justify-between border-t border-[var(--hairline)] pt-3">
          <div>
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Ambient Glow &amp; Shadows</p>
            <p className="text-[11.5px] text-[var(--ink-secondary)]">Turn off for crisp low-power AMOLED</p>
          </div>
          <VibeToggle checked={blurEnabled} onChange={setBlurEnabled} label="Toggle ambient glow and shadows" />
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
                className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-secondary)]"
                aria-label="Rescan local folders"
              >
                <RefreshCw className="h-4 w-4 shrink-0" />
              </button>
            )}
            <button
              type="button"
              onClick={() => (isAndroidNative() ? pickAndScanSafFolder() : showToast('Open Library tab to import audio files on web'))}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-[12px] font-semibold text-[var(--accent-ink)]"
            >
              <FolderPlus className="h-4 w-4 shrink-0" /> Add
            </button>
          </div>
        </div>
        <p className="font-mono-num truncate text-[11px] text-[var(--ink-tertiary)]">
          {safFolders.length} folder{safFolders.length === 1 ? '' : 's'} · {localBooks.length} local
          {offlineStats
            ? ` · ${(offlineStats.usedBytes / (1024 * 1024)).toFixed(offlineStats.usedBytes >= 1024 * 1024 * 100 ? 0 : 1)} MB offline (${offlineStats.fileCount})`
            : ''}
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
          <span className="text-[12.5px] font-medium text-[var(--ink-secondary)]">Offline cache target</span>
          <div className="flex gap-1" role="tablist" aria-label="Offline cache limit">
            {[1, 2, 4, 8].map((gb) => (
              <button
                key={gb}
                type="button"
                role="tab"
                aria-selected={cacheCapGb === gb}
                onClick={() => setStoragePrefs({ cacheCapGb: gb })}
                className={`font-mono-num min-h-[44px] min-w-[44px] rounded-full px-3 text-[11px] font-semibold ${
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
        {isAndroidNative() && (
          <button
            type="button"
            disabled={safFolders.length === 0}
            onClick={() => createNoMediaInRoots()}
            className="min-h-[44px] rounded-full bg-[var(--surface-sunken)] px-4 py-2.5 text-[11.5px] leading-snug font-semibold text-[var(--ink-primary)] disabled:opacity-45"
          >
            Create .nomedia (Hide from Gallery)
          </button>
        )}
      </section>

      {/* Power Hub Rows */}
      <section className="paper-card flex flex-col divide-y divide-[var(--hairline)] rounded-[22px] px-4">
        <button
          type="button"
          onClick={() => openSheet('models')}
          className="flex min-h-[60px] items-center justify-between py-3 text-left"
        >
          <span className="flex items-center gap-3">
            <Cpu className="h-4.5 w-4.5 shrink-0 text-[var(--accent)]" />
            <span>
              <span className="block text-[14px] font-semibold text-[var(--ink-primary)]">AI Model Pack Manager</span>
              <span className="block text-[11px] text-[var(--ink-secondary)]">Hindi, English &amp; Hinglish offline speech packs</span>
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-[var(--ink-tertiary)]" />
        </button>
        <button
          type="button"
          onClick={() => openSheet('integrations')}
          className="flex min-h-[60px] items-center justify-between py-3 text-left"
        >
          <span className="flex items-center gap-3">
            <Headphones className="h-4.5 w-4.5 shrink-0 text-[var(--accent)]" />
            <span>
              <span className="block text-[14px] font-semibold text-[var(--ink-primary)]">Headset, Tasker &amp; Android Auto</span>
              <span className="block text-[11px] text-[var(--ink-secondary)]">Multi-press · 14 intents · Auto browse</span>
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-[var(--ink-tertiary)]" />
        </button>
        <button
          type="button"
          onClick={() => openSheet('opus')}
          className="flex min-h-[60px] items-center justify-between py-3 text-left"
        >
          <span className="flex items-center gap-3">
            <Wrench className="h-4.5 w-4.5 shrink-0 text-[var(--accent)]" />
            <span>
              <span className="block text-[14px] font-semibold text-[var(--ink-primary)]">MP3 → Opus Converter</span>
              <span className="block text-[11px] text-[var(--ink-secondary)]">Batch shrink audiobooks with 24–48 kbps libopus</span>
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-[var(--ink-tertiary)]" />
        </button>
        <button
          type="button"
          onClick={() => openSheet('backup')}
          className="flex min-h-[60px] items-center justify-between py-3 text-left"
        >
          <span className="flex items-center gap-3">
            <Archive className="h-4.5 w-4.5 shrink-0 text-[var(--accent)]" />
            <span>
              <span className="block text-[14px] font-semibold text-[var(--ink-primary)]">SABP XML &amp; Backup Hub</span>
              <span className="block text-[11.5px] text-[var(--ink-secondary)]">Export/import JSON &amp; *.sabp.xml sidecars</span>
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-[var(--ink-tertiary)]" />
        </button>
      </section>

      {/* Optional Cloud Sync */}
      <section className="paper-card flex flex-col gap-3 rounded-[22px] p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cloud className="h-4.5 w-4.5 shrink-0 text-[var(--accent)]" />
            <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Cloud Sync (Optional)</span>
          </div>
          <SyncBadge status={syncStatus} />
        </div>
        <input
          type="url"
          value={apiUrl}
          onChange={(e) => {
            syncFormDirtyRef.current = true;
            setApiUrl(e.target.value);
          }}
          aria-label="Sync server HTTPS URL"
          placeholder="https://your-sync-worker.workers.dev"
          className="h-11 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)]"
        />
        <div className="flex gap-2">
          <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-[var(--surface-sunken)] px-3.5">
            <KeyRound className="h-4 w-4 shrink-0 text-[var(--ink-tertiary)]" />
            <input
              type="password"
              aria-label="Sync passkey"
              value={passkey}
              onChange={(e) => {
                syncFormDirtyRef.current = true;
                setPasskey(e.target.value);
              }}
              placeholder="Paste sync passkey (optional)..."
              className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ink-primary)] focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={verifying || !passkey.trim()}
            onClick={handlePair}
            className="h-11 shrink-0 rounded-full bg-[var(--accent)] px-4 text-[13px] font-semibold text-[var(--accent-ink)] disabled:bg-[var(--surface-sunken)] disabled:text-[var(--ink-tertiary)]"
          >
            {verifying ? '...' : hasSavedPasskey ? 'Update' : 'Pair'}
          </button>
        </div>
        {hasSavedPasskey && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncingNow}
              onClick={async () => {
                setSyncingNow(true);
                try {
                  await syncWithCloud(true);
                  const latest = useVibeStore.getState().syncStatus;
                  showToast(
                    latest === 'synced'
                      ? 'Cloud sync complete'
                      : latest === 'error'
                        ? 'Sync failed — check passkey or network'
                        : latest === 'pending'
                          ? 'Changes queued for sync'
                          : 'Cloud sync paused'
                  );
                } finally {
                  setSyncingNow(false);
                }
              }}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 text-[12px] font-semibold text-[var(--accent)] disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${syncingNow ? 'animate-spin' : ''}`} />
              {syncingNow ? 'Syncing…' : 'Sync Now'}
            </button>
            {confirmDisconnect ? (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(false)}
                  className="min-h-[44px] rounded-full bg-[var(--surface-sunken)] px-3 text-[12px] font-semibold text-[var(--ink-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="min-h-[44px] rounded-full bg-[var(--danger)] px-3 text-[12px] font-semibold text-[var(--danger-ink)]"
                >
                  Confirm Disconnect
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDisconnect(true)}
                className="min-h-[44px] rounded-full bg-[var(--danger-soft)] px-3.5 text-[12px] font-semibold text-[var(--danger)]"
              >
                Disconnect
              </button>
            )}
          </div>
        )}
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
        {restorePreview && (
          <BackupPreviewCard
            payload={restorePreview.payload}
            fileName={restorePreview.fileName}
            onCancel={() => setRestorePreview(null)}
            onConfirm={async (mode) => {
              try {
                await restorePortableBackup(restorePreview.payload, mode);
                await reloadFromDb();
                setRestorePreview(null);
                showToast(mode === 'replace' ? 'Backup restored (replaced local data)' : 'Backup restored & merged');
              } catch {
                showToast('Could not restore backup JSON');
              }
            }}
          />
        )}
        <div className="grid grid-cols-2 gap-2 border-t border-[var(--hairline)] pt-3">
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-sunken)] text-[12.5px] font-semibold text-[var(--ink-primary)]"
          >
            <Download className="h-4 w-4 shrink-0" /> Export JSON
          </button>
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-sunken)] text-[12.5px] font-semibold text-[var(--ink-primary)]"
          >
            <Upload className="h-4 w-4 shrink-0" /> Import JSON
          </button>
        </div>
      </section>
    </div>
  );
}

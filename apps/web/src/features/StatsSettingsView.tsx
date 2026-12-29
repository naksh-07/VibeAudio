import { useEffect, useMemo, useRef, useState } from 'react';
import type { BackupPayload, ThemePreference } from '@vibeaudio/core';
import { Cloud, Download, KeyRound, Upload } from 'lucide-react';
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
  const {
    progressMap,
    sessions,
    themePreference,
    syncStatus,
    setTheme,
    syncWithCloud,
    showToast
  } = useVibeStore();

  const [passkey, setPasskey] = useState('');
  const [apiUrl, setApiUrl] = useState(DEFAULT_SYNC_API_URL);
  const [verifying, setVerifying] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getSyncConfig().then((cfg) => {
      setApiUrl(cfg.apiUrl || DEFAULT_SYNC_API_URL);
      setPasskey(cfg.passkey || '');
    }).catch(() => {});
  }, []);

  const progressValues = Object.values(progressMap);
  const startedCount = progressValues.filter((p) => p.status === 'started').length;
  const finishedCount = progressValues.filter((p) => p.status === 'finished').length;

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

  const totalWeeklyMin = weeklyBars.reduce((acc, b) => acc + b.minutes, 0);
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
      showToast('Backup restored — reloading state');
      window.location.reload();
    } catch {
      showToast('Invalid backup JSON file');
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-5 px-4 pt-3 pb-44">
      <header className="pt-[var(--safe-top)]">
        <h1 className="font-display text-[30px] leading-none font-semibold text-[var(--ink-primary)]">Stats & Settings</h1>
      </header>

      {/* Weekly listening chart */}
      <section className="paper-card flex flex-col gap-4 rounded-[22px] p-4">
        <div className="flex items-baseline justify-between">
          <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Last 7 Days</span>
          <span className="font-mono-num text-[14px] font-semibold text-[var(--accent)]">{totalWeeklyMin} min</span>
        </div>
        <div className="flex h-[108px] items-end justify-between gap-2 px-1">
          {weeklyBars.map((b, i) => (
            <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
              <div className="flex h-[84px] w-full items-end">
                <div
                  className="w-full rounded-t-[6px] bg-[var(--accent)]/85 transition-[height]"
                  style={{ height: `${Math.max(4, Math.round((b.minutes / maxMin) * 100))}%` }}
                />
              </div>
              <span className="font-mono-num text-[10.5px] font-medium text-[var(--ink-tertiary)]">{b.label}</span>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 border-t border-[var(--hairline)] pt-3 text-center">
          <div>
            <p className="font-mono-num text-[20px] font-semibold text-[var(--ink-primary)]">{startedCount}</p>
            <p className="text-[11px] font-medium text-[var(--ink-secondary)]">In Progress</p>
          </div>
          <div>
            <p className="font-mono-num text-[20px] font-semibold text-[var(--success)]">{finishedCount}</p>
            <p className="text-[11px] font-medium text-[var(--ink-secondary)]">Finished</p>
          </div>
        </div>
      </section>

      {/* Appearance picker */}
      <section className="paper-card flex flex-col gap-2.5 rounded-[22px] p-4">
        <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Appearance</span>
        <div className="flex rounded-full bg-[var(--surface-sunken)] p-1">
          {([
            { id: 'system', label: 'System Auto' },
            { id: 'light', label: 'Alabaster' },
            { id: 'dark', label: 'Graphite' }
          ] as Array<{ id: ThemePreference; label: string }>).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTheme(opt.id)}
              className={`h-8 flex-1 rounded-full text-[12px] font-semibold transition ${
                themePreference === opt.id
                  ? 'bg-[var(--surface-card)] text-[var(--ink-primary)] shadow-sm'
                  : 'text-[var(--ink-secondary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      {/* Cloud Sync Passkey */}
      <section className="paper-card flex flex-col gap-3 rounded-[22px] p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cloud className="h-4.5 w-4.5 text-[var(--accent)]" />
            <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Personal Sync (D1)</span>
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
              placeholder="Paste sync passkey..."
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
        <p className="text-[11px] text-[var(--ink-tertiary)]">
          Guest-first offline mode always works without a passkey.
        </p>
      </section>

      {/* Portable JSON Backup */}
      <section className="paper-card flex flex-col gap-3 rounded-[22px] p-4">
        <span className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Portable Backup</span>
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
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-sunken)] text-[12.5px] font-semibold text-[var(--ink-primary)]"
          >
            <Download className="h-4 w-4" /> Export JSON
          </button>
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-sunken)] text-[12.5px] font-semibold text-[var(--ink-primary)]"
          >
            <Upload className="h-4 w-4" /> Import JSON
          </button>
        </div>
      </section>
    </div>
  );
}

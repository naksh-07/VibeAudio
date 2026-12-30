import { useState } from 'react';
import type { BackupPayload } from '@vibeaudio/core';

interface BackupPreviewCardProps {
  payload: BackupPayload;
  fileName: string;
  onConfirm: (mode: 'merge' | 'replace') => Promise<void>;
  onCancel: () => void;
}

export function isValidBackupShape(raw: unknown): raw is BackupPayload {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    (obj.schemaVersion === 2 || obj.schemaVersion === 3) &&
    (Array.isArray(obj.progress) ||
      Array.isArray(obj.bookmarks) ||
      Array.isArray(obj.characters) ||
      Array.isArray(obj.listeningSessions))
  );
}

export function BackupPreviewCard({ payload, fileName, onConfirm, onCancel }: BackupPreviewCardProps) {
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [busy, setBusy] = useState(false);

  const exportedLabel = payload.exportedAt
    ? new Date(payload.exportedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'Unknown date';

  const progressCount = Array.isArray(payload.progress) ? payload.progress.length : 0;
  const bookmarksCount = Array.isArray(payload.bookmarks) ? payload.bookmarks.length : 0;
  const charsCount = Array.isArray(payload.characters) ? payload.characters.length : 0;
  const sessionsCount = Array.isArray(payload.listeningSessions) ? payload.listeningSessions.length : 0;
  const extraReplaced = [
    Array.isArray(payload.bookRules) && payload.bookRules.length > 0 ? 'rules' : null,
    Array.isArray(payload.subtitles) && payload.subtitles.length > 0 ? 'subtitles' : null,
    Array.isArray(payload.ebooks) && payload.ebooks.length > 0 ? 'ebooks' : null,
    Array.isArray(payload.ebookSyncMaps) && payload.ebookSyncMaps.length > 0 ? 'sync maps' : null,
    Array.isArray(payload.history) && payload.history.length > 0 ? 'history' : null
  ].filter(Boolean) as string[];

  return (
    <div className="flex flex-col gap-2.5 rounded-[16px] border border-[var(--hairline)] bg-[var(--surface-sunken)] p-3">
      <div className="min-w-0">
        <p className="truncate text-[12.5px] font-semibold text-[var(--ink-primary)]">Preview: {fileName}</p>
        <p className="font-mono-num text-[11px] text-[var(--ink-tertiary)]">
          Exported {exportedLabel} · v{payload.schemaVersion}
        </p>
      </div>
      <div className="grid grid-cols-4 gap-1.5 text-center">
        <div className="rounded-[10px] bg-[var(--surface-elevated)] py-1.5">
          <p className="font-mono-num text-[13px] font-semibold text-[var(--ink-primary)]">{progressCount}</p>
          <p className="text-[10px] text-[var(--ink-tertiary)]">Books</p>
        </div>
        <div className="rounded-[10px] bg-[var(--surface-elevated)] py-1.5">
          <p className="font-mono-num text-[13px] font-semibold text-[var(--ink-primary)]">{bookmarksCount}</p>
          <p className="text-[10px] text-[var(--ink-tertiary)]">Marks</p>
        </div>
        <div className="rounded-[10px] bg-[var(--surface-elevated)] py-1.5">
          <p className="font-mono-num text-[13px] font-semibold text-[var(--ink-primary)]">{charsCount}</p>
          <p className="text-[10px] text-[var(--ink-tertiary)]">Cast</p>
        </div>
        <div className="rounded-[10px] bg-[var(--surface-elevated)] py-1.5">
          <p className="font-mono-num text-[13px] font-semibold text-[var(--ink-primary)]">{sessionsCount}</p>
          <p className="text-[10px] text-[var(--ink-tertiary)]">Days</p>
        </div>
      </div>

      <div className="flex rounded-full bg-[var(--surface-elevated)] p-0.5" role="tablist" aria-label="Restore mode">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'merge'}
          onClick={() => setMode('merge')}
          className={`min-h-[44px] flex-1 rounded-full text-[11.5px] font-semibold transition ${
            mode === 'merge' ? 'bg-[var(--accent)] text-[var(--accent-ink)]' : 'text-[var(--ink-secondary)]'
          }`}
        >
          Merge (Keep Existing)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'replace'}
          onClick={() => setMode('replace')}
          className={`min-h-[44px] flex-1 rounded-full text-[11.5px] font-semibold transition ${
            mode === 'replace' ? 'bg-[var(--danger)] text-[var(--danger-ink)]' : 'text-[var(--ink-secondary)]'
          }`}
        >
          Replace All
        </button>
      </div>

      {mode === 'replace' && (
        <p className="text-[11px] font-medium text-[var(--danger)]">
          Replace overwrites your current local progress, bookmarks, characters, sessions
          {extraReplaced.length > 0 ? `, plus ${extraReplaced.join(', ')}.` : '. Absent tables (ebooks/subtitles/rules) are kept safe.'}
        </p>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="min-h-[44px] flex-1 rounded-full bg-[var(--surface-elevated)] text-[12px] font-semibold text-[var(--ink-primary)] disabled:opacity-40"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm(mode);
            } finally {
              setBusy(false);
            }
          }}
          className={`min-h-[44px] flex-1 rounded-full text-[12px] font-semibold disabled:opacity-40 ${
            mode === 'replace'
              ? 'bg-[var(--danger)] text-[var(--danger-ink)]'
              : 'bg-[var(--accent)] text-[var(--accent-ink)]'
          }`}
        >
          {busy ? 'Restoring…' : 'Confirm Restore'}
        </button>
      </div>
    </div>
  );
}

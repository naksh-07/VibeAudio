import { useEffect, useRef, useState } from 'react';
import { Download, Loader2, Trash2, X } from 'lucide-react';
import { vibeAiAdapter } from '../../adapters/capacitor-native-adapter.ts';
import type { ModelPackState } from '../../adapters/contracts.ts';
import { db } from '../../adapters/local-db.ts';
import { MODEL_PACK_CATALOG } from '../../domain/model-catalog.ts';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function ModelPacksSheet() {
  const showToast = useVibeStore((s) => s.showToast);
  const [nativeSupported, setNativeSupported] = useState(vibeAiAdapter.supported);
  const [states, setStates] = useState<Record<string, ModelPackState>>({});
  const [confirmDownloadId, setConfirmDownloadId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const statesRef = useRef(states);
  statesRef.current = states;

  useEffect(() => {
    let active = true;
    vibeAiAdapter.listModelPacks().then((res) => {
      if (!active) return;
      setNativeSupported(res.supported);
      setStates(res.states);
      Object.values(res.states).forEach((st) => {
        if (st.status === 'ready' || st.status === 'not_downloaded') {
          db.modelPacks
            .put({
              id: st.id,
              status: st.status === 'ready' ? 'ready' : 'not_downloaded',
              downloadedBytes: st.downloadedBytes,
              updatedAt: new Date().toISOString()
            })
            .catch(() => {});
        }
      });
    });

    const unsub = vibeAiAdapter.onDownloadProgress((ev) => {
      setStates((prev) => ({
        ...prev,
        [ev.id]: {
          id: ev.id,
          status: ev.status,
          downloadedBytes: ev.downloadedBytes ?? prev[ev.id]?.downloadedBytes ?? 0,
          percent: ev.percent,
          error: ev.error
        }
      }));
      if (ev.status === 'ready') {
        db.modelPacks
          .put({
            id: ev.id,
            status: 'ready',
            downloadedBytes: ev.downloadedBytes ?? 0,
            updatedAt: new Date().toISOString()
          })
          .catch(() => {});
        showToast('Model pack ready offline!');
      } else if (ev.status === 'error' && ev.error) {
        showToast(ev.error);
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, [showToast]);

  const handleDownload = async (id: string) => {
    setStates((prev) => ({
      ...prev,
      [id]: { id, status: 'downloading', downloadedBytes: prev[id]?.downloadedBytes ?? 0, percent: 0 }
    }));
    const res = await vibeAiAdapter.downloadModelPack(id);
    if (!res.ok) {
      setStates((prev) => ({
        ...prev,
        [id]: { id, status: 'error', downloadedBytes: 0, error: res.reason }
      }));
      showToast(res.reason || 'Unable to download model pack');
      return;
    }
  };

  const anyDownloading = Object.values(states).some((s) => s.status === 'downloading');
  useEffect(() => {
    if (!anyDownloading || !nativeSupported) return;
    let alive = true;
    const timer = window.setInterval(() => {
      vibeAiAdapter.listModelPacks().then((snap) => {
        if (!alive) return;
        const prev = statesRef.current;
        const transitionedToReady: ModelPackState[] = [];
        let changed = false;
        const next = { ...prev };
        for (const [id, st] of Object.entries(prev)) {
          const remote = snap.states[id];
          if (st.status === 'downloading' && remote && remote.status !== 'downloading') {
            next[id] = remote;
            changed = true;
            if (remote.status === 'ready') transitionedToReady.push(remote);
          } else if (st.status === 'downloading' && !remote) {
            next[id] = { id, status: 'not_downloaded', downloadedBytes: 0 };
            changed = true;
          }
        }
        if (changed) setStates(next);
        for (const r of transitionedToReady) {
          db.modelPacks
            .put({
              id: r.id,
              status: 'ready',
              downloadedBytes: r.downloadedBytes ?? 0,
              updatedAt: new Date().toISOString()
            })
            .catch(() => {});
          showToast('Model pack ready offline!');
        }
      });
    }, 900);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [anyDownloading, nativeSupported]);

  const handleDelete = async (id: string) => {
    const res = await vibeAiAdapter.deleteModelPack(id);
    if (res.ok) {
      setStates((prev) => ({
        ...prev,
        [id]: { id, status: 'not_downloaded', downloadedBytes: 0 }
      }));
      await db.modelPacks
        .put({ id, status: 'not_downloaded', downloadedBytes: 0, updatedAt: new Date().toISOString() })
        .catch(() => {});
      showToast('Model pack removed');
    } else {
      showToast('Could not remove model pack');
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-[18px] bg-[var(--accent-soft)] p-3.5 text-[12.5px] leading-relaxed text-[var(--ink-primary)]">
        <strong>Device Tip:</strong> Quantized INT8 CPU models run 4 threads fast and cool via{' '}
        <span className="font-mono-num">sherpa-onnx</span> — zero weights bundled inside the APK.
        {!nativeSupported && ' Open on Android to download packs.'}
      </div>

      {MODEL_PACK_CATALOG.map((m) => {
        const st = states[m.id];
        const status = st?.status ?? 'not_downloaded';
        const pct = st?.percent ?? 0;

        return (
          <div key={m.id} className="paper-card flex flex-col gap-2 rounded-[20px] p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-display text-[17px] leading-[1.28] font-semibold text-[var(--ink-primary)]">
                  {m.name}
                </p>
                <p className="truncate text-[11px] font-medium text-[var(--ink-tertiary)]">
                  {m.id === 'silero-vad' ? 'VAD' : m.script.toUpperCase()} · {m.quant} · {m.license}
                </p>
              </div>
              <span className="font-mono-num shrink-0 rounded-full bg-[var(--surface-sunken)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                {m.sizeMb} MB
              </span>
            </div>

            <p className="text-[12.5px] leading-snug text-[var(--ink-secondary)]">{m.description}</p>

            {status === 'downloading' && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200"
                  style={{ width: `${Math.max(4, pct)}%` }}
                />
              </div>
            )}

            {status === 'error' && st?.error && (
              <p className="text-[11px] font-medium text-[var(--danger)]">{st.error}</p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap gap-1.5">
                {m.chargingOnly && (
                  <span className="rounded-full bg-[var(--warning-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--warning)]">
                    Charging recommended
                  </span>
                )}
                {status === 'ready' && (
                  <span className="rounded-full bg-[var(--success-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--success)]">
                    Ready Offline
                  </span>
                )}
              </div>

              {status === 'ready' ? (
                confirmDeleteId === m.id ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="min-h-[44px] rounded-full bg-[var(--surface-sunken)] px-3.5 text-[11.5px] font-semibold text-[var(--ink-primary)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteId(null);
                        handleDelete(m.id);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-full bg-[var(--danger)] px-3.5 text-[11.5px] font-semibold text-[var(--danger-ink)]"
                    >
                      <Trash2 className="h-3.5 w-3.5 shrink-0" /> Confirm Delete
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(m.id)}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-full bg-[var(--danger-soft)] px-3.5 text-[11.5px] font-semibold text-[var(--danger)]"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" /> Delete
                  </button>
                )
              ) : status === 'downloading' ? (
                <button
                  type="button"
                  onClick={async () => {
                    await vibeAiAdapter.cancelModelDownload(m.id).catch(() => {});
                    setStates((prev) => ({
                      ...prev,
                      [m.id]: { id: m.id, status: 'not_downloaded', downloadedBytes: 0 }
                    }));
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-[var(--surface-sunken)] px-3.5 text-[11.5px] font-semibold text-[var(--ink-primary)]"
                >
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  <span className="font-mono-num">
                    {pct > 0 ? `${pct}%` : 'Connecting…'}
                  </span>
                  <X className="h-3.5 w-3.5 shrink-0" />
                </button>
              ) : confirmDownloadId === m.id ? (
                <div className="flex w-full flex-col gap-2 rounded-[14px] bg-[var(--warning-soft)] p-2.5">
                  <p className="text-[11px] font-medium text-[var(--ink-primary)]">
                    Large pack ({m.sizeMb} MB). Use Wi-Fi &amp; keep phone charging during download.
                  </p>
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmDownloadId(null)}
                      className="min-h-[44px] rounded-full bg-[var(--surface-elevated)] px-3.5 text-[11.5px] font-semibold text-[var(--ink-primary)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!nativeSupported}
                      onClick={() => {
                        setConfirmDownloadId(null);
                        handleDownload(m.id);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 text-[11.5px] font-semibold text-[var(--accent-ink)] disabled:bg-[var(--surface-sunken)] disabled:text-[var(--ink-tertiary)]"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0" /> Download {m.sizeMb} MB
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={!nativeSupported}
                  onClick={() => (m.sizeMb > 200 ? setConfirmDownloadId(m.id) : handleDownload(m.id))}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 text-[11.5px] font-semibold text-[var(--accent-ink)] disabled:bg-[var(--surface-sunken)] disabled:text-[var(--ink-tertiary)]"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" /> Download
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

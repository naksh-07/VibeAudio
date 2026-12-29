import { MODEL_PACK_CATALOG } from '../../domain/model-catalog.ts';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function ModelPacksSheet() {
  const { showToast } = useVibeStore();

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-[18px] bg-[var(--accent-soft)] p-3.5 text-[12px] leading-relaxed text-[var(--ink-primary)]">
        <strong>Device Tip:</strong> CPU INT8 (4 threads) runs fast and cool with zero GPU driver quirks.
        On-demand downloads arrive in the next milestone so this APK stays lean.
      </div>

      {MODEL_PACK_CATALOG.map((m) => (
        <div key={m.id} className="paper-card flex flex-col gap-2 rounded-[18px] p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-display text-[17px] font-semibold text-[var(--ink-primary)]">{m.name}</p>
              <p className="font-mono-num text-[10px] text-[var(--ink-tertiary)]">{m.repoId}</p>
            </div>
            <span className="font-mono-num shrink-0 rounded-full bg-[var(--surface-sunken)] px-2.5 py-0.5 text-[10.5px] font-bold text-[var(--accent)]">
              {m.sizeMb} MB
            </span>
          </div>
          <p className="text-[12px] leading-snug text-[var(--ink-secondary)]">{m.description}</p>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap gap-1.5">
              <span className="rounded-full bg-[var(--surface-sunken)] px-2 py-0.5 text-[10px] font-semibold uppercase text-[var(--ink-secondary)]">
                {m.script}
              </span>
              <span className="rounded-full bg-[var(--surface-sunken)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-secondary)]">
                {m.runtime} · {m.quant}
              </span>
              <span className="rounded-full bg-[var(--surface-sunken)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-tertiary)]">
                {m.license}
              </span>
              {m.chargingOnly && (
                <span className="rounded-full bg-[var(--warning-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--warning)]">
                  Charging only
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => showToast('Model downloader unlocks with Phase 2 sherpa-onnx AAR')}
              className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[11px] font-bold text-[var(--accent)]"
            >
              Phase 2
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

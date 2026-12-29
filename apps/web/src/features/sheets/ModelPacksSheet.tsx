import { MODEL_PACK_CATALOG } from '../../domain/model-catalog.ts';

export function ModelPacksSheet() {
  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-[18px] bg-[var(--accent-soft)] p-3.5 text-[12.5px] leading-relaxed text-[var(--ink-primary)]">
        <strong>Device Tip:</strong> Quantized CPU models run fast and cool with zero GPU driver quirks.
        On-demand downloads arrive in a future update so this app stays ultra-lean.
      </div>

      {MODEL_PACK_CATALOG.map((m) => (
        <div key={m.id} className="paper-card flex flex-col gap-2 rounded-[20px] p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="font-display text-[17px] leading-[1.28] font-semibold text-[var(--ink-primary)]">{m.name}</p>
              <p className="truncate text-[11px] font-medium text-[var(--ink-tertiary)]">{m.script.toUpperCase()} · {m.license.replace('*', '')}</p>
            </div>
            <span className="font-mono-num shrink-0 rounded-full bg-[var(--surface-sunken)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent)]">
              {m.sizeMb} MB
            </span>
          </div>
          <p className="text-[12.5px] leading-snug text-[var(--ink-secondary)]">{m.description}</p>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap gap-1.5">
              {m.chargingOnly && (
                <span className="rounded-full bg-[var(--warning-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--warning)]">
                  Charging recommended
                </span>
              )}
            </div>
            <span className="rounded-full bg-[var(--surface-sunken)] px-3 py-1 text-[11px] font-semibold text-[var(--ink-tertiary)]">
              Coming Soon
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

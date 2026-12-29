import { motion } from 'framer-motion';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { EQ_PRESETS, formatDurationCompact, type EqPreset } from '@vibeaudio/core';
import { ArrowLeftRight, Minus, Plus } from 'lucide-react';

export function VibeToggle({
  checked,
  onChange,
  label
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => {
        Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
        onChange(!checked);
      }}
      className={`relative h-[30px] w-[52px] shrink-0 rounded-full p-[3px] transition-colors duration-200 ${
        checked ? 'bg-[var(--accent)]' : 'bg-[var(--surface-sunken)]'
      }`}
    >
      <motion.span
        layout
        transition={{ type: 'spring', stiffness: 480, damping: 32 }}
        className={`block h-[24px] w-[24px] rounded-full bg-[#FAF6EE] shadow-[0_2px_6px_rgba(0,0,0,0.22)] ${
          checked ? 'ml-auto' : 'mr-auto'
        }`}
      />
    </button>
  );
}

export function WaveformBars({ active }: { active: boolean }) {
  return (
    <div aria-hidden="true" className="flex h-3.5 shrink-0 items-end gap-[2px]">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="w-[2.5px] origin-bottom rounded-full bg-[var(--accent)]"
          style={{
            height: '100%',
            animation: active ? `va-wave-bar ${0.75 + i * 0.16}s ease-in-out ${i * 0.12}s infinite` : 'none',
            transform: active ? undefined : 'scaleY(0.32)'
          }}
        />
      ))}
    </div>
  );
}

const BAND_LABELS = ['60', '230', '910', '4k', '14k'];

export function StudioEqualizer({
  bands,
  presetId,
  customPresets = [],
  onSelectPreset,
  onChangeBand,
  onSavePreset
}: {
  bands: [number, number, number, number, number];
  presetId: string;
  customPresets?: EqPreset[];
  onSelectPreset: (id: string) => void;
  onChangeBand: (index: number, db: number) => void;
  onSavePreset?: () => void;
}) {
  const allPresets = [...EQ_PRESETS, ...customPresets];
  const pts = bands.map((db, i) => ({
    x: 18 + i * 66,
    y: 36 - (db / 15) * 28
  }));
  const curveD = pts.reduce((acc, p, i) => {
    if (i === 0) return `M ${p.x} ${p.y}`;
    const prev = pts[i - 1];
    const cx = (prev.x + p.x) / 2;
    return `${acc} C ${cx} ${prev.y}, ${cx} ${p.y}, ${p.x} ${p.y}`;
  }, '');
  const fillD = `${curveD} L ${pts[pts.length - 1].x} 72 L ${pts[0].x} 72 Z`;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold tracking-[0.12em] text-[var(--ink-tertiary)] uppercase">
          Presets
        </span>
        {onSavePreset && (
          <button
            type="button"
            onClick={onSavePreset}
            className="shrink-0 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[11px] font-bold text-[var(--accent)]"
          >
            + Save Current
          </button>
        )}
      </div>

      <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
        {allPresets.map((p) => {
          const active = presetId === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
                onSelectPreset(p.id);
              }}
              className={`h-8 shrink-0 rounded-full px-3 text-[11.5px] font-semibold transition ${
                active
                  ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-[0_4px_12px_var(--accent-glow)]'
                  : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      <div className="paper-card overflow-hidden rounded-[22px] p-3">
        <svg viewBox="0 0 300 72" className="h-[58px] w-full overflow-visible">
          <defs>
            <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.34" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <line x1="12" y1="36" x2="288" y2="36" stroke="var(--hairline)" strokeDasharray="3 4" />
          <path d={fillD} fill="url(#eqFill)" />
          <path d={curveD} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" />
          {pts.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r="4" fill="var(--surface-elevated)" stroke="var(--accent)" strokeWidth="2" />
          ))}
        </svg>

        <div className="mt-2 grid grid-cols-5 gap-1">
          {BAND_LABELS.map((label, idx) => {
            const db = bands[idx] ?? 0;
            const pct = ((db + 15) / 30) * 100;
            return (
              <div key={label} className="flex flex-col items-center gap-1.5">
                <span className="font-mono-num text-[10.5px] font-semibold text-[var(--accent)]">
                  {db > 0 ? `+${db}` : db}
                </span>
                <div className="relative flex h-[86px] w-full items-center justify-center">
                  <div className="relative h-[76px] w-[4px] rounded-full bg-[var(--surface-sunken)]">
                    <div
                      className="absolute right-0 left-0 rounded-full bg-[var(--accent)]"
                      style={{
                        bottom: db >= 0 ? '50%' : `${pct}%`,
                        top: db >= 0 ? `${100 - pct}%` : '50%'
                      }}
                    />
                    <div
                      className="absolute left-1/2 h-[18px] w-[18px] -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-[var(--accent)] bg-[var(--surface-elevated)] shadow-md"
                      style={{ bottom: `${pct}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    min={-15}
                    max={15}
                    step={0.5}
                    value={db}
                    onChange={(e) => onChangeBand(idx, Number(e.target.value))}
                    aria-label={`${label}Hz band`}
                    className="absolute h-[28px] w-[98px] -rotate-90 cursor-pointer opacity-0"
                  />
                </div>
                <span className="font-mono-num text-[10px] font-medium text-[var(--ink-tertiary)]">{label}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function SleepArcDial({
  active,
  mode,
  remainingSec,
  onPickMinutes,
  onPickEndOfChapter,
  onExtend,
  onCancel
}: {
  active: boolean;
  mode: 'minutes' | 'end_of_chapter';
  remainingSec: number;
  onPickMinutes: (min: number) => void;
  onPickEndOfChapter: () => void;
  onExtend?: () => void;
  onCancel: () => void;
}) {
  const maxSec = 90 * 60;
  const ratio = active && mode === 'minutes' ? Math.min(1, remainingSec / maxSec) : 0;
  const radius = 64;
  const circ = 2 * Math.PI * radius;

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative flex h-[156px] w-[156px] items-center justify-center">
        <svg viewBox="0 0 156 156" className="h-full w-full -rotate-90">
          <circle cx="78" cy="78" r={radius} fill="none" stroke="var(--surface-sunken)" strokeWidth="8" />
          <circle
            cx="78"
            cy="78"
            r={radius}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={circ * (1 - (active && mode === 'end_of_chapter' ? 1 : ratio))}
            className="transition-[stroke-dashoffset] duration-700"
          />
        </svg>
        <div className="absolute flex flex-col items-center text-center">
          <span className="font-mono-num text-[26px] font-semibold text-[var(--ink-primary)]">
            {active
              ? mode === 'end_of_chapter'
                ? 'End Ch'
                : `${Math.ceil(remainingSec / 60)}m`
              : 'Off'}
          </span>
          <span className="text-[10.5px] font-semibold tracking-wider text-[var(--ink-tertiary)] uppercase">
            {active ? 'Fades out' : 'Sleep timer'}
          </span>
        </div>
      </div>

      <div className="grid w-full grid-cols-3 gap-2">
        {[5, 10, 15, 20, 30, 45, 60, 75, 90].map((min) => (
          <button
            key={min}
            type="button"
            onClick={() => {
              Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
              onPickMinutes(min);
            }}
            className="paper-card font-mono-num h-11 rounded-[14px] text-[13.5px] font-semibold text-[var(--ink-primary)] transition active:scale-95"
          >
            {min}m
          </button>
        ))}
      </div>

      <div className="flex w-full gap-2">
        <button
          type="button"
          onClick={onPickEndOfChapter}
          className="h-11 flex-1 rounded-full bg-[var(--accent-soft)] text-[12.5px] font-semibold text-[var(--accent)]"
        >
          End of chapter
        </button>
        {active && onExtend && (
          <button
            type="button"
            onClick={onExtend}
            className="h-11 rounded-full bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-[var(--accent-ink)]"
          >
            +5m
          </button>
        )}
        {active && (
          <button
            type="button"
            onClick={onCancel}
            className="h-11 rounded-full bg-[var(--danger-soft)] px-4 text-[12.5px] font-semibold text-[var(--danger)]"
          >
            Off
          </button>
        )}
      </div>
    </div>
  );
}

export function SpeedRuler({
  speed,
  savedAltSpeed = 1.0,
  remainingMs,
  onChange,
  onSwap
}: {
  speed: number;
  savedAltSpeed?: number;
  remainingMs: number;
  onChange: (next: number) => void;
  onSwap?: () => void;
}) {
  const presets = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
  const adjustedMs = speed > 0 ? remainingMs / speed : remainingMs;
  const pct = ((speed - 0.5) / 2.5) * 100;

  return (
    <div className="paper-card flex flex-col gap-3 rounded-[20px] p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Playback Speed</span>
          <p className="font-mono-num text-[11px] font-semibold text-[var(--accent)]">
            {speed.toFixed(2).replace(/\.?0+$/, '')}× · {formatDurationCompact(adjustedMs)} left
          </p>
        </div>
        {onSwap && (
          <button
            type="button"
            onClick={onSwap}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 text-[11px] font-bold text-[var(--accent)]"
          >
            <ArrowLeftRight className="h-3 w-3" /> {savedAltSpeed.toFixed(2).replace(/\.?0+$/, '')}×
          </button>
        )}
      </div>

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => onChange(Math.max(0.5, Number((speed - 0.05).toFixed(2))))}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-primary)]"
          aria-label="Decrease speed"
        >
          <Minus className="h-4 w-4" />
        </button>
        <div className="relative flex h-7 flex-1 items-center">
          <div className="h-[5px] w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]">
            <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
          </div>
          <input
            type="range"
            min={0.5}
            max={3.0}
            step={0.05}
            value={speed}
            onChange={(e) => onChange(Number(e.target.value))}
            aria-label="Fine playback speed"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
          <div
            className="pointer-events-none absolute h-[18px] w-[18px] -translate-x-1/2 rounded-full border-2 border-[var(--accent)] bg-[var(--surface-elevated)] shadow-md"
            style={{ left: `${pct}%` }}
          />
        </div>
        <button
          type="button"
          onClick={() => onChange(Math.min(3.0, Number((speed + 0.05).toFixed(2))))}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-primary)]"
          aria-label="Increase speed"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-6 gap-1">
        {presets.map((p) => {
          const active = Math.abs(p - speed) < 0.04;
          return (
            <button
              key={p}
              type="button"
              onClick={() => {
                Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
                onChange(p);
              }}
              className={`font-mono-num h-8 rounded-full px-1 text-[11px] font-semibold transition ${
                active
                  ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                  : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
              }`}
            >
              {p}×
            </button>
          );
        })}
      </div>
    </div>
  );
}

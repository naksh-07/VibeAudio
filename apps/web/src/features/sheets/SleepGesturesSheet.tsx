import type { TiltAction } from '@vibeaudio/core';
import { SleepArcDial, VibeToggle } from '../../components/StudioControls.tsx';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function SleepGesturesSheet() {
  const { sleep, effects, startSleepTimer, extendSleepTimer, cancelSleepTimer, setEffects, closeSheet } = useVibeStore();

  return (
    <div className="flex flex-col gap-4">
      <SleepArcDial
        active={sleep.active}
        mode={sleep.mode}
        remainingSec={sleep.remainingSec}
        onPickMinutes={(min) => {
          startSleepTimer(min);
          closeSheet();
        }}
        onPickEndOfChapter={() => {
          startSleepTimer('end_of_chapter');
          closeSheet();
        }}
        onExtend={() => extendSleepTimer(5)}
        onCancel={() => {
          cancelSleepTimer();
          closeSheet();
        }}
      />

      <div className="paper-card flex flex-col divide-y divide-[var(--hairline)] rounded-[20px] px-4">
        <div className="flex items-center justify-between py-3">
          <div>
            <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Sleep Schedule</p>
            <p className="font-mono-num text-[10.5px] text-[var(--ink-tertiary)]">
              {effects.sleepSchedule.startHHMM} – {effects.sleepSchedule.endHHMM}
            </p>
          </div>
          <VibeToggle
            checked={effects.sleepSchedule.enabled}
            onChange={(v) => setEffects({ sleepSchedule: { ...effects.sleepSchedule, enabled: v } })}
            label="Toggle sleep schedule"
          />
        </div>

        <div className="flex items-center justify-between py-3">
          <div>
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Disable Sleep in Android Auto</p>
            <p className="text-[11px] text-[var(--ink-secondary)]">Safety guard while driving</p>
          </div>
          <VibeToggle
            checked={effects.sleepSchedule.offInAuto}
            onChange={(v) => setEffects({ sleepSchedule: { ...effects.sleepSchedule, offInAuto: v } })}
            label="Disable sleep timer in Android Auto"
          />
        </div>

        <div className="flex items-center justify-between py-3">
          <div>
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Shake to Reset Timer</p>
            <p className="font-mono-num text-[10.5px] text-[var(--ink-tertiary)]">
              {effects.shakeSensitivityG.toFixed(2)}g · {effects.shakeWindow}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEffects({ shakeWindow: effects.shakeWindow === 'always' ? 'fadeout' : 'always' })}
            className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[11px] font-bold capitalize text-[var(--accent)]"
          >
            {effects.shakeWindow}
          </button>
        </div>

        <div className="py-3">
          <div className="mb-1 flex justify-between">
            <span className="text-[12px] font-semibold text-[var(--ink-secondary)]">Shake Force Threshold</span>
            <span className="font-mono-num text-[11px] text-[var(--accent)]">{effects.shakeSensitivityG.toFixed(1)}g</span>
          </div>
          <input
            type="range"
            min={1.6}
            max={3.5}
            step={0.1}
            value={effects.shakeSensitivityG}
            onChange={(e) => setEffects({ shakeSensitivityG: Number(e.target.value) })}
            aria-label="Shake force threshold in G"
            className="w-full accent-[var(--accent)]"
          />
        </div>

        <div className="flex items-center justify-between py-3">
          <div>
            <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Flip Face-Down to Pause</p>
            <p className="text-[11px] text-[var(--ink-secondary)]">Resumes when turned face-up</p>
          </div>
          <VibeToggle
            checked={effects.flipToPause}
            onChange={(v) => setEffects({ flipToPause: v })}
            label="Toggle flip face-down to pause"
          />
        </div>

        <div className="flex items-center justify-between py-3">
          <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Tilt Left Action</span>
          <select
            value={effects.tiltLeftAction}
            onChange={(e) => setEffects({ tiltLeftAction: e.target.value as TiltAction })}
            className="h-8 rounded-full bg-[var(--surface-sunken)] px-3 text-[11.5px] font-semibold text-[var(--ink-primary)]"
          >
            <option value="none">None</option>
            <option value="seek_back">Rewind</option>
            <option value="seek_fwd">Forward</option>
            <option value="bookmark">Bookmark</option>
          </select>
        </div>

        <div className="flex items-center justify-between py-3">
          <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Tilt Right Action</span>
          <select
            value={effects.tiltRightAction}
            onChange={(e) => setEffects({ tiltRightAction: e.target.value as TiltAction })}
            className="h-8 rounded-full bg-[var(--surface-sunken)] px-3 text-[11.5px] font-semibold text-[var(--ink-primary)]"
          >
            <option value="none">None</option>
            <option value="seek_back">Rewind</option>
            <option value="seek_fwd">Forward</option>
            <option value="bookmark">Bookmark</option>
          </select>
        </div>

        <div className="flex items-center justify-between py-3">
          <div>
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Fadeout & Reset Chimes</p>
            <p className="text-[11px] text-[var(--ink-secondary)]">Soft procedural sine bell cues</p>
          </div>
          <VibeToggle
            checked={effects.fadeoutChime}
            onChange={(v) => setEffects({ fadeoutChime: v })}
            label="Toggle tactile chimes"
          />
        </div>
      </div>
    </div>
  );
}

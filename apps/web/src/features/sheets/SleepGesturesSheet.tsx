import { useShallow } from 'zustand/react/shallow';
import type { TiltAction } from '@vibeaudio/core';
import { isAndroidNative } from '../../adapters/capacitor-native-adapter.ts';
import { SleepArcDial, VibeToggle } from '../../components/StudioControls.tsx';
import { VibeSelect } from '../../components/VibeSelect.tsx';
import { useVibeStore } from '../../stores/useVibeStore.ts';

export function SleepGesturesSheet() {
  const { sleep, effects, startSleepTimer, extendSleepTimer, cancelSleepTimer, setEffects } = useVibeStore(
    useShallow((s) => ({
      sleep: s.sleep,
      effects: s.effects,
      startSleepTimer: s.startSleepTimer,
      extendSleepTimer: s.extendSleepTimer,
      cancelSleepTimer: s.cancelSleepTimer,
      setEffects: s.setEffects
    }))
  );

  return (
    <div className="flex flex-col gap-4">
      <SleepArcDial
        active={sleep.active}
        mode={sleep.mode}
        remainingSec={sleep.remainingSec}
        onPickMinutes={(min) => startSleepTimer(min)}
        onPickEndOfChapter={() => startSleepTimer('end_of_chapter')}
        onExtend={() => extendSleepTimer(5)}
        onCancel={() => cancelSleepTimer()}
      />

      <div className="paper-card flex flex-col divide-y divide-[var(--hairline)] rounded-[20px] px-4">
        <div className="flex flex-col gap-2 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Bedtime Sleep Schedule</p>
              <p className="text-[11px] text-[var(--ink-tertiary)]">
                Auto-arms 30m timer when resuming in window
              </p>
            </div>
            <VibeToggle
              checked={effects.sleepSchedule.enabled}
              onChange={(v) => setEffects({ sleepSchedule: { ...effects.sleepSchedule, enabled: v } })}
              label="Toggle sleep schedule"
            />
          </div>
          {effects.sleepSchedule.enabled && (
            <div className="grid grid-cols-2 gap-2 pt-1">
              <label className="flex flex-col gap-1 text-[10.5px] font-semibold text-[var(--ink-secondary)]">
                Start
                <input
                  type="time"
                  value={effects.sleepSchedule.startHHMM}
                  onChange={(e) =>
                    setEffects({ sleepSchedule: { ...effects.sleepSchedule, startHHMM: e.target.value || '22:30' } })
                  }
                  className="font-mono-num h-9 rounded-full bg-[var(--surface-sunken)] px-3 text-[12.5px] text-[var(--ink-primary)]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[10.5px] font-semibold text-[var(--ink-secondary)]">
                End
                <input
                  type="time"
                  value={effects.sleepSchedule.endHHMM}
                  onChange={(e) =>
                    setEffects({ sleepSchedule: { ...effects.sleepSchedule, endHHMM: e.target.value || '06:30' } })
                  }
                  className="font-mono-num h-9 rounded-full bg-[var(--surface-sunken)] px-3 text-[12.5px] text-[var(--ink-primary)]"
                />
              </label>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 py-2.5">
          <div>
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Disable Sleep in Android Auto</p>
            <p className="text-[11.5px] text-[var(--ink-secondary)]">Safety guard while driving</p>
          </div>
          <VibeToggle
            checked={effects.sleepSchedule.offInAuto}
            onChange={(v) => setEffects({ sleepSchedule: { ...effects.sleepSchedule, offInAuto: v } })}
            label="Disable sleep timer in Android Auto"
          />
        </div>

        <div className="flex items-center justify-between gap-2 py-3">
          <div>
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Shake to Reset Timer</p>
            <p className="text-[11.5px] text-[var(--ink-secondary)]">
              {!effects.shakeToResetSleep
                ? 'Disabled'
                : effects.shakeWindow === 'always'
                  ? 'Active whenever sleep timer runs'
                  : 'Active only during 15s fadeout & 60s grace'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!effects.shakeToResetSleep) {
                setEffects({ shakeToResetSleep: true, shakeWindow: 'fadeout' });
              } else if (effects.shakeWindow === 'fadeout') {
                setEffects({ shakeWindow: 'always' });
              } else {
                setEffects({ shakeToResetSleep: false });
              }
            }}
            className="min-h-[36px] shrink-0 rounded-full bg-[var(--accent-soft)] px-3 text-[11.5px] font-bold capitalize text-[var(--accent)]"
          >
            {!effects.shakeToResetSleep ? 'Off' : effects.shakeWindow}
          </button>
        </div>

        <div className="py-3">
          <div className="mb-1 flex justify-between">
            <span className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">Shake Force Threshold</span>
            <span className="font-mono-num text-[11.5px] text-[var(--accent)]">{effects.shakeSensitivityG.toFixed(1)}g</span>
          </div>
          <input
            type="range"
            min={1.6}
            max={3.5}
            step={0.1}
            value={effects.shakeSensitivityG}
            onChange={(e) => setEffects({ shakeSensitivityG: Number(e.target.value) })}
            style={{ '--va-range-pct': `${((effects.shakeSensitivityG - 1.6) / 1.9) * 100}%` } as React.CSSProperties}
            aria-label="Shake force threshold in G"
            className="va-range"
          />
        </div>

        {!isAndroidNative() && (
          <p className="py-2 text-[11px] text-[var(--ink-tertiary)]">
            Flip &amp; tilt motion gestures run natively in the Android app.
          </p>
        )}

        <div className="flex items-center justify-between gap-2 py-2.5">
          <div>
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Flip Face-Down to Pause</p>
            <p className="text-[11.5px] text-[var(--ink-secondary)]">Resumes when turned face-up</p>
          </div>
          <VibeToggle
            checked={effects.flipToPause}
            onChange={(v) => setEffects({ flipToPause: v })}
            label="Toggle flip face-down to pause"
          />
        </div>

        <div className="flex items-center justify-between gap-2 py-2.5">
          <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Tilt Left Action</span>
          <VibeSelect
            label="Tilt left action"
            value={effects.tiltLeftAction}
            onChange={(e) => setEffects({ tiltLeftAction: e.target.value as TiltAction })}
          >
            <option value="none">None</option>
            <option value="seek_back">Rewind</option>
            <option value="seek_fwd">Forward</option>
            <option value="bookmark">Bookmark</option>
          </VibeSelect>
        </div>

        <div className="flex items-center justify-between gap-2 py-2.5">
          <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Tilt Right Action</span>
          <VibeSelect
            label="Tilt right action"
            value={effects.tiltRightAction}
            onChange={(e) => setEffects({ tiltRightAction: e.target.value as TiltAction })}
          >
            <option value="none">None</option>
            <option value="seek_back">Rewind</option>
            <option value="seek_fwd">Forward</option>
            <option value="bookmark">Bookmark</option>
          </VibeSelect>
        </div>

        <div className="flex items-center justify-between gap-2 py-2.5">
          <div>
            <p className="text-[13px] font-semibold text-[var(--ink-primary)]">Fadeout &amp; Reset Chimes</p>
            <p className="text-[11.5px] text-[var(--ink-secondary)]">Soft procedural sine bell cues</p>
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

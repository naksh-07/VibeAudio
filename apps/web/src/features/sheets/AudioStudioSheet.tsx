import { useEffect, useState } from 'react';
import {
  createDefaultBookRules,
  type DenoiseMode,
  type EndOfBookAction,
  type RepeatMode,
  type SkipSilenceLevel
} from '@vibeaudio/core';
import { useShallow } from 'zustand/react/shallow';
import { StudioEqualizer, SpeedRuler, VibeToggle } from '../../components/StudioControls.tsx';
import { VibeSelect } from '../../components/VibeSelect.tsx';
import { useVibeStore } from '../../stores/useVibeStore.ts';

function SpeedRulerLive({
  speed,
  savedAltSpeed,
  onChange,
  onSwap
}: {
  speed: number;
  savedAltSpeed: number;
  onChange: (sp: number) => void;
  onSwap: () => void;
}) {
  const positionMs = useVibeStore((s) => s.positionMs);
  const durationMs = useVibeStore((s) => s.durationMs);
  return (
    <SpeedRuler
      speed={speed}
      savedAltSpeed={savedAltSpeed}
      remainingMs={Math.max(0, durationMs - positionMs)}
      onChange={onChange}
      onSwap={onSwap}
    />
  );
}

export function AudioStudioSheet() {
  const {
    sheetSubTab,
    currentBook,
    playbackSpeed,
    effects,
    bookRulesMap,
    setSpeed,
    toggleSpeedSwap,
    setEffects,
    applyEqPreset,
    saveCustomEqPreset,
    setBookRules,
    openSheet
  } = useVibeStore(
    useShallow((s) => ({
      sheetSubTab: s.sheetSubTab,
      currentBook: s.currentBook,
      playbackSpeed: s.playbackSpeed,
      effects: s.effects,
      bookRulesMap: s.bookRulesMap,
      setSpeed: s.setSpeed,
      toggleSpeedSwap: s.toggleSpeedSwap,
      setEffects: s.setEffects,
      applyEqPreset: s.applyEqPreset,
      saveCustomEqPreset: s.saveCustomEqPreset,
      setBookRules: s.setBookRules,
      openSheet: s.openSheet
    }))
  );

  const [tab, setTab] = useState<'voice' | 'eq' | 'res'>(
    sheetSubTab === 'eq' ? 'eq' : sheetSubTab === 'res' ? 'res' : 'voice'
  );
  useEffect(() => {
    if (sheetSubTab === 'voice' || sheetSubTab === 'eq' || sheetSubTab === 'res') setTab(sheetSubTab);
  }, [sheetSubTab]);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('My Voice');
  const rules = currentBook ? bookRulesMap[currentBook.bookId] ?? createDefaultBookRules(currentBook.bookId) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-0 z-20 -mx-1 bg-[var(--surface-elevated)] px-1 pt-0.5 pb-2">
        <div className="flex rounded-full bg-[var(--surface-sunken)] p-1" role="tablist" aria-label="Audio studio tabs">
          {(
            [
              { id: 'voice', label: 'Voice' },
              { id: 'eq', label: '5-Band EQ' },
              { id: 'res', label: 'Book Rules' }
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`min-h-[44px] flex-1 rounded-full text-[12px] font-semibold transition ${
                tab === t.id
                  ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                  : 'text-[var(--ink-secondary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'voice' && (
        <div className="flex flex-col gap-3">
          <SpeedRulerLive
            speed={playbackSpeed}
            savedAltSpeed={effects.savedAltSpeed}
            onChange={(sp) => setSpeed(sp)}
            onSwap={() => toggleSpeedSwap()}
          />

          <div className="paper-card flex flex-col gap-3 rounded-[20px] p-3.5">
            <div>
              <div className="mb-1 flex justify-between">
                <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Independent Voice Pitch</span>
                <span className="font-mono-num text-[11.5px] font-semibold text-[var(--accent)]">
                  {effects.pitchSemitones === 0 ? 'Neutral' : effects.pitchSemitones > 0 ? `+${effects.pitchSemitones} st` : `${effects.pitchSemitones} st`}
                </span>
              </div>
              <div className="relative flex h-11 items-center">
                <div className="relative h-[5px] w-full rounded-full bg-[var(--surface-sunken)]">
                  <div
                    className="absolute top-1/2 h-[5px] -translate-y-1/2 rounded-full bg-[var(--accent)]"
                    style={{
                      left: effects.pitchSemitones >= 0 ? '50%' : `${((effects.pitchSemitones + 6) / 12) * 100}%`,
                      right: effects.pitchSemitones <= 0 ? '50%' : `${100 - ((effects.pitchSemitones + 6) / 12) * 100}%`
                    }}
                  />
                  <span aria-hidden="true" className="absolute top-1/2 left-1/2 h-3 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded bg-[var(--ink-tertiary)]/55" />
                </div>
                <input
                  type="range"
                  min={-6}
                  max={6}
                  step={1}
                  value={effects.pitchSemitones}
                  onChange={(e) => setEffects({ pitchSemitones: Number(e.target.value) })}
                  className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  aria-label="Pitch semitones"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)]"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 z-10 h-[20px] w-[20px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--accent)] bg-[var(--surface-elevated)] shadow-[0_2px_8px_rgba(0,0,0,0.25)]"
                  style={{ left: `${((effects.pitchSemitones + 6) / 12) * 100}%` }}
                />
              </div>
            </div>

            <div>
              <div className="mb-1 flex justify-between">
                <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Volume Boost</span>
                <span className="font-mono-num text-[11.5px] font-semibold text-[var(--success)]">
                  +{effects.volumeBoostDb} dB · {effects.volumeBoostDb > 0 ? 'Limiter On' : 'Limiter Ready'}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={15}
                step={1}
                value={effects.volumeBoostDb}
                onChange={(e) => setEffects({ volumeBoostDb: Number(e.target.value) })}
                style={{ '--va-range-pct': `${(effects.volumeBoostDb / 15) * 100}%` } as React.CSSProperties}
                className="va-range"
                aria-label="Volume boost dB"
              />
            </div>
          </div>

          <div className="paper-card flex flex-col gap-3 rounded-[20px] p-3.5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Voice Boost 2</p>
                <p className="text-[11px] text-[var(--ink-secondary)]">DynamicsProcessing leveling + anti-clip</p>
              </div>
              <VibeToggle
                checked={effects.voiceBoost}
                onChange={(v) => setEffects({ voiceBoost: v })}
                label="Toggle Voice Boost 2"
              />
            </div>
            <div className="border-t border-[var(--hairline)] pt-2.5">
              <p className="mb-1.5 text-[12px] font-semibold text-[var(--ink-primary)]">Smart Speed / Skip Silence</p>
              <div className="flex rounded-full bg-[var(--surface-sunken)] p-1" role="tablist" aria-label="Skip silence level">
                {(['off', 'gentle', 'normal', 'aggressive'] as SkipSilenceLevel[]).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    role="tab"
                    aria-selected={effects.skipSilence === lvl}
                    onClick={() => setEffects({ skipSilence: lvl })}
                    className={`min-h-[44px] flex-1 rounded-full text-[11.5px] font-semibold capitalize transition ${
                      effects.skipSilence === lvl
                        ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                        : 'text-[var(--ink-secondary)]'
                    }`}
                  >
                    {lvl === 'aggressive' ? 'Fast' : lvl}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'eq' && (
        <div className="flex flex-col gap-3">
          <StudioEqualizer
            bands={effects.bands}
            presetId={effects.presetId}
            customPresets={effects.customEqPresets}
            onSelectPreset={(id) => applyEqPreset(id)}
            onChangeBand={(idx, db) => {
              const next = [...effects.bands] as [number, number, number, number, number];
              next[idx] = db;
              setEffects({ presetId: 'custom', bands: next });
            }}
            onSavePreset={() => setSavingPreset((v) => !v)}
          />
          {savingPreset && (
            <div className="paper-card flex items-center gap-2 rounded-full p-1.5 pl-3.5">
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="Preset name..."
                aria-label="New EQ preset name"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ink-primary)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (presetName.trim()) {
                    saveCustomEqPreset(presetName.trim());
                    setSavingPreset(false);
                  }
                }}
                className="h-11 rounded-full bg-[var(--accent)] px-4 text-[11.5px] font-semibold text-[var(--accent-ink)]"
              >
                Save
              </button>
            </div>
          )}

          <div className="paper-card flex flex-col divide-y divide-[var(--hairline)] rounded-[20px] px-4">
            <div className="flex flex-col gap-2 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Neural Noise Reduction</span>
                <button
                  type="button"
                  onClick={() => openSheet('models')}
                  className="min-h-[44px] rounded-full bg-[var(--accent-soft)] px-3.5 text-[11.5px] font-semibold text-[var(--accent)]"
                >
                  Models
                </button>
              </div>
              <div className="flex rounded-full bg-[var(--surface-sunken)] p-1" role="tablist" aria-label="Neural denoise mode">
                {(
                  [
                    { id: 'off', label: 'Off' },
                    { id: 'light', label: 'Light' },
                    { id: 'studio', label: 'Studio' }
                  ] as Array<{ id: DenoiseMode; label: string }>
                ).map((m) => {
                  const active = effects.denoiseMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setEffects({ denoiseMode: m.id })}
                      className={`min-h-[44px] flex-1 rounded-full text-[11.5px] font-semibold transition ${
                        active
                          ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-sm'
                          : 'text-[var(--ink-secondary)]'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-[var(--ink-secondary)]">
                On-device sherpa-onnx denoiser (Light: GTCRN 0.5M · Studio: DPDFNet 8.4M) with CPU auto-bypass.
              </p>
            </div>

            <div className="flex items-center justify-between py-3">
              <div>
                <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Mono Downmix</p>
                <p className="text-[11px] text-[var(--ink-secondary)]">Ideal for single-earbud listening</p>
              </div>
              <VibeToggle checked={effects.mono} onChange={(v) => setEffects({ mono: v })} label="Toggle mono downmix" />
            </div>

            <div className="py-3">
              <div className="mb-1 flex justify-between">
                <span className="text-[13px] font-semibold text-[var(--ink-primary)]">Left / Right Balance</span>
                <span className="font-mono-num text-[11px] text-[var(--accent)]">
                  {Math.abs(effects.balance) < 0.04
                    ? 'Center'
                    : effects.balance < 0
                      ? `L ${Math.round(-effects.balance * 100)}%`
                      : `R ${Math.round(effects.balance * 100)}%`}
                </span>
              </div>
              <div className="relative flex h-11 items-center">
                <div className="relative h-[5px] w-full rounded-full bg-[var(--surface-sunken)]">
                  <div
                    className="absolute top-1/2 h-[5px] -translate-y-1/2 rounded-full bg-[var(--accent)]"
                    style={{
                      left: effects.balance >= 0 ? '50%' : `${((effects.balance + 1) / 2) * 100}%`,
                      right: effects.balance <= 0 ? '50%' : `${100 - ((effects.balance + 1) / 2) * 100}%`
                    }}
                  />
                  <span aria-hidden="true" className="absolute top-1/2 left-1/2 h-3 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded bg-[var(--ink-tertiary)]/55" />
                </div>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.1}
                  value={effects.balance}
                  onChange={(e) => setEffects({ balance: Number(e.target.value) })}
                  className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  aria-label="Stereo balance"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)]"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 z-10 h-[20px] w-[20px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--accent)] bg-[var(--surface-elevated)] shadow-[0_2px_8px_rgba(0,0,0,0.25)]"
                  style={{ left: `${((effects.balance + 1) / 2) * 100}%` }}
                />
              </div>
            </div>

            <div className="flex items-center justify-between py-3">
              <div>
                <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Prevent BT Word Clipping</p>
                <p className="text-[11px] text-[var(--ink-secondary)]">Subtle -72 dBFS keepalive when Bluetooth active</p>
              </div>
              <VibeToggle
                checked={effects.antiBtClip}
                onChange={(v) => setEffects({ antiBtClip: v })}
                label="Toggle Bluetooth anti-clipping keepalive"
              />
            </div>
          </div>
        </div>
      )}

      {tab === 'res' && (
        <div className="paper-card flex flex-col divide-y divide-[var(--hairline)] rounded-[20px] px-4">
          <div className="flex items-center justify-between py-3.5">
            <div>
              <p className="text-[13.5px] font-semibold text-[var(--ink-primary)]">Dynamic Auto-Rewind</p>
              <p className="text-[11px] text-[var(--ink-secondary)]">Scales 3s → {effects.autoRewindMaxSec}s by pause gap</p>
            </div>
            <VibeToggle
              checked={effects.autoRewindEnabled}
              onChange={(v) => setEffects({ autoRewindEnabled: v })}
              label="Toggle dynamic auto-rewind"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 py-3">
            <label className="flex flex-col gap-1 text-[11px] font-semibold text-[var(--ink-secondary)]">
              Tap Rewind (sec)
              <VibeSelect
                label="Rewind seconds"
                className="w-full"
                value={String(effects.skipBackSec)}
                onChange={(e) => setEffects({ skipBackSec: Number(e.target.value) })}
              >
                {[5, 10, 15, 30, 45, 60].map((sec) => (
                  <option key={sec} value={sec}>{sec}s</option>
                ))}
              </VibeSelect>
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-semibold text-[var(--ink-secondary)]">
              Tap Forward (sec)
              <VibeSelect
                label="Forward seconds"
                className="w-full"
                value={String(effects.skipForwardSec)}
                onChange={(e) => setEffects({ skipForwardSec: Number(e.target.value) })}
              >
                {[5, 10, 15, 30, 45, 60].map((sec) => (
                  <option key={sec} value={sec}>{sec}s</option>
                ))}
              </VibeSelect>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2.5 py-3">
            <label className="flex flex-col gap-1 text-[11px] font-semibold text-[var(--ink-secondary)]">
              Hold Rewind (sec)
              <VibeSelect
                label="Hold rewind seconds"
                className="w-full"
                value={String(effects.skipBigBackSec)}
                onChange={(e) => setEffects({ skipBigBackSec: Number(e.target.value) })}
              >
                {[30, 60, 120, 180, 300].map((sec) => (
                  <option key={sec} value={sec}>{sec}s</option>
                ))}
              </VibeSelect>
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-semibold text-[var(--ink-secondary)]">
              Hold Forward (sec)
              <VibeSelect
                label="Hold forward seconds"
                className="w-full"
                value={String(effects.skipBigForwardSec)}
                onChange={(e) => setEffects({ skipBigForwardSec: Number(e.target.value) })}
              >
                {[30, 60, 120, 180, 300].map((sec) => (
                  <option key={sec} value={sec}>{sec}s</option>
                ))}
              </VibeSelect>
            </label>
          </div>

          <div className="py-3">
            <div className="mb-1 flex justify-between">
              <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">Max Auto-Rewind</span>
              <span className="font-mono-num text-[11px] text-[var(--accent)]">{effects.autoRewindMaxSec}s</span>
            </div>
            <input
              type="range"
              min={5}
              max={60}
              step={5}
              value={effects.autoRewindMaxSec}
              onChange={(e) => setEffects({ autoRewindMaxSec: Number(e.target.value) })}
              style={{ '--va-range-pct': `${((effects.autoRewindMaxSec - 5) / 55) * 100}%` } as React.CSSProperties}
              aria-label="Maximum auto-rewind seconds"
              className="va-range"
            />
          </div>

          {currentBook && rules && (
            <>
              <div className="py-3">
                <div className="mb-1 flex justify-between">
                  <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">Per-Book Skip Intro</span>
                  <span className="font-mono-num text-[11px] text-[var(--accent)]">{rules.skipIntroSec}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={180}
                  step={5}
                  value={rules.skipIntroSec}
                  onChange={(e) => setBookRules(currentBook.bookId, { skipIntroSec: Number(e.target.value) })}
                  style={{ '--va-range-pct': `${(rules.skipIntroSec / 180) * 100}%` } as React.CSSProperties}
                  aria-label="Skip intro seconds"
                  className="va-range"
                />
              </div>

              <div className="py-3">
                <div className="mb-1 flex justify-between">
                  <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">Per-Book Skip Outro</span>
                  <span className="font-mono-num text-[11px] text-[var(--accent)]">{rules.skipOutroSec}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={180}
                  step={5}
                  value={rules.skipOutroSec}
                  onChange={(e) => setBookRules(currentBook.bookId, { skipOutroSec: Number(e.target.value) })}
                  style={{ '--va-range-pct': `${(rules.skipOutroSec / 180) * 100}%` } as React.CSSProperties}
                  aria-label="Skip outro seconds"
                  className="va-range"
                />
              </div>

              <div className="flex flex-col gap-2 py-3">
                <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">Repeat Mode</span>
                <div className="flex rounded-full bg-[var(--surface-sunken)] p-1">
                  {(['off', 'file', 'book'] as RepeatMode[]).map((rm) => (
                    <button
                      key={rm}
                      type="button"
                      onClick={() => setBookRules(currentBook.bookId, { repeatMode: rm })}
                      className={`min-h-[44px] flex-1 rounded-full text-[11.5px] font-semibold capitalize ${
                        rules.repeatMode === rm
                          ? 'bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-sm'
                          : 'text-[var(--ink-secondary)]'
                      }`}
                    >
                      {rm}
                    </button>
                  ))}
                </div>
                {rules.repeatMode !== 'off' && (
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11.5px] font-medium text-[var(--ink-secondary)]">Repeat Count</span>
                    <div className="flex gap-1">
                      {[2, 3, 4, 5, 0].map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => setBookRules(currentBook.bookId, { repeatCount: cnt })}
                          className={`font-mono-num min-h-[44px] min-w-[44px] rounded-full px-2.5 text-[11px] font-semibold ${
                            rules.repeatCount === cnt
                              ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                              : 'bg-[var(--surface-sunken)] text-[var(--ink-secondary)]'
                          }`}
                        >
                          {cnt === 0 ? '∞' : `${cnt}×`}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between py-3">
                <div>
                  <p className="text-[12.5px] font-semibold text-[var(--ink-primary)]">Show Raw Filenames</p>
                  <p className="text-[11px] text-[var(--ink-secondary)]">Override ID3 chapter titles in chapter list</p>
                </div>
                <VibeToggle
                  checked={!rules.showId3Titles}
                  onChange={(v) => setBookRules(currentBook.bookId, { showId3Titles: !v })}
                  label="Toggle raw filenames"
                />
              </div>

              <div className="flex flex-col gap-1.5 py-3">
                <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">End-of-Book Action</span>
                <VibeSelect
                  label="End of book action"
                  className="w-full"
                  value={rules.endOfBookAction}
                  onChange={(e) => setBookRules(currentBook.bookId, { endOfBookAction: e.target.value as EndOfBookAction })}
                >
                  <option value="library">Show Library</option>
                  <option value="queue_next">Switch to Queue Next</option>
                  <option value="autoplay_next">Auto-Play Queue Next</option>
                  <option value="autoplay_preserve_dsp">Auto-Play Next (Keep EQ/Speed/Vol)</option>
                </VibeSelect>
              </div>
            </>
          )}
          {!currentBook && (
            <p className="py-3 text-[12px] text-[var(--ink-tertiary)]">
              Open an audiobook to configure per-book intro/outro trim and repeat rules.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

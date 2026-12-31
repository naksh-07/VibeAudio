import { useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { AudiobookItem, SubtitleCue } from '@vibeaudio/core';
import { ChevronRight } from 'lucide-react';
import { HardcoverJacket } from '../../components/HardcoverJacket.tsx';
import { buildFallbackCoverSvg } from '../../domain/cover-palette.ts';
import { LiveCaptionBand } from './LiveCaptionBand.tsx';
import { STAGE_MORPH_SPRING, pickMotion } from './playerMotion.ts';

interface PlayerHeroStageProps {
  book: AudiobookItem;
  chapterLabel: string;
  isPlaying: boolean;
  subtitleOverlayOpen: boolean;
  cues: SubtitleCue[];
  autoCcPhase?: 'idle' | 'checking' | 'downloading_audio' | 'needs_model' | 'downloading_model' | 'generating' | 'error';
  autoCcMessage?: string;
  autoCcDownloadPct?: number;
  autoCcRecommendedPackId?: string | null;
  onQuickDownloadModel?: (packId: string) => void;
  onCancelAutoCc?: () => void;
  onRetryAutoCc?: () => void;
  syncNudgeMs: number;
  nudgeOpen: boolean;
  scrubbing: boolean;
  onWakeHud: () => void;
  onOpenTray: () => void;
  onOpenChapters: () => void;
  onOpenTranscript: () => void;
  onToggleNudge: () => void;
  onCloseNudge: () => void;
  onNudge: (ms: number) => void;
}

/**
 * Fixed-height GPU-layered Hero Stage (`min-h-0 flex-1`).
 * Cross-fades full 3D hardcover <-> large editorial CC stage inside the exact same box
 * with zero vertical reflow, zero cover overlap, and safe fallback micro-cover when CC is active.
 */
export function PlayerHeroStage({
  book,
  chapterLabel,
  isPlaying,
  subtitleOverlayOpen,
  cues,
  autoCcPhase,
  autoCcMessage,
  autoCcDownloadPct,
  autoCcRecommendedPackId,
  onQuickDownloadModel,
  onCancelAutoCc,
  onRetryAutoCc,
  syncNudgeMs,
  nudgeOpen,
  scrubbing,
  onWakeHud,
  onOpenTray,
  onOpenChapters,
  onOpenTranscript,
  onToggleNudge,
  onCloseNudge,
  onNudge
}: PlayerHeroStageProps) {
  const reducedMotion = useReducedMotion();
  const stageSpring = pickMotion(STAGE_MORPH_SPRING, reducedMotion);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const microCoverSrc = book.cover || buildFallbackCoverSvg(book.title, book.author);

  return (
    <div
      className="relative z-10 mx-auto my-2 flex min-h-0 w-full max-w-[440px] flex-1 flex-col justify-between gap-2.5 overflow-hidden"
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        swipeStartRef.current = { x: e.clientX, y: e.clientY };
        onWakeHud();
      }}
      onPointerUp={(e) => {
        const start = swipeStartRef.current;
        swipeStartRef.current = null;
        if (!start || scrubbing) return;
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        // Swipe up opens ToolsTray (consistent with tap handle even when seek is locked)
        if (dy < -64 && Math.abs(dy) > Math.abs(dx) * 1.4) {
          onOpenTray();
        }
      }}
      onPointerCancel={() => {
        swipeStartRef.current = null;
      }}
    >
      {/* Fixed GPU swap slot: Full 3D Hardcover OR Big Editorial CC Stage */}
      <div className="relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden py-0.5">
        <motion.div
          animate={{
            opacity: subtitleOverlayOpen ? 0 : 1,
            scale: subtitleOverlayOpen ? 0.88 : isPlaying ? 1 : 0.94
          }}
          transition={stageSpring}
          style={{ pointerEvents: subtitleOverlayOpen ? 'none' : 'auto' }}
          aria-hidden={subtitleOverlayOpen || undefined}
          className="absolute inset-0 flex items-center justify-center"
        >
          <HardcoverJacket
            layoutId={subtitleOverlayOpen ? undefined : 'va-player-cover'}
            src={book.cover}
            title={book.title}
            author={book.author}
            size="player"
            isLocal={book.sourceKind === 'local'}
          />
        </motion.div>

        <motion.div
          initial={false}
          animate={{
            opacity: subtitleOverlayOpen ? 1 : 0,
            y: subtitleOverlayOpen ? 0 : 16
          }}
          transition={stageSpring}
          style={{ pointerEvents: subtitleOverlayOpen ? 'auto' : 'none' }}
          aria-hidden={!subtitleOverlayOpen || undefined}
          className="absolute inset-0 flex items-center justify-center"
        >
          {subtitleOverlayOpen && (
            <LiveCaptionBand
              cues={cues}
              isPlaying={isPlaying}
              syncNudgeMs={syncNudgeMs}
              nudgeOpen={nudgeOpen}
              autoCcPhase={autoCcPhase}
              autoCcMessage={autoCcMessage}
              autoCcDownloadPct={autoCcDownloadPct}
              autoCcRecommendedPackId={autoCcRecommendedPackId}
              onQuickDownloadModel={onQuickDownloadModel}
              onCancelAutoCc={onCancelAutoCc}
              onRetryAutoCc={onRetryAutoCc}
              onToggleNudge={onToggleNudge}
              onCloseNudge={onCloseNudge}
              onNudge={onNudge}
              onOpenTranscript={onOpenTranscript}
              onWakeHud={onWakeHud}
            />
          )}
        </motion.div>
      </div>

      {/* Editorial Metadata Row (+ inline micro-cover when CC replaces the main jacket) */}
      <div className="flex shrink-0 items-center gap-2.5 px-0.5 text-left">
        {subtitleOverlayOpen && (
          <button
            type="button"
            onClick={onOpenChapters}
            className="flex min-h-[48px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] px-1 transition active:scale-95"
            aria-label="Show book chapters"
          >
            <img
              src={microCoverSrc}
              alt=""
              onError={(e) => {
                const img = e.currentTarget;
                if (!img.src.startsWith('data:')) {
                  img.src = buildFallbackCoverSvg(book.title, book.author);
                }
              }}
              className="h-[52px] w-[36px] rounded-[7px] bg-[var(--surface-sunken)] object-cover shadow-md"
            />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <motion.h1
            layoutId="va-player-title"
            className="font-display line-clamp-2 py-0.5 text-[23px] leading-[1.2] tracking-[-0.015em] font-semibold text-[var(--ink-primary)]"
          >
            {book.title}
          </motion.h1>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[13.5px] leading-[1.35] text-[var(--ink-secondary)]">
            <span className="font-display min-w-0 truncate pr-1 italic">{book.author}</span>
            <span aria-hidden="true" className="shrink-0 text-[var(--ink-tertiary)]">·</span>
            <button
              type="button"
              onClick={onOpenChapters}
              className="-my-2.5 inline-flex min-h-[44px] max-w-[44%] shrink-0 items-center gap-0.5 font-medium text-[var(--accent)] transition active:opacity-70"
            >
              <span className="truncate">{chapterLabel}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

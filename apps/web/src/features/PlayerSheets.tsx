import { Component, lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { motion, useDragControls } from 'framer-motion';
import { X } from 'lucide-react';
import { useVibeStore, type SheetKind } from '../stores/useVibeStore.ts';

class SheetErrorBoundary extends Component<{ onClose: () => void; children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(err: Error) {
    return { error: err.message || 'Could not display this panel' };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="text-[13px] text-[var(--ink-secondary)]">{this.state.error}</p>
          <button
            type="button"
            onClick={() => { this.setState({ error: null }); this.props.onClose(); }}
            className="min-h-[44px] rounded-full bg-[var(--accent)] px-5 text-[13px] font-semibold text-[var(--accent-ink)]"
          >
            Close
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const AudioStudioSheet = lazy(() => import('./sheets/AudioStudioSheet.tsx').then((m) => ({ default: m.AudioStudioSheet })));
const BookDetailsSheet = lazy(() => import('./sheets/BookDetailsSheet.tsx').then((m) => ({ default: m.BookDetailsSheet })));
const BookmarkQuoteSheet = lazy(() => import('./sheets/BookmarkQuoteSheet.tsx').then((m) => ({ default: m.BookmarkQuoteSheet })));
const ChaptersDocsSheet = lazy(() => import('./sheets/ChaptersDocsSheet.tsx').then((m) => ({ default: m.ChaptersDocsSheet })));
const CharactersSheet = lazy(() => import('./sheets/CharactersSheet.tsx').then((m) => ({ default: m.CharactersSheet })));
const HistoryRescueSheet = lazy(() => import('./sheets/HistoryRescueSheet.tsx').then((m) => ({ default: m.HistoryRescueSheet })));
const ModelPacksSheet = lazy(() => import('./sheets/ModelPacksSheet.tsx').then((m) => ({ default: m.ModelPacksSheet })));
const PowerToolsSheet = lazy(() => import('./sheets/PowerToolsSheet.tsx').then((m) => ({ default: m.PowerToolsSheet })));
const SleepGesturesSheet = lazy(() => import('./sheets/SleepGesturesSheet.tsx').then((m) => ({ default: m.SleepGesturesSheet })));
const SubtitlesAiSheet = lazy(() => import('./sheets/SubtitlesAiSheet.tsx').then((m) => ({ default: m.SubtitlesAiSheet })));

const SHEET_META: Record<Exclude<SheetKind, null>, { eyebrow: string; title: string }> = {
  audio: { eyebrow: 'Audio Engine', title: 'Audio Studio' },
  sleep: { eyebrow: 'Timer & Sensors', title: 'Sleep & Gestures' },
  subai: { eyebrow: 'Synchronized · On-Device', title: 'Subtitles & AI' },
  mark: { eyebrow: 'Precision Pin & Share', title: 'Bookmarks & Quotes' },
  characters: { eyebrow: 'Story Glossary', title: 'Characters' },
  history: { eyebrow: '50-Event Timeline', title: 'History Rescue' },
  chapters: { eyebrow: 'Navigate & Match', title: 'Chapters & Docs' },
  details: { eyebrow: 'Library Record', title: 'Book Details' },
  models: { eyebrow: 'On-Demand Packs', title: 'AI Model Manager' },
  opus: { eyebrow: 'Storage Tool', title: 'Opus Converter' },
  integrations: { eyebrow: 'Hardware & Auto', title: 'Integrations' },
  backup: { eyebrow: 'Data Ownership', title: 'Backup & XML' }
};

export function PlayerSheets() {
  const activeSheet = useVibeStore((s) => s.activeSheet);
  const closeSheet = useVibeStore((s) => s.closeSheet);
  const dragControls = useDragControls();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeSheet) dialogRef.current?.focus();
  }, [activeSheet]);

  if (!activeSheet) return null;
  const meta = SHEET_META[activeSheet];

  return (
    <div className="fixed inset-0 z-[60] flex flex-col justify-end">
      <motion.button
        type="button"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={closeSheet}
        className="absolute inset-0 bg-[var(--scrim)]"
        aria-label="Close sheet backdrop"
      />

      <motion.div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={meta.title}
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', stiffness: 360, damping: 36 }}
        drag="y"
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.45 }}
        onDragEnd={(_, info) => {
          if (info.offset.y > 110 || info.velocity.y > 650) closeSheet();
        }}
        className="liquid-glass-sheet relative z-10 mx-auto flex max-h-[86dvh] w-full max-w-[520px] flex-col rounded-t-[28px] px-5 pt-2.5"
        style={{ paddingBottom: 'calc(24px + var(--safe-bottom))' }}
      >
        {/* Drag handle & header only initiate sheet swipe-to-dismiss */}
        <div
          onPointerDown={(e) => dragControls.start(e)}
          className="cursor-grab touch-none active:cursor-grabbing"
        >
          <div className="mx-auto mb-3 h-[4px] w-10 rounded-full bg-[var(--ink-tertiary)]/40" />

          <div className="mb-3.5 flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold tracking-[0.14em] text-[var(--accent)] uppercase">{meta.eyebrow}</p>
              <h2 className="font-display text-[25px] leading-tight font-semibold text-[var(--ink-primary)]">
                {meta.title}
              </h2>
            </div>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={closeSheet}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--surface-sunken)] text-[var(--ink-secondary)]"
              aria-label={`Close ${meta.title}`}
            >
              <X className="h-4.5 w-4.5 shrink-0" />
            </button>
          </div>
        </div>

        <div className="no-scrollbar flex-1 overflow-y-auto pb-4">
          <SheetErrorBoundary onClose={closeSheet}>
            <Suspense fallback={<p className="py-10 text-center text-[13px] text-[var(--ink-tertiary)]">Loading…</p>}>
              {activeSheet === 'audio' && <AudioStudioSheet />}
              {activeSheet === 'sleep' && <SleepGesturesSheet />}
              {activeSheet === 'subai' && <SubtitlesAiSheet />}
              {activeSheet === 'mark' && <BookmarkQuoteSheet />}
              {activeSheet === 'characters' && <CharactersSheet />}
              {activeSheet === 'history' && <HistoryRescueSheet />}
              {activeSheet === 'chapters' && <ChaptersDocsSheet />}
              {activeSheet === 'details' && <BookDetailsSheet />}
              {activeSheet === 'models' && <ModelPacksSheet />}
              {activeSheet === 'opus' && <PowerToolsSheet mode="opus" />}
              {activeSheet === 'integrations' && <PowerToolsSheet mode="integrations" />}
              {activeSheet === 'backup' && <PowerToolsSheet mode="backup" />}
            </Suspense>
          </SheetErrorBoundary>
        </div>
      </motion.div>
    </div>
  );
}

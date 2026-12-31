import { Component, lazy, Suspense, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { App as CapApp } from '@capacitor/app';
import { AnimatePresence, MotionConfig } from 'framer-motion';
import { FloatingTabBar } from './components/FloatingTabBar.tsx';
import { GrainOverlay } from './components/GrainOverlay.tsx';
import { MiniPlayerDock } from './components/MiniPlayerDock.tsx';
import { isAndroidNative } from './adapters/capacitor-native-adapter.ts';
import { runBackInterceptor } from './domain/back-interceptor.ts';
import { HomeView } from './features/HomeView.tsx';
import { useVibeStore } from './stores/useVibeStore.ts';

const LibraryView = lazy(() => import('./features/LibraryView.tsx').then((m) => ({ default: m.LibraryView })));
const NotesView = lazy(() => import('./features/NotesView.tsx').then((m) => ({ default: m.NotesView })));
const StatsSettingsView = lazy(() => import('./features/StatsSettingsView.tsx').then((m) => ({ default: m.StatsSettingsView })));
const NowPlayingView = lazy(() => import('./features/NowPlayingView.tsx').then((m) => ({ default: m.NowPlayingView })));
const PlayerSheets = lazy(() => import('./features/PlayerSheets.tsx').then((m) => ({ default: m.PlayerSheets })));
const DriveModeView = lazy(() => import('./features/DriveModeView.tsx').then((m) => ({ default: m.DriveModeView })));
const ImmersionReaderView = lazy(() => import('./features/ImmersionReaderView.tsx'));

class VibeErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; message: string }> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Unexpected display error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[VibeAudio UI error]', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 bg-[var(--canvas)] px-6 text-center text-[var(--ink-primary)]">
          <h1 className="font-display text-[26px] font-semibold">Something hiccupped</h1>
          <p className="max-w-[300px] text-[13px] text-[var(--ink-secondary)]">{this.state.message}</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="mt-2 rounded-full bg-[var(--accent)] px-5 py-2.5 text-[13px] font-semibold text-[var(--accent-ink)]"
          >
            Try Again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const activeTab = useVibeStore((s) => s.activeTab);
  const playerOpen = useVibeStore((s) => s.playerOpen);
  const playerTrayOpen = useVibeStore((s) => s.playerTrayOpen);
  const subtitleOverlayOpen = useVibeStore((s) => s.subtitleOverlayOpen);
  const driveModeOpen = useVibeStore((s) => s.driveModeOpen);
  const readerOpen = useVibeStore((s) => s.readerOpen);
  const activeSheet = useVibeStore((s) => s.activeSheet);
  const currentBook = useVibeStore((s) => s.currentBook);
  const currentChapterIndex = useVibeStore((s) => s.currentChapterIndex);
  const isPlaying = useVibeStore((s) => s.isPlaying);
  const toastMessage = useVibeStore((s) => s.toastMessage);
  const toastAction = useVibeStore((s) => s.toastAction);
  const init = useVibeStore((s) => s.init);
  const showToast = useVibeStore((s) => s.showToast);
  const setFastSyncPolling = useVibeStore((s) => s.setFastSyncPolling);
  const [initError, setInitError] = useState<string | null>(null);
  const [scrollCollapsed, setScrollCollapsed] = useState(false);
  const [scrolledPastHero, setScrolledPastHero] = useState(false);
  const [dismissedTrackKey, setDismissedTrackKey] = useState<string | null>(null);
  const trackKey = currentBook ? `${currentBook.bookId}:${currentChapterIndex}` : null;

  // Reveal mini dock whenever playback resumes or the user switches tabs
  useEffect(() => {
    setScrollCollapsed(false);
    setScrolledPastHero(window.scrollY >= 220);
  }, [activeTab]);

  useEffect(() => {
    if (isPlaying) {
      setDismissedTrackKey(null);
      setScrollCollapsed(false);
    }
  }, [isPlaying]);

  useEffect(() => {
    let lastY = window.scrollY;
    let rafId = 0;
    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const y = window.scrollY;
        const dy = y - lastY;
        lastY = y;
        setScrolledPastHero(y >= 220);
        if (y < 60) {
          setScrollCollapsed(false);
        } else if (dy > 10 && y > 90) {
          setScrollCollapsed(true);
        } else if (dy < -8) {
          setScrollCollapsed(false);
        }
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    init().catch((err) => {
      const msg = err instanceof Error ? err.message : 'Unable to initialize local storage';
      setInitError(msg);
      showToast(`Startup error: ${msg}`);
    });
  }, [init, showToast]);

  // Android hardware / gesture Back button hierarchy:
  // Drive Mode -> Sheet -> Full Player -> Non-Listen tab -> Exit app
  useEffect(() => {
    if (!isAndroidNative()) return;
    const handle = CapApp.addListener('backButton', () => {
      const s = useVibeStore.getState();
      if (s.activeSheet) {
        s.closeSheet();
      } else if (s.readerOpen) {
        s.setReaderOpen(false);
      } else if (s.driveModeOpen) {
        s.setDriveModeOpen(false);
      } else if (s.playerTrayOpen) {
        s.setPlayerTrayOpen(false);
      } else if (s.playerOpen && runBackInterceptor('player')) {
        return;
      } else if (s.playerOpen) {
        s.setPlayerOpen(false);
      } else if (runBackInterceptor('tab')) {
        return;
      } else if (s.activeTab !== 'listen') {
        s.setTab('listen');
      } else {
        CapApp.exitApp().catch(() => {});
      }
    });
    return () => {
      handle.then((sub) => sub.remove()).catch(() => {});
    };
  }, []);

  // Centralized top-down Escape key dispatcher (matches Android backButton hierarchy)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const s = useVibeStore.getState();
      if (s.activeSheet) {
        s.closeSheet();
      } else if (s.readerOpen) {
        s.setReaderOpen(false);
      } else if (s.driveModeOpen) {
        s.setDriveModeOpen(false);
      } else if (s.playerTrayOpen) {
        s.setPlayerTrayOpen(false);
      } else if (s.playerOpen && runBackInterceptor('player')) {
        return;
      } else if (s.playerOpen) {
        s.setPlayerOpen(false);
      } else if (runBackInterceptor('tab')) {
        return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const hasOverlay = playerOpen || Boolean(activeSheet) || driveModeOpen || readerOpen;
  const needFastSync = (playerOpen && subtitleOverlayOpen) || readerOpen;
  const hiddenForHomeHero = activeTab === 'listen' && !scrolledPastHero;
  const isDismissed = Boolean(trackKey && dismissedTrackKey === trackKey);
  const miniDockVisible = Boolean(currentBook) && !isDismissed && !hiddenForHomeHero && !scrollCollapsed;
  const fallback = <div className="min-h-[24vh]" aria-busy="true" />;

  // Centralize fast sync polling so closing ImmersionReaderView never drops NowPlayingView CC back to 1 Hz (N-05)
  useEffect(() => {
    setFastSyncPolling(needFastSync);
  }, [needFastSync, setFastSyncPolling]);

  useEffect(() => {
    return () => {
      setFastSyncPolling(false);
    };
  }, [setFastSyncPolling]);

  // Blur focused element inside background container before marking it inert (prevents ARIA focus warning)
  useEffect(() => {
    if (!hasOverlay) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && typeof active.blur === 'function' && active !== document.body) {
      active.blur();
    }
  }, [hasOverlay, playerOpen, activeSheet, driveModeOpen, readerOpen]);

  return (
    <VibeErrorBoundary>
      <MotionConfig reducedMotion="user">
        <div className="relative min-h-[100dvh] w-full bg-[var(--canvas)] text-[var(--ink-primary)]">
          <GrainOverlay />

          {/* Clean top status-bar gradient floor so scrolled text never clashes with clock/battery */}
          {!playerOpen && !driveModeOpen && (
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-x-0 top-0 z-30"
              style={{
                height: 'calc(var(--safe-top) + 8px)',
                background: 'linear-gradient(180deg, var(--canvas) 70%, transparent 100%)'
              }}
            />
          )}

          {/* Unmount HomeView when hidden so playback ticks never re-render/re-sort off-screen books (REG-14) */}
          <main className="relative" inert={hasOverlay}>
            {activeTab === 'listen' && <HomeView />}
            {activeTab === 'library' && (
              <Suspense fallback={fallback}>
                <LibraryView />
              </Suspense>
            )}
            {activeTab === 'notes' && (
              <Suspense fallback={fallback}>
                <NotesView />
              </Suspense>
            )}
            {activeTab === 'you' && (
              <Suspense fallback={fallback}>
                <StatsSettingsView />
              </Suspense>
            )}
          </main>

          {/* Smooth multi-stop bottom floor sealing dock-to-tab gap with zero card bleed */}
          {!playerOpen && !driveModeOpen && !readerOpen && (
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-x-0 bottom-0 z-30 transition-[height] duration-300 ease-out"
              style={{
                height: miniDockVisible ? 'calc(188px + var(--safe-bottom))' : 'calc(104px + var(--safe-bottom))',
                background: 'linear-gradient(180deg, transparent 0%, color-mix(in srgb, var(--canvas) 88%, transparent) 20%, var(--canvas) 36%, var(--canvas) 100%)'
              }}
            />
          )}

          {!playerOpen && !driveModeOpen && !readerOpen && (
            <div inert={hasOverlay}>
              <MiniPlayerDock
                visible={miniDockVisible}
                onDismiss={() => {
                  if (trackKey) setDismissedTrackKey(trackKey);
                }}
              />
              <FloatingTabBar />
            </div>
          )}

          <Suspense fallback={null}>
            <AnimatePresence>
              {playerOpen && (
                <NowPlayingView
                  key="now-playing"
                  inert={Boolean(activeSheet || driveModeOpen || readerOpen)}
                />
              )}
            </AnimatePresence>
          </Suspense>
          <Suspense fallback={null}>
            <AnimatePresence>
              {activeSheet && (
                <PlayerSheets
                  key="player-sheets"
                  inert={Boolean(driveModeOpen || readerOpen)}
                />
              )}
            </AnimatePresence>
          </Suspense>
          <Suspense fallback={null}>
            <AnimatePresence>
              {driveModeOpen && <DriveModeView key="drive-mode" />}
            </AnimatePresence>
          </Suspense>
          {readerOpen && (
            <Suspense fallback={null}>
              <ImmersionReaderView />
            </Suspense>
          )}

          {initError && (
            <div
              role="alert"
              className="liquid-glass fixed left-1/2 z-[90] flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-3 rounded-[18px] border border-[var(--danger)]/40 px-4 py-2.5 text-[12.5px] font-semibold text-[var(--danger)]"
              style={{ top: 'calc(14px + var(--safe-top))' }}
            >
              <span>Storage init failed: {initError}</span>
              <button
                type="button"
                onClick={() => {
                  setInitError(null);
                  init().catch((err) => setInitError(err instanceof Error ? err.message : 'Retry failed'));
                }}
                className="min-h-[44px] shrink-0 rounded-full bg-[var(--danger)] px-4 text-[12px] font-bold text-[var(--danger-ink)]"
              >
                Retry
              </button>
            </div>
          )}

          {toastMessage && (
            <div
              role="status"
              aria-live="polite"
              className="liquid-glass fixed left-1/2 z-[85] flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-2.5 rounded-[22px] px-4 py-2 text-center text-[12.5px] leading-snug font-semibold text-[var(--ink-primary)]"
              style={
                readerOpen || driveModeOpen
                  ? { bottom: 'calc(84px + var(--safe-bottom))' }
                  : activeSheet
                    ? { bottom: 'calc(22px + var(--safe-bottom))' }
                    : playerTrayOpen
                      ? { top: 'calc(24px + var(--safe-top))' }
                      : playerOpen
                        ? { top: 'calc(80px + var(--safe-top))' }
                        : { bottom: miniDockVisible ? 'calc(162px + var(--safe-bottom))' : 'calc(88px + var(--safe-bottom))' }
              }
            >
              <span className={toastAction && toastMessage.length <= 28 ? 'whitespace-nowrap' : undefined}>
                {toastMessage}
              </span>
              {toastAction && (
                <button
                  type="button"
                  onClick={toastAction.onClick}
                  className="min-h-[44px] shrink-0 rounded-full bg-[var(--accent)] px-3.5 text-[11.5px] font-bold text-[var(--accent-ink)]"
                >
                  {toastAction.label}
                </button>
              )}
            </div>
          )}
        </div>
      </MotionConfig>
    </VibeErrorBoundary>
  );
}
export default App;

import { Component, lazy, Suspense, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { App as CapApp } from '@capacitor/app';
import { AnimatePresence, MotionConfig } from 'framer-motion';
import { FloatingTabBar } from './components/FloatingTabBar.tsx';
import { GrainOverlay } from './components/GrainOverlay.tsx';
import { MiniPlayerDock } from './components/MiniPlayerDock.tsx';
import { isAndroidNative } from './adapters/capacitor-native-adapter.ts';
import { DriveModeView } from './features/DriveModeView.tsx';
import { HomeView } from './features/HomeView.tsx';
import { LibraryView } from './features/LibraryView.tsx';
import { NotesView } from './features/NotesView.tsx';
import { NowPlayingView } from './features/NowPlayingView.tsx';
import { PlayerSheets } from './features/PlayerSheets.tsx';
import { StatsSettingsView } from './features/StatsSettingsView.tsx';
import { useVibeStore } from './stores/useVibeStore.ts';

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
  const driveModeOpen = useVibeStore((s) => s.driveModeOpen);
  const readerOpen = useVibeStore((s) => s.readerOpen);
  const activeSheet = useVibeStore((s) => s.activeSheet);
  const toastMessage = useVibeStore((s) => s.toastMessage);
  const toastAction = useVibeStore((s) => s.toastAction);
  const init = useVibeStore((s) => s.init);

  useEffect(() => {
    init().catch(() => {});
  }, [init]);

  // Android hardware / gesture Back button hierarchy:
  // Drive Mode -> Sheet -> Full Player -> Non-Listen tab -> Exit app
  useEffect(() => {
    if (!isAndroidNative()) return;
    const handle = CapApp.addListener('backButton', () => {
      const s = useVibeStore.getState();
      if (s.readerOpen) {
        s.setReaderOpen(false);
      } else if (s.driveModeOpen) {
        s.setDriveModeOpen(false);
      } else if (s.activeSheet) {
        s.closeSheet();
      } else if (s.playerOpen) {
        s.setPlayerOpen(false);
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
                height: 'calc(var(--safe-top) + 14px)',
                background: 'linear-gradient(180deg, var(--canvas) 62%, transparent 100%)'
              }}
            />
          )}

          <main className="relative z-10">
            <div className={activeTab === 'listen' ? '' : 'hidden'}>
              <HomeView />
            </div>
            <div className={activeTab === 'library' ? '' : 'hidden'}>
              <LibraryView />
            </div>
            <div className={activeTab === 'notes' ? '' : 'hidden'}>
              <NotesView />
            </div>
            <div className={activeTab === 'you' ? '' : 'hidden'}>
              <StatsSettingsView />
            </div>
          </main>

          {/* Smooth multi-stop bottom floor eliminating leaks & harsh banding */}
          {!playerOpen && !driveModeOpen && (
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-x-0 bottom-0 z-30"
              style={{
                height: 'calc(184px + var(--safe-bottom))',
                background: 'linear-gradient(180deg, transparent 0%, color-mix(in srgb, var(--canvas) 78%, transparent) 38%, var(--canvas) 74%, var(--canvas) 100%)'
              }}
            />
          )}

          {!playerOpen && !driveModeOpen && <MiniPlayerDock />}
          {!playerOpen && !driveModeOpen && <FloatingTabBar />}

          <AnimatePresence>{playerOpen && <NowPlayingView />}</AnimatePresence>
          <AnimatePresence>{activeSheet && <PlayerSheets />}</AnimatePresence>
          <AnimatePresence>{driveModeOpen && <DriveModeView />}</AnimatePresence>
          {readerOpen && (
            <Suspense fallback={null}>
              <ImmersionReaderView />
            </Suspense>
          )}

          {toastMessage && (
            <div
              role="status"
              aria-live="polite"
              className="liquid-glass fixed left-1/2 z-[80] flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-2.5 rounded-[22px] px-4 py-2 text-center text-[12.5px] leading-snug font-semibold text-[var(--ink-primary)]"
              style={
                playerOpen
                  ? { top: 'calc(66px + var(--safe-top))' }
                  : { bottom: 'calc(162px + var(--safe-bottom))' }
              }
            >
              <span>{toastMessage}</span>
              {toastAction && (
                <button
                  type="button"
                  onClick={toastAction.onClick}
                  className="min-h-[34px] shrink-0 rounded-full bg-[var(--accent)] px-3 text-[11.5px] font-bold text-[var(--accent-ink)]"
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

import { useEffect } from 'react';
import { AnimatePresence, MotionConfig } from 'framer-motion';
import { FloatingTabBar } from './components/FloatingTabBar.tsx';
import { GrainOverlay } from './components/GrainOverlay.tsx';
import { MiniPlayerDock } from './components/MiniPlayerDock.tsx';
import { DriveModeView } from './features/DriveModeView.tsx';
import { HomeView } from './features/HomeView.tsx';
import { LibraryView } from './features/LibraryView.tsx';
import { NowPlayingView } from './features/NowPlayingView.tsx';
import { OnDeviceView } from './features/OnDeviceView.tsx';
import { PlayerSheets } from './features/PlayerSheets.tsx';
import { StatsSettingsView } from './features/StatsSettingsView.tsx';
import { useVibeStore } from './stores/useVibeStore.ts';

export function App() {
  const { activeTab, playerOpen, driveModeOpen, toastMessage, init } = useVibeStore();

  useEffect(() => {
    init().catch(() => {});
  }, [init]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-[100dvh] w-full bg-[var(--canvas)] text-[var(--ink-primary)]">
        <GrainOverlay />
        <main className="relative z-10">
          {activeTab === 'home' && <HomeView />}
          {activeTab === 'library' && <LibraryView />}
          {activeTab === 'device' && <OnDeviceView />}
          {activeTab === 'stats' && <StatsSettingsView />}
        </main>

        {!playerOpen && !driveModeOpen && <MiniPlayerDock />}
        {!playerOpen && !driveModeOpen && <FloatingTabBar />}

        <AnimatePresence>{playerOpen && <NowPlayingView />}</AnimatePresence>
        <AnimatePresence>{playerOpen && <PlayerSheets />}</AnimatePresence>
        {driveModeOpen && <DriveModeView />}

        {toastMessage && (
          <div
            role="status"
            aria-live="polite"
            className="liquid-glass pointer-events-none fixed left-1/2 z-[80] -translate-x-1/2 rounded-full px-4 py-2 text-[12.5px] font-semibold text-[var(--ink-primary)] whitespace-nowrap"
            style={{ bottom: 'calc(154px + var(--safe-bottom))' }}
          >
            {toastMessage}
          </div>
        )}
      </div>
    </MotionConfig>
  );
}
export default App;

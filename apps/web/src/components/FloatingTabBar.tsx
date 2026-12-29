import { BarChart3, HardDrive, Home, Library } from 'lucide-react';
import { useVibeStore, type AppTab } from '../stores/useVibeStore.ts';

const TABS: Array<{ id: AppTab; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'library', label: 'Library', icon: Library },
  { id: 'device', label: 'On Device', icon: HardDrive },
  { id: 'stats', label: 'Stats', icon: BarChart3 }
];

export function FloatingTabBar() {
  const { activeTab, setTab } = useVibeStore();

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed right-4 left-4 z-40 mx-auto max-w-[420px]"
      style={{ bottom: 'calc(12px + var(--safe-bottom))' }}
    >
      <div className="liquid-glass flex h-[56px] items-center justify-around rounded-full px-1.5">
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-full transition-colors ${
                active
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <Icon className={`h-[19px] w-[19px] ${active ? 'stroke-[2.3]' : 'stroke-[1.9]'}`} />
              <span className="text-[10px] font-semibold tracking-tight">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

import { Bookmark, Home, Library, User } from 'lucide-react';
import { useVibeStore, type AppTab } from '../stores/useVibeStore.ts';

const TABS: Array<{ id: AppTab; label: string; icon: typeof Home }> = [
  { id: 'listen', label: 'Listen', icon: Home },
  { id: 'library', label: 'Library', icon: Library },
  { id: 'notes', label: 'Notes', icon: Bookmark },
  { id: 'you', label: 'You', icon: User }
];

export function FloatingTabBar() {
  const activeTab = useVibeStore((s) => s.activeTab);
  const setTab = useVibeStore((s) => s.setTab);

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed right-4 left-4 z-40 mx-auto max-w-[420px]"
      style={{ bottom: 'calc(12px + var(--safe-bottom))' }}
    >
      <div className="liquid-glass flex h-[58px] items-center justify-around rounded-full px-1.5">
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex h-[46px] flex-1 flex-col items-center justify-center gap-0.5 rounded-full transition-colors ${
                active
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <Icon className={`h-[19px] w-[19px] ${active ? 'stroke-[2.3]' : 'stroke-[1.9]'}`} />
              <span className="text-[10.5px] font-semibold tracking-tight">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

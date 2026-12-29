import { Home, Library, NotebookPen, User } from 'lucide-react';
import { useVibeStore, type AppTab } from '../stores/useVibeStore.ts';

const TABS: Array<{ id: AppTab; label: string; icon: typeof Home }> = [
  { id: 'listen', label: 'Listen', icon: Home },
  { id: 'library', label: 'Library', icon: Library },
  { id: 'notes', label: 'Notes', icon: NotebookPen },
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
      <div className="liquid-glass flex h-[60px] items-center justify-around rounded-full px-1.5">
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex h-[48px] flex-1 flex-col items-center justify-center gap-0.5 rounded-full transition-colors ${
                active
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <Icon className={`h-5 w-5 shrink-0 ${active ? 'stroke-[2.2]' : 'stroke-[1.8]'}`} />
              <span className="text-[11px] leading-none font-semibold tracking-tight">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

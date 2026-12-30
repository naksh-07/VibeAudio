export type BackPriority = 'player' | 'tab';

interface InterceptorEntry {
  priority: BackPriority;
  handler: () => boolean;
}

const stack: InterceptorEntry[] = [];

/**
 * Registers a LIFO local-overlay back interceptor scoped by priority layer:
 * - 'player': overlays inside NowPlayingView (e.g. inline caption nudge bar) — runs AFTER playerTrayOpen/sheets
 * - 'tab': overlays inside primary tabs (e.g. Library context menu) — runs AFTER playerOpen
 */
export function pushBackInterceptor(
  handler: () => boolean,
  priority: BackPriority = 'player'
): () => void {
  const entry: InterceptorEntry = { priority, handler };
  stack.push(entry);
  return () => {
    const idx = stack.lastIndexOf(entry);
    if (idx >= 0) stack.splice(idx, 1);
  };
}

export function runBackInterceptor(priority: BackPriority): boolean {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if (stack[i].priority === priority && stack[i].handler()) return true;
  }
  return false;
}

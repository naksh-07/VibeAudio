type BackInterceptor = () => boolean;

const stack: BackInterceptor[] = [];

/**
 * Registers a LIFO local-overlay back interceptor (e.g. inline caption nudge bar,
 * context menu dialog) so Android hardware Back / Escape dismisses it cleanly
 * before navigating parent routes or minimizing NowPlayingView.
 */
export function pushBackInterceptor(handler: BackInterceptor): () => void {
  stack.push(handler);
  return () => {
    const idx = stack.lastIndexOf(handler);
    if (idx >= 0) stack.splice(idx, 1);
  };
}

export function runTopBackInterceptor(): boolean {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if (stack[i]()) return true;
  }
  return false;
}

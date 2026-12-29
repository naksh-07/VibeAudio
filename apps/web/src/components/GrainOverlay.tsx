/**
 * Ultra-subtle procedural SVG feTurbulence film/paper grain substrate.
 * Turns flat hex backgrounds into tactile archival alabaster linen & anodized obsidian.
 */
export function GrainOverlay() {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[5] h-full w-full"
      style={{ opacity: 'var(--grain-opacity)' as unknown as number }}
    >
      <filter id="va-paper-grain">
        <feTurbulence type="fractalNoise" baseFrequency="0.78" numOctaves="3" stitchTiles="stitch" />
        <feColorMatrix type="saturate" values="0" />
      </filter>
      <rect width="100%" height="100%" filter="url(#va-paper-grain)" />
    </svg>
  );
}

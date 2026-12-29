/**
 * Zero-GPU-overhead subtle archival paper dot texture (replaces live SVG feTurbulence).
 */
export function GrainOverlay() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[5] h-full w-full"
      style={{
        opacity: 'var(--grain-opacity)' as unknown as number,
        backgroundImage: 'radial-gradient(rgba(120, 108, 92, 0.55) 0.55px, transparent 0.55px)',
        backgroundSize: '4px 4px'
      }}
    />
  );
}

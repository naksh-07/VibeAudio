import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Download, FolderOpen } from 'lucide-react';
import { buildFallbackCoverSvg } from '../domain/cover-palette.ts';

interface HardcoverJacketProps {
  src?: string;
  title: string;
  author: string;
  size?: 'thumb' | 'shelf' | 'hero' | 'player';
  progressRatio?: number;
  isLocal?: boolean;
  localBadgeLabel?: string;
  isDownloaded?: boolean;
  isFinished?: boolean;
  layoutId?: string;
  className?: string;
}

/**
 * Physical 3D hardcover book jacket with realistic spine crease, diagonal sheen,
 * paper-edge thickness bevel, WCAG-safe badges, and silk bookmark ribbon.
 */
export function HardcoverJacket({
  src,
  title,
  author,
  size = 'shelf',
  progressRatio = 0,
  isLocal = false,
  localBadgeLabel = 'LOCAL',
  isDownloaded = false,
  isFinished = false,
  layoutId,
  className = ''
}: HardcoverJacketProps) {
  const coverSrc = src || buildFallbackCoverSvg(title, author);
  const [fitContain, setFitContain] = useState(false);
  useEffect(() => {
    setFitContain(false);
  }, [coverSrc]);
  const clamped = Math.min(1, Math.max(0, progressRatio));
  const showRibbon = clamped > 0.02 && clamped < 0.99 && size !== 'thumb';
  const isLarge = size === 'hero' || size === 'player';

  const sizeClass =
    size === 'thumb'
      ? 'h-11 w-8 rounded-[3px_6px_6px_3px]'
      : size === 'player'
        ? fitContain
          ? 'aspect-square h-full max-h-[min(27dvh,252px)] w-auto max-w-full'
          : 'aspect-[2/3] h-full max-h-[min(29dvh,284px)] w-auto max-w-full'
        : size === 'hero'
          ? 'aspect-[2/3] w-[108px] shrink-0'
          : 'aspect-[2/3] w-full';

  return (
    <motion.div layoutId={layoutId} className={`relative ${sizeClass} ${className}`}>
      <div
        className={`hardcover-jacket h-full w-full bg-[var(--surface-sunken)] ${
          isLarge ? 'hardcover-jacket-lg' : ''
        } ${size === 'thumb' ? 'hardcover-jacket-thumb' : ''}`}
      >
        <img
          src={coverSrc}
          alt={title}
          loading={isLarge ? 'eager' : 'lazy'}
          onLoad={(e) => {
            if (size !== 'player') return;
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setFitContain(img.naturalWidth / img.naturalHeight >= 0.85);
            }
          }}
          onError={(e) => {
            const img = e.currentTarget;
            if (!img.src.startsWith('data:')) {
              img.src = buildFallbackCoverSvg(title, author);
            }
          }}
          className={`h-full w-full ${size === 'player' && fitContain ? 'object-contain bg-[#181512]' : 'object-cover'}`}
        />

        {(isLocal || isDownloaded || isFinished) && size !== 'thumb' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/45 to-transparent" />
        )}

        {isLocal && size !== 'thumb' && (
          <span className="absolute top-2 left-5 z-[6] inline-flex items-center gap-1 rounded-full bg-[#1C1814]/84 px-1.5 py-0.5 text-[11px] font-bold tracking-wider text-[#F5EFE6] uppercase">
            <FolderOpen className="h-2.5 w-2.5 shrink-0 stroke-[2.2]" /> {localBadgeLabel}
          </span>
        )}

        {(isDownloaded || isFinished) && size !== 'thumb' && (
          <div className="absolute right-2 bottom-2 z-[6] flex items-center gap-1">
            {isDownloaded && (
              <span
                className="flex h-5 w-5 items-center justify-center rounded-full bg-[#1C1814]/86 text-[#F5EFE6] ring-1 ring-white/20 shadow-md"
                aria-label="Downloaded offline"
              >
                <Download className="h-3 w-3 shrink-0 stroke-[2.4]" />
              </span>
            )}
            {isFinished && (
              <span
                className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--success)] text-[var(--success-ink)] shadow-md"
                aria-label="Finished"
              >
                <Check className="h-3 w-3 shrink-0 stroke-[2.6]" />
              </span>
            )}
          </div>
        )}

        {clamped > 0 && clamped < 1 && size !== 'thumb' && (
          <div className="absolute right-0 bottom-0 left-0 z-[6] h-[3px] bg-black/30">
            <div className="h-full bg-[var(--accent)]" style={{ width: `${Math.round(clamped * 100)}%` }} />
          </div>
        )}
      </div>

      {showRibbon && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-[7px] z-[2] h-[11px] w-[8px] rounded-b-[1px] bg-[var(--accent)] shadow-sm"
          style={{
            right: `${Math.round(14 + (1 - clamped) * 28)}%`,
            clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 72%, 0 100%)'
          }}
        />
      )}
    </motion.div>
  );
}

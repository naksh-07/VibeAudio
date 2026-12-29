import { motion } from 'framer-motion';
import { Check, FolderOpen } from 'lucide-react';
import { buildFallbackCoverSvg } from '../domain/cover-palette.ts';

interface HardcoverJacketProps {
  src?: string;
  title: string;
  author: string;
  size?: 'thumb' | 'shelf' | 'hero' | 'player';
  progressRatio?: number; // 0..1
  isLocal?: boolean;
  isDownloaded?: boolean;
  isFinished?: boolean;
  layoutId?: string;
  className?: string;
}

/**
 * Physical 3D hardcover book jacket with realistic spine crease, diagonal sheen,
 * paper-edge thickness bevel, cast directional shadow, and silk bookmark ribbon.
 */
export function HardcoverJacket({
  src,
  title,
  author,
  size = 'shelf',
  progressRatio = 0,
  isLocal = false,
  isDownloaded = false,
  isFinished = false,
  layoutId,
  className = ''
}: HardcoverJacketProps) {
  const coverSrc = src || buildFallbackCoverSvg(title, author);
  const clamped = Math.min(1, Math.max(0, progressRatio));
  const showRibbon = clamped > 0.02 && clamped < 0.99 && size !== 'thumb';
  const isLarge = size === 'hero' || size === 'player';

  const sizeClass =
    size === 'thumb'
      ? 'h-11 w-8 rounded-[3px_6px_6px_3px]'
      : size === 'player'
        ? 'aspect-[2/3] w-[min(62vw,246px)]'
        : size === 'hero'
          ? 'aspect-[2/3] w-[124px] shrink-0'
          : 'aspect-[2/3] w-full';

  return (
    <motion.div
      layoutId={layoutId}
      className={`relative ${sizeClass} ${className}`}
    >
      {/* Actual 3D jacket container */}
      <div className={`hardcover-jacket h-full w-full bg-[var(--surface-sunken)] ${isLarge ? 'hardcover-jacket-lg' : ''}`}>
        <img
          src={coverSrc}
          alt={title}
          loading={isLarge ? 'eager' : 'lazy'}
          onError={(e) => {
            const img = e.currentTarget;
            if (!img.src.startsWith('data:')) {
              img.src = buildFallbackCoverSvg(title, author);
            }
          }}
          className="h-full w-full object-cover"
        />

        {/* Subtle bottom vignette inside cover when progress/badges exist */}
        {(isLocal || isDownloaded || isFinished) && size !== 'thumb' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/45 to-transparent" />
        )}

        {isLocal && size !== 'thumb' && (
          <span className="absolute top-2 left-3 z-[6] inline-flex items-center gap-1 rounded-full bg-[#1C1814]/72 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-[#F5EFE6] uppercase backdrop-blur-md">
            <FolderOpen className="h-2.5 w-2.5" /> M4B
          </span>
        )}

        {(isDownloaded || isFinished) && size !== 'thumb' && (
          <span
            className="absolute right-2 bottom-2 z-[6] flex h-5 w-5 items-center justify-center rounded-full bg-[var(--success)] text-[#FAF6EE] shadow-md"
            aria-label={isFinished ? 'Finished' : 'Offline'}
          >
            <Check className="h-3 w-3 stroke-[2.8]" />
          </span>
        )}

        {/* Micro progress hairline on bottom edge */}
        {clamped > 0 && clamped < 1 && size !== 'thumb' && (
          <div className="absolute right-0 bottom-0 left-0 z-[6] h-[3px] bg-black/30">
            <div className="h-full bg-[var(--accent)]" style={{ width: `${Math.round(clamped * 100)}%` }} />
          </div>
        )}
      </div>

      {/* Physical silk bookmark ribbon peeking from bottom edge of started books */}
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

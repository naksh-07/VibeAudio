import { useEffect, useState } from 'react';

interface PaletteTriad {
  c1: string;
  c2: string;
  c3: string;
}

const DEFAULT_DARK: PaletteTriad = {
  c1: 'rgba(196, 106, 48, 0.42)',
  c2: 'rgba(104, 72, 118, 0.30)',
  c3: 'rgba(218, 158, 92, 0.24)'
};

const DEFAULT_LIGHT: PaletteTriad = {
  c1: 'rgba(208, 128, 72, 0.24)',
  c2: 'rgba(148, 118, 104, 0.16)',
  c3: 'rgba(226, 182, 126, 0.20)'
};

const MAX_TRIAD_CACHE = 48;
const triadCache = new Map<string, { dark: PaletteTriad; light: PaletteTriad }>();

function cacheTriad(url: string, value: { dark: PaletteTriad; light: PaletteTriad }) {
  if (triadCache.has(url)) triadCache.delete(url);
  triadCache.set(url, value);
  while (triadCache.size > MAX_TRIAD_CACHE) {
    const oldest = triadCache.keys().next().value;
    if (oldest === undefined) break;
    triadCache.delete(oldest);
  }
}

function sampleCoverTriad(url: string): Promise<{ dark: PaletteTriad; light: PaletteTriad }> {
  const fallback = { dark: DEFAULT_DARK, light: DEFAULT_LIGHT };
  if (!url || typeof document === 'undefined') return Promise.resolve(fallback);
  const hit = triadCache.get(url);
  if (hit) {
    cacheTriad(url, hit);
    return Promise.resolve(hit);
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(fallback), 1600);

    img.onload = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(fallback);
        ctx.drawImage(img, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;

        const regions: Array<[number, number, number, number]> = [
          [0, 0, 12, 12],
          [12, 0, 24, 14],
          [4, 12, 20, 24]
        ];

        const colors = regions.map(([x0, y0, x1, y1], idx) => {
          let r = 0, g = 0, b = 0, n = 0;
          for (let y = y0; y < y1; y += 1) {
            for (let x = x0; x < x1; x += 1) {
              const i = (y * 24 + x) * 4;
              const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
              if (lum > 24 && lum < 238) {
                r += data[i];
                g += data[i + 1];
                b += data[i + 2];
                n += 1;
              }
            }
          }
          if (!n) return idx === 0 ? [196, 106, 48] : idx === 1 ? [112, 82, 114] : [218, 158, 92];
          return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
        });

        const [a, b, c] = colors;
        const res = {
          dark: {
            c1: `rgba(${a[0]}, ${a[1]}, ${a[2]}, 0.42)`,
            c2: `rgba(${b[0]}, ${b[1]}, ${b[2]}, 0.30)`,
            c3: `rgba(${c[0]}, ${c[1]}, ${c[2]}, 0.24)`
          },
          light: {
            c1: `rgba(${a[0]}, ${a[1]}, ${a[2]}, 0.24)`,
            c2: `rgba(${b[0]}, ${b[1]}, ${b[2]}, 0.16)`,
            c3: `rgba(${c[0]}, ${c[1]}, ${c[2]}, 0.20)`
          }
        };
        cacheTriad(url, res);
        resolve(res);
      } catch {
        resolve(fallback);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(fallback);
    };
    img.src = url;
  });
}

/**
 * GPU-friendly 3-layer soft radial aurora mesh (zero expensive runtime CSS filter: blur()).
 */
export function AuroraBackdrop({
  coverUrl,
  theme,
  paused = false,
  fadeBottom = false,
  className = ''
}: {
  coverUrl?: string;
  theme: 'light' | 'dark';
  paused?: boolean;
  fadeBottom?: boolean;
  className?: string;
}) {
  const [triad, setTriad] = useState<PaletteTriad>(theme === 'dark' ? DEFAULT_DARK : DEFAULT_LIGHT);

  useEffect(() => {
    let active = true;
    sampleCoverTriad(coverUrl || '').then((res) => {
      if (active) setTriad(theme === 'dark' ? res.dark : res.light);
    });
    return () => { active = false; };
  }, [coverUrl, theme]);

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden ${paused ? 'aurora-paused' : ''} ${className}`}
      style={
        fadeBottom
          ? {
              maskImage: 'linear-gradient(180deg, #000 0%, #000 46%, rgba(0,0,0,0.42) 76%, transparent 100%)',
              WebkitMaskImage: 'linear-gradient(180deg, #000 0%, #000 46%, rgba(0,0,0,0.42) 76%, transparent 100%)'
            }
          : undefined
      }
    >
      <div
        className={`aurora-blob-1 absolute -top-[34%] -left-[34%] h-[108%] w-[124%] rounded-full ${paused ? '' : 'will-change-transform'}`}
        style={{ background: `radial-gradient(circle, ${triad.c1} 0%, transparent 56%)` }}
      />
      <div
        className={`aurora-blob-2 absolute -top-[10%] -right-[34%] h-[104%] w-[120%] rounded-full ${paused ? '' : 'will-change-transform'}`}
        style={{ background: `radial-gradient(circle, ${triad.c2} 0%, transparent 56%)` }}
      />
      <div
        className={`aurora-blob-3 absolute -bottom-[32%] -left-[8%] h-[98%] w-[120%] rounded-full ${paused ? '' : 'will-change-transform'}`}
        style={{ background: `radial-gradient(circle, ${triad.c3} 0%, transparent 58%)` }}
      />
    </div>
  );
}

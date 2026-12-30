/**
 * Lightweight zero-dependency cover art dominant color extractor for Apple Music-style ambient mesh backdrops.
 * Gracefully falls back to warm cognac/amber when CORS blocks pixel reads.
 */
const DEFAULT_LIGHT_GLOW = 'rgba(184, 83, 30, 0.18)';
const DEFAULT_DARK_GLOW = 'rgba(226, 146, 76, 0.24)';

const MAX_PALETTE_CACHE = 100;
const cache = new Map<string, { light: string; dark: string }>();

function cacheSet<T>(map: Map<string, T>, key: string, value: T): void {
  if (map.size >= MAX_PALETTE_CACHE) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function isAllowedImageScheme(raw: string): boolean {
  return /^(https?:|data:image\/|blob:|file:|content:)/i.test(raw.trim());
}

export async function extractCoverAmbient(coverUrl: string): Promise<{ light: string; dark: string }> {
  const fallback = { light: DEFAULT_LIGHT_GLOW, dark: DEFAULT_DARK_GLOW };
  if (!coverUrl || !isAllowedImageScheme(coverUrl) || typeof document === 'undefined') return fallback;
  const cached = cache.get(coverUrl);
  if (cached) return cached;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      img.src = '';
      resolve(fallback);
    }, 1600);

    img.onload = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(fallback);
        ctx.drawImage(img, 0, 0, 16, 16);
        const data = ctx.getImageData(0, 0, 16, 16).data;
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (lum > 30 && lum < 235) {
            r += data[i];
            g += data[i + 1];
            b += data[i + 2];
            count += 1;
          }
        }
        if (count === 0) {
          cacheSet(cache, coverUrl, fallback);
          return resolve(fallback);
        }
        r = Math.round(r / count);
        g = Math.round(g / count);
        b = Math.round(b / count);
        const result = {
          light: `rgba(${r}, ${g}, ${b}, 0.22)`,
          dark: `rgba(${r}, ${g}, ${b}, 0.34)`
        };
        cacheSet(cache, coverUrl, result);
        resolve(result);
      } catch {
        resolve(fallback);
      }
    };

    img.onerror = () => {
      clearTimeout(timer);
      resolve(fallback);
    };

    img.src = coverUrl;
  });
}

function sliceGraphemes(text: string, maxCount: number): string {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(seg.segment(text), (s) => s.segment).slice(0, maxCount).join('');
  }
  return Array.from(text).slice(0, maxCount).join('');
}

const svgCoverCache = new Map<string, string>();

/** Deterministic SVG data-URI book jacket placeholder when no cover exists (zero external requests!). */
export function buildFallbackCoverSvg(title: string, author: string): string {
  const key = `${title}\u0000${author}`;
  const hit = svgCoverCache.get(key);
  if (hit) return hit;
  const safeTitle = sliceGraphemes((title || 'Audiobook').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F<>&"]/g, ''), 18);
  const safeAuthor = sliceGraphemes((author || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F<>&"]/g, ''), 24);
  const hue = [...safeTitle].reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % 36;
  const bg1 = `hsl(${18 + hue}, 32%, 24%)`;
  const bg2 = `hsl(${24 + hue}, 44%, 14%)`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 450">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs>
    <rect width="300" height="450" fill="url(#g)"/>
    <rect x="22" y="22" width="256" height="406" rx="8" fill="none" stroke="rgba(242,236,228,0.18)" stroke-width="1"/>
    <text x="150" y="190" text-anchor="middle" fill="#F2ECE4" font-family="Georgia,serif" font-size="24" font-weight="600">${safeTitle}</text>
    <text x="150" y="224" text-anchor="middle" fill="#E2924C" font-family="sans-serif" font-size="13">${safeAuthor}</text>
  </svg>`;
  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  cacheSet(svgCoverCache, key, uri);
  return uri;
}

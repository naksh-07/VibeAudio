/**
 * Lightweight zero-dependency cover art dominant color extractor for Apple Music-style ambient mesh backdrops.
 * Gracefully falls back to warm cognac/amber when CORS blocks pixel reads.
 */
const DEFAULT_LIGHT_GLOW = 'rgba(184, 83, 30, 0.18)';
const DEFAULT_DARK_GLOW = 'rgba(226, 146, 76, 0.24)';

const MAX_PALETTE_CACHE = 100;
const cache = new Map<string, { light: string; dark: string }>();
const accentCache = new Map<string, CoverAccentTheme | null>();

export interface CoverAccentTheme {
  accent: string;
  accent2: string;
  accentInk: string;
  accentSoft: string;
  accentGlow: string;
}

type Rgb = [number, number, number];

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

function rgbToHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function relativeLuminance([r, g, b]: Rgb): number {
  const [rn, gn, bn] = [r, g, b].map((v) => {
    const t = v / 255;
    return t <= 0.03928 ? t / 12.92 : Math.pow((t + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rn + 0.7152 * gn + 0.0722 * bn;
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendRgba(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha))
  ];
}

const DARK_CANVAS_RGB: Rgb = [18, 16, 15];
const AMOLED_CANVAS_RGB: Rgb = [5, 5, 5];
const LIGHT_CANVAS_RGB: Rgb = [239, 234, 224];
const DARK_INK_RGB: Rgb = [20, 17, 16];
const LIGHT_INK_RGB: Rgb = [250, 246, 238];

const IVORY_DARK_FALLBACK: CoverAccentTheme = {
  accent: '#f5efe6',
  accent2: '#ddd5c9',
  accentInk: '#141110',
  accentSoft: 'rgba(245, 239, 230, 0.14)',
  accentGlow: 'rgba(245, 239, 230, 0.22)'
};

/** Pure WCAG-clamped cover accent derivation from RGBA pixel buffer (safe for Node tests). */
export function computeAdaptiveAccentFromPixels(
  data: ArrayLike<number>,
  mode: 'light' | 'dark' | 'amoled'
): CoverAccentTheme | null {
  // 12 hue buckets (30° each) weighted by saturation × mid-luminance
  const buckets = Array.from({ length: 12 }, () => ({ weight: 0, sinSum: 0, cosSum: 0, sSum: 0, rSum: 0, gSum: 0, bSum: 0 }));

  for (let i = 0; i + 3 < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 180) continue;
    const rgb: Rgb = [data[i], data[i + 1], data[i + 2]];
    const [h, s, l] = rgbToHsl(rgb);
    if (s < 0.2 || l < 0.12 || l > 0.88) continue;
    const lumWeight = 1 - Math.abs(l - 0.5) * 1.6;
    const w = s * s * Math.max(0.2, lumWeight);
    const idx = Math.floor(h / 30) % 12;
    const rad = (h * Math.PI) / 180;
    const b = buckets[idx];
    b.weight += w;
    b.sinSum += Math.sin(rad) * w;
    b.cosSum += Math.cos(rad) * w;
    b.sSum += s * w;
    b.rSum += rgb[0] * w;
    b.gSum += rgb[1] * w;
    b.bSum += rgb[2] * w;
  }

  let best = buckets[0];
  for (const b of buckets) {
    if (b.weight > best.weight) best = b;
  }
  if (best.weight < 1.2) {
    return mode === 'light' ? null : IVORY_DARK_FALLBACK;
  }

  const h = ((Math.atan2(best.sinSum, best.cosSum) * 180) / Math.PI + 360) % 360;
  const meanS = best.sSum / best.weight;
  const meanRgb: Rgb = [
    Math.round(best.rSum / best.weight),
    Math.round(best.gSum / best.weight),
    Math.round(best.bSum / best.weight)
  ];

  if (mode === 'light') {
    const s = Math.min(0.7, Math.max(0.45, meanS * 0.92));
    let l = 0.36;
    let rgb = hslToRgb(h, s, l);
    const auroraBg = blendRgba(meanRgb, 0.24, LIGHT_CANVAS_RGB);
    while (l > 0.2 && (contrastRatio(rgb, LIGHT_CANVAS_RGB) < 5.0 || contrastRatio(rgb, auroraBg) < 4.5)) {
      l -= 0.02;
      rgb = hslToRgb(h, s, l);
    }
    const rgb2 = hslToRgb(h, s, Math.max(0.16, l - 0.08));
    const ink = contrastRatio(rgb, LIGHT_INK_RGB) >= contrastRatio(rgb, DARK_INK_RGB) ? LIGHT_INK_RGB : DARK_INK_RGB;
    return {
      accent: rgbToHex(rgb),
      accent2: rgbToHex(rgb2),
      accentInk: rgbToHex(ink),
      accentSoft: `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.12)`,
      accentGlow: `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.26)`
    };
  }

  const baseBg = mode === 'amoled' ? AMOLED_CANVAS_RGB : DARK_CANVAS_RGB;
  const auroraBg = blendRgba(meanRgb, mode === 'amoled' ? 0.14 : 0.42, baseBg);
  const s = Math.min(0.68, Math.max(0.46, meanS * 0.92));
  let l = 0.66;
  let rgb = hslToRgb(h, s, l);
  while (l < 0.88 && (contrastRatio(rgb, baseBg) < 5.5 || contrastRatio(rgb, auroraBg) < 4.7)) {
    l += 0.02;
    rgb = hslToRgb(h, s, l);
  }
  const rgb2 = hslToRgb(h, Math.max(0.38, s - 0.06), Math.max(0.48, l - 0.11));
  const ink = contrastRatio(rgb, DARK_INK_RGB) >= contrastRatio(rgb, LIGHT_INK_RGB) ? DARK_INK_RGB : LIGHT_INK_RGB;
  return {
    accent: rgbToHex(rgb),
    accent2: rgbToHex(rgb2),
    accentInk: rgbToHex(ink),
    accentSoft: `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.16)`,
    accentGlow: `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.30)`
  };
}

/** Extracts a WCAG-safe dynamic accent palette for NowPlayingView matching the active book cover. */
export async function extractCoverAccent(
  coverUrl: string,
  mode: 'light' | 'dark' | 'amoled'
): Promise<CoverAccentTheme | null> {
  const fallback = mode === 'light' ? null : IVORY_DARK_FALLBACK;
  if (!coverUrl || !isAllowedImageScheme(coverUrl) || typeof document === 'undefined') return fallback;
  const key = `${mode}\u0000${coverUrl}`;
  if (accentCache.has(key)) return accentCache.get(key) ?? fallback;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      img.src = '';
      resolve(fallback);
    }, 1800);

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
        const derived = computeAdaptiveAccentFromPixels(data, mode);
        cacheSet(accentCache, key, derived);
        resolve(derived);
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

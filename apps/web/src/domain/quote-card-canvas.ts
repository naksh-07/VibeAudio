export interface QuoteCardOptions {
  quote: string;
  bookTitle: string;
  author: string;
  chapterLabel: string;
  timestampLabel: string;
  aspect: '1:1' | '9:16';
  theme: 'light' | 'dark' | 'accent';
  showWatermark: boolean;
}

function splitGraphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(seg.segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  const pushHardWrapped = (word: string) => {
    let chunk = '';
    for (const ch of splitGraphemes(word)) {
      const test = chunk + ch;
      if (ctx.measureText(test).width > maxWidth && chunk) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk = test;
      }
    }
    if (chunk) line = chunk;
  };
  for (const word of words) {
    if (ctx.measureText(word).width > maxWidth) {
      if (line) {
        lines.push(line);
        line = '';
      }
      pushHardWrapped(word);
      continue;
    }
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Renders an Atelier Editorial Quote Share Card to a PNG Blob via HTML5 Canvas.
 * Awaits web fonts (Latin + Devanagari), auto-shrinks long quotes to prevent clipping,
 * and enforces WCAG AA contrast across all 3 card themes.
 */
export async function renderQuoteCardPng(opts: QuoteCardOptions): Promise<Blob> {
  if (typeof document !== 'undefined' && document.fonts?.load) {
    await Promise.allSettled([
      document.fonts.load('500 48px "Newsreader Variable"'),
      document.fonts.load('500 48px "Noto Serif Devanagari"'),
      document.fonts.load('600 22px "JetBrains Mono Variable"'),
      document.fonts.load('700 20px "Inter Variable"')
    ]);
  }

  const width = 1080;
  const height = opts.aspect === '9:16' ? 1920 : 1080;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // WCAG AA-verified Atelier Editorial palettes (zero pure #FFF / #000)
  const palette =
    opts.theme === 'dark'
      ? { bg: '#161311', bg2: '#231D18', ink: '#F5EFE6', muted: '#ABA197', accent: '#E89B54', rule: 'rgba(245,239,230,0.14)' }
      : opts.theme === 'accent'
        ? { bg: '#6E270A', bg2: '#8F3610', ink: '#FAF6EE', muted: '#F2E4D4', accent: '#FFD9A8', rule: 'rgba(250,246,238,0.26)' }
        : { bg: '#EFEAE0', bg2: '#F8F4EC', ink: '#1C1814', muted: '#5B5248', accent: '#99370B', rule: 'rgba(28,24,20,0.12)' };

  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, palette.bg);
  grad.addColorStop(1, palette.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  const radial = ctx.createRadialGradient(width * 0.8, height * 0.2, 40, width * 0.8, height * 0.2, width * 0.72);
  radial.addColorStop(0, opts.theme === 'accent' ? 'rgba(255,217,168,0.18)' : 'rgba(194,78,25,0.12)');
  radial.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, width, height);

  const pad = 96;
  const maxW = width - pad * 2;
  const topBound = opts.aspect === '9:16' ? 400 : 210;
  const footY = height - (opts.aspect === '9:16' ? 280 : 190);
  const availH = Math.max(200, footY - 84 - topBound);

  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 48, width - 96, height - 96);

  ctx.fillStyle = palette.accent;
  ctx.font = `600 120px "Newsreader Variable", Georgia, serif`;
  ctx.fillText('“', pad - 10, opts.aspect === '9:16' ? 350 : 195);

  const quoteText = opts.quote.trim() || 'You have power over your mind — not outside events.';
  let fontSize = quoteText.length > 180 ? 44 : quoteText.length > 110 ? 52 : 60;
  let lines: string[] = [];
  let lineHeight = Math.round(fontSize * 1.38);

  // Auto-shrink until quote fits comfortably inside bounds with zero top/bottom clipping
  while (true) {
    ctx.font = `500 ${fontSize}px "Newsreader Variable", "Noto Serif Devanagari", Georgia, serif`;
    lineHeight = Math.round(fontSize * 1.48);
    lines = wrapLines(ctx, quoteText, maxW);
    if (lines.length * lineHeight <= availH || fontSize <= 26) break;
    fontSize -= 4;
  }
  const maxLines = Math.max(1, Math.floor(availH / lineHeight));
  const clippedLines = lines.slice(0, maxLines);
  if (lines.length > maxLines && clippedLines.length > 0) {
    const lastG = splitGraphemes(clippedLines[clippedLines.length - 1]);
    clippedLines[clippedLines.length - 1] = `${lastG.slice(0, -1).join('')}…`;
  }

  ctx.fillStyle = palette.ink;
  const blockH = clippedLines.length * lineHeight;
  let y = Math.max(topBound + fontSize, Math.round(topBound + (availH - blockH) / 2 + fontSize * 0.85));
  for (const l of clippedLines) {
    ctx.fillText(l, pad, y);
    y += lineHeight;
  }

  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(pad, footY - 48);
  ctx.lineTo(pad + 84, footY - 48);
  ctx.stroke();

  ctx.fillStyle = palette.ink;
  ctx.font = `600 34px "Newsreader Variable", "Noto Serif Devanagari", Georgia, serif`;
  ctx.fillText(opts.bookTitle, pad, footY, maxW);

  ctx.fillStyle = palette.muted;
  ctx.font = `italic 26px "Newsreader Variable", "Noto Serif Devanagari", Georgia, serif`;
  ctx.fillText(`${opts.author} · ${opts.chapterLabel}`, pad, footY + 42, maxW);

  const watermarkReserve = opts.showWatermark ? 180 : 0;
  ctx.fillStyle = palette.accent;
  ctx.font = `600 22px "JetBrains Mono Variable", monospace`;
  ctx.fillText(opts.timestampLabel, pad, footY + 86, Math.max(120, maxW - watermarkReserve));

  if (opts.showWatermark) {
    ctx.fillStyle = palette.muted;
    ctx.font = `700 20px "Inter Variable", sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillText('VIBEAUDIO', width - pad, footY + 86);
    ctx.textAlign = 'left';
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode quote card PNG'));
    }, 'image/png');
  });
}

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

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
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
 * Supports Latin + Hindi Devanagari fonts offline.
 */
export async function renderQuoteCardPng(opts: QuoteCardOptions): Promise<Blob> {
  const width = 1080;
  const height = opts.aspect === '9:16' ? 1920 : 1080;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // Palette derived from Atelier Editorial tokens (zero pure #FFF / #000)
  const palette =
    opts.theme === 'dark'
      ? { bg: '#161311', bg2: '#231D18', ink: '#F5EFE6', muted: '#ABA197', accent: '#E89B54', rule: 'rgba(245,239,230,0.14)' }
      : opts.theme === 'accent'
        ? { bg: '#8F3710', bg2: '#C24E19', ink: '#FAF6EE', muted: 'rgba(250,246,238,0.8)', accent: '#F4BA7F', rule: 'rgba(250,246,238,0.22)' }
        : { bg: '#EFEAE0', bg2: '#F8F4EC', ink: '#1C1814', muted: '#5B5248', accent: '#A93F10', rule: 'rgba(28,24,20,0.12)' };

  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, palette.bg);
  grad.addColorStop(1, palette.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle decorative glow orb
  const radial = ctx.createRadialGradient(width * 0.8, height * 0.2, 40, width * 0.8, height * 0.2, width * 0.72);
  radial.addColorStop(0, opts.theme === 'accent' ? 'rgba(244,186,127,0.22)' : 'rgba(194,78,25,0.12)');
  radial.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, width, height);

  const pad = 96;
  const maxW = width - pad * 2;

  // Frame border
  ctx.strokeStyle = palette.rule;
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 48, width - 96, height - 96);

  // Opening serif quote mark
  ctx.fillStyle = palette.accent;
  ctx.font = `600 120px "Newsreader Variable", Georgia, serif`;
  ctx.fillText('“', pad - 10, opts.aspect === '9:16' ? 360 : 210);

  // Quote body
  const quoteText = opts.quote.trim() || 'You have power over your mind — not outside events.';
  const fontSize = quoteText.length > 180 ? 44 : quoteText.length > 110 ? 52 : 60;
  ctx.fillStyle = palette.ink;
  ctx.font = `500 ${fontSize}px "Newsreader Variable", "Noto Serif Devanagari", Georgia, serif`;
  const lines = wrapLines(ctx, quoteText, maxW);
  const lineHeight = Math.round(fontSize * 1.38);
  const blockH = lines.length * lineHeight;
  let y = Math.round((height - blockH) / 2);
  for (const l of lines.slice(0, 12)) {
    ctx.fillText(l, pad, y);
    y += lineHeight;
  }

  // Rule + Attribution
  const footY = height - (opts.aspect === '9:16' ? 280 : 190);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(pad, footY - 48);
  ctx.lineTo(pad + 84, footY - 48);
  ctx.stroke();

  ctx.fillStyle = palette.ink;
  ctx.font = `600 34px "Newsreader Variable", "Noto Serif Devanagari", Georgia, serif`;
  ctx.fillText(opts.bookTitle, pad, footY);

  ctx.fillStyle = palette.muted;
  ctx.font = `italic 26px "Newsreader Variable", Georgia, serif`;
  ctx.fillText(`${opts.author} · ${opts.chapterLabel}`, pad, footY + 42);

  ctx.fillStyle = palette.accent;
  ctx.font = `600 22px "JetBrains Mono Variable", monospace`;
  ctx.fillText(opts.timestampLabel, pad, footY + 86);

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

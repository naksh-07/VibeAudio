import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const pdfjsLib = await import(
  path.join(repoRoot, 'apps/web/node_modules/pdfjs-dist/legacy/build/pdf.mjs').replace(/\\/g, '/').replace(/^([A-Za-z]:)/, 'file:///$1')
);

// Lightweight direct import of pure TS core helpers compiled via esbuild/tsx? No — inline a tiny loader via Vite's esbuild if available, or run via node --experimental-strip-types.
const coreKrutiUrl = new URL('../packages/core/src/kruti-dev.ts', import.meta.url);
const coreSyncUrl = new URL('../packages/core/src/ebook-sync.ts', import.meta.url);
const esbuild = require(path.join(repoRoot, 'apps/web/node_modules/esbuild'));

function loadTsModule(fileUrl) {
  const filePath = fileURLToPath(fileUrl);
  const src = fs.readFileSync(filePath, 'utf8');
  const out = esbuild.transformSync(src, { loader: 'ts', format: 'esm', target: 'es2022' });
  const tmp = path.join(repoRoot, 'apps/web/.tmp_' + path.basename(filePath, '.ts') + '.mjs');
  fs.writeFileSync(tmp, out.code, 'utf8');
  return tmp;
}

const tmpKruti = loadTsModule(coreKrutiUrl);
const tmpSync = loadTsModule(coreSyncUrl);

try {
  const { krutiDevToUnicode, looksLikeKrutiDev } = await import(`file:///${tmpKruti.replace(/\\/g, '/')}`);
  const { splitIntoSentences } = await import(`file:///${tmpSync.replace(/\\/g, '/')}`);

  async function extractPdfPages(pdfPath) {
    const data = new Uint8Array(fs.readFileSync(pdfPath));
    const doc = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      let buf = '';
      let lastY = null;
      const seenAt = new Set();
      for (const item of tc.items) {
        if (!('str' in item)) continue;
        const txt = item.str;
        const x = item.transform ? Math.round(item.transform[4] / 2) : 0;
        const y = item.transform ? Math.round(item.transform[5] / 2) : 0;
        // Skip faux-bold duplicate PDF text layers stacked at identical (x, y)
        const key = `${x}:${y}:${txt.trim()}`;
        if (txt.trim() && seenAt.has(key)) continue;
        if (txt.trim()) seenAt.add(key);
        if (lastY !== null && Math.abs(y - lastY) > 3) {
          buf += '\n';
        }
        buf += txt + (item.hasEOL ? '\n' : ' ');
        lastY = y;
      }
      pages.push({ pageNum: i, text: buf.replace(/[ \t]+/g, ' ').trim() });
    }
    return pages;
  }

  function buildChaptersFromEn(pages) {
    const chapters = [];
    const wordToNum = {
      ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10,
      ELEVEN: 11, TWELVE: 12, THIRTEEN: 13, FOURTEEN: 14, FIFTEEN: 15, SIXTEEN: 16, SEVENTEEN: 17
    };
    let current = null;
    for (const p of pages) {
      if (p.pageNum < 9) continue; // skip frontmatter
      const m = /CHAPTER\s+(ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN|ELEVEN|TWELVE|THIRTEEN|FOURTEEN|FIFTEEN|SIXTEEN|SEVENTEEN)\b/i.exec(p.text);
      if (m) {
        const num = wordToNum[m[1].toUpperCase()];
        if (num && (!current || num > current.chapterNum)) {
          if (current) chapters.push(current);
          const headingLine = p.text.split('\n').slice(0, 3).join(' ').replace(/—/g, '').trim();
          current = {
            chapterNum: num,
            title: `Chapter ${num}`,
            rawTitle: headingLine.slice(0, 80),
            sentences: []
          };
        }
      }
      if (!current) continue;
      const clean = p.text
        .replace(/(\w)[-]\s*(\w)/g, '$1$2')
        .replace(/^\d{1,4}\s+[A-Z][^\n]{2,40}\n+/, '')
        .replace(/\n+\d{1,4}\s+[A-Z][^\n]{2,40}$/, '')
        .trim();
      current.sentences.push(...splitIntoSentences(clean, current.chapterNum, p.pageNum, 'hp1en'));
    }
    if (current) chapters.push(current);
    return chapters.map((c) => ({ chapterNum: c.chapterNum, title: c.title, sentences: c.sentences }));
  }

  function buildChaptersFromHi(pages) {
    const chapters = [];
    const hiWords = [
      ['एक', 1], ['दो', 2], ['तीन', 3], ['चार', 4], ['पाँच', 5], ['पांच', 5], ['छह', 6], ['छः', 6], ['सात', 7],
      ['आठ', 8], ['नौ', 9], ['दस', 10], ['ग्यारह', 11], ['बारह', 12], ['तेरह', 13], ['चौदह', 14],
      ['पंद्रह', 15], ['पन्द्रह', 15], ['पंरह', 15], ['सोलह', 16], ['सत्रह', 17],
      ['1', 1], ['2', 2], ['3', 3], ['4', 4], ['5', 5], ['6', 6], ['7', 7], ['8', 8], ['9', 9],
      ['10', 10], ['11', 11], ['12', 12], ['13', 13], ['14', 14], ['15', 15], ['16', 16], ['17', 17]
    ];
    let current = null;
    const sample = pages.slice(2, 6).map((p) => p.text).join('\n');
    const isKruti = looksLikeKrutiDev(sample);
    console.log('[HP1-HI] Detected Kruti Dev 010:', isKruti);

    for (const p of pages) {
      if (p.pageNum < 3) continue; // skip cover + dedication
      const unicodeText = isKruti ? krutiDevToUnicode(p.text) : p.text;
      // Detect chapter header `अध्याय - एक` .. `सत्रह`
      const hdrMatch = /अध्याय\s*[-–—:]?\s*([\u0900-\u097F\d]+)/.exec(unicodeText);
      if (hdrMatch) {
        const cleanTok = hdrMatch[1].replace(/[ँं]/g, 'ं');
        const hit = hiWords.find(([w]) => cleanTok === w || cleanTok.startsWith(w));
        if (hit && (!current || hit[1] > current.chapterNum)) {
          if (current) chapters.push(current);
          current = { chapterNum: hit[1], title: `अध्याय ${hit[1]}`, sentences: [] };
        }
      }
      if (!current) {
        current = { chapterNum: 1, title: 'अध्याय 1', sentences: [] };
      }
      current.sentences.push(...splitIntoSentences(unicodeText, current.chapterNum, p.pageNum, 'hp1hi'));
    }
    if (current) chapters.push(current);
    return chapters;
  }

  const tgDir = 'C:\\Users\\Suraj\\Downloads\\Telegram Desktop';
  const outDir = path.join(repoRoot, 'docs', 'ebooks-generated');
  fs.mkdirSync(outDir, { recursive: true });

  const enPdf = path.join(tgDir, 'harry-potter-and-the-philosophers-stone-by-jk-rowling.pdf');
  const hiPdf = path.join(tgDir, 'ilide.info-01harry-potter-aur-paras-patthar-book-1-hindi-pr_5e4656907d627a53cfc41d0bab40d669.pdf');

  if (fs.existsSync(enPdf)) {
    const enPages = await extractPdfPages(enPdf);
    const enChapters = buildChaptersFromEn(enPages);
    const enDoc = {
      id: 'book_1:en',
      bookId: 'book_1',
      lang: 'en',
      format: 'json',
      title: "Harry Potter and the Philosopher's Stone",
      author: 'J.K. Rowling',
      sourceName: 'harry-potter-1-english.pdf',
      chapters: enChapters,
      updatedAt: new Date().toISOString()
    };
    const enOut = path.join(outDir, 'harry-potter-1-en.ebook.json');
    fs.writeFileSync(enOut, JSON.stringify(enDoc), 'utf8');
    console.log(`[HP1-EN] Wrote ${enChapters.length} chapters, ${enChapters.reduce((a, c) => a + c.sentences.length, 0)} sentences (${(fs.statSync(enOut).size / 1024).toFixed(0)} KB)`);
  }

  if (fs.existsSync(hiPdf)) {
    const hiPages = await extractPdfPages(hiPdf);
    const hiChapters = buildChaptersFromHi(hiPages);
    const hiDoc = {
      id: 'book_1:hi',
      bookId: 'book_1',
      lang: 'hi',
      format: 'json',
      title: 'हैरी पॉटर और पारस पत्थर',
      author: 'जे. के. रोलिंग',
      sourceName: 'harry-potter-1-hindi.pdf (Unicode fixed from Kruti Dev 010)',
      chapters: hiChapters,
      updatedAt: new Date().toISOString()
    };
    const hiOut = path.join(outDir, 'harry-potter-1-hi.ebook.json');
    fs.writeFileSync(hiOut, JSON.stringify(hiDoc), 'utf8');
    console.log(`[HP1-HI] Wrote ${hiChapters.length} chapters [${hiChapters.map((c) => c.chapterNum).join(',')}], ${hiChapters.reduce((a, c) => a + c.sentences.length, 0)} sentences (${(fs.statSync(hiOut).size / 1024).toFixed(0)} KB)`);
    console.log('[HP1-HI] Sample Ch1 s1:', hiChapters[0]?.sentences[0]?.text?.slice(0, 140));
    console.log('[HP1-HI] Sample Ch1 s2:', hiChapters[0]?.sentences[1]?.text?.slice(0, 140));
  }
} finally {
  if (fs.existsSync(tmpKruti)) fs.unlinkSync(tmpKruti);
  if (fs.existsSync(tmpSync)) fs.unlinkSync(tmpSync);
}

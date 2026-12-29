import {
  krutiDevToUnicode,
  looksLikeKrutiDev,
  matchChapterNumber,
  splitIntoSentences,
  type EbookAlignmentEntry,
  type EbookChapter,
  type EbookDocument,
  type EbookLang,
  type EbookSentence,
  type EbookSyncMap
} from '@vibeaudio/core';

export interface ParsedSmilPar {
  src: string;
  fragmentId: string;
  startMs: number;
  endMs: number;
}

/**
 * Parses EPUB3 SMIL Media Overlay clock values into milliseconds.
 * Supports `hh:mm:ss.fff`, `mm:ss.fff`, `12.5s`, `250ms`, `1.5min`, `0.5h`.
 */
export function parseSmilClockMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;

  if (s.includes(':')) {
    const parts = s.split(':').map((p) => Number(p));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 3) {
      return Math.round(((parts[0] * 3600) + (parts[1] * 60) + parts[2]) * 1000);
    }
    if (parts.length === 2) {
      return Math.round(((parts[0] * 60) + parts[1]) * 1000);
    }
    return null;
  }

  const unitMatch = /^(\d+(?:\.\d+)?)(ms|s|min|h)?$/.exec(s);
  if (!unitMatch) return null;
  const val = Number(unitMatch[1]);
  if (!Number.isFinite(val) || val < 0) return null;
  const unit = unitMatch[2] || 's';
  if (unit === 'ms') return Math.round(val);
  if (unit === 'min') return Math.round(val * 60_000);
  if (unit === 'h') return Math.round(val * 3_600_000);
  return Math.round(val * 1000);
}

/** Parses EPUB3 `.smil` Media Overlay XML into `<par>` text/audio time ranges. */
export function parseSmilXml(smilXml: string): ParsedSmilPar[] {
  if (!smilXml?.trim()) return [];
  const doc = new DOMParser().parseFromString(smilXml, 'application/xml');
  if (doc.querySelector('parsererror')) return [];
  const pars = Array.from(doc.getElementsByTagName('*')).filter((el) => el.localName === 'par');
  const out: ParsedSmilPar[] = [];
  for (const par of pars) {
    const children = Array.from(par.getElementsByTagName('*'));
    const textEl = children.find((el) => el.localName === 'text');
    const audioEl = children.find((el) => el.localName === 'audio');
    const rawSrc = textEl?.getAttribute('src')?.trim() || '';
    const startMs = parseSmilClockMs(audioEl?.getAttribute('clipBegin'));
    const endMs = parseSmilClockMs(audioEl?.getAttribute('clipEnd'));
    if (!rawSrc || startMs === null || endMs === null || endMs < startMs) continue;
    const hashIdx = rawSrc.indexOf('#');
    const src = (hashIdx >= 0 ? rawSrc.slice(0, hashIdx) : rawSrc).split('/').pop() || rawSrc;
    const fragmentId = hashIdx >= 0 ? rawSrc.slice(hashIdx + 1) : '';
    if (!fragmentId) continue;
    out.push({ src: decodeURIComponent(src), fragmentId: decodeURIComponent(fragmentId), startMs, endMs });
  }
  return out;
}

function resolveZipPath(baseDir: string, relativeHref: string): string {
  const combined = `${baseDir}${decodeURIComponent(relativeHref)}`.replace(/\\/g, '/');
  const parts: string[] = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

/**
 * Lazy-loaded ebook importer supporting:
 *  - Pre-built `.ebook.json` bundles (instant!)
 *  - Unicode & legacy Kruti Dev 010 `.pdf` (via `pdfjs-dist`, auto-converted to crisp Devanagari Unicode)
 *  - `.epub` (via `jszip` OPF spine + XHTML extraction + real EPUB3 `.smil` Media Overlays!)
 *  - `.sync.json` timestamp alignment sidecars
 */
export async function importEbookBundle(
  file: File,
  bookId: string,
  fallbackTitle: string,
  fallbackAuthor: string,
  preferredLang?: EbookLang
): Promise<{ doc: EbookDocument; syncMap: EbookSyncMap | null }> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.json')) {
    const raw = JSON.parse(await file.text()) as EbookDocument;
    if (!raw || !Array.isArray(raw.chapters)) {
      throw new Error('Invalid .ebook.json file');
    }
    const lang: EbookLang = raw.lang === 'hi' ? 'hi' : 'en';
    return {
      doc: {
        ...raw,
        id: `${bookId}:${lang}`,
        bookId,
        lang,
        updatedAt: new Date().toISOString()
      },
      syncMap: null
    };
  }

  if (lower.endsWith('.epub')) {
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const containerXml = await zip.file('META-INF/container.xml')?.async('text');
    let opfPath = 'OEBPS/content.opf';
    if (containerXml) {
      const m = /full-path="([^"]+)"/i.exec(containerXml);
      if (m) opfPath = m[1];
    }
    const opfXml = (await zip.file(opfPath)?.async('text')) || '';
    const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
    const doc = new DOMParser().parseFromString(opfXml, 'application/xml');
    const title = doc.getElementsByTagNameNS('*', 'title')[0]?.textContent?.trim() || fallbackTitle;
    const author = doc.getElementsByTagNameNS('*', 'creator')[0]?.textContent?.trim() || fallbackAuthor;
    const langRaw = (doc.getElementsByTagNameNS('*', 'language')[0]?.textContent || '').toLowerCase();
    const lang: EbookLang = preferredLang || (langRaw.startsWith('hi') ? 'hi' : 'en');

    const manifest = new Map<string, { href: string; mediaType: string; overlayId?: string }>();
    const smilByFile = new Map<string, ParsedSmilPar[]>();
    Array.from(doc.getElementsByTagNameNS('*', 'item')).forEach((it) => {
      const id = it.getAttribute('id');
      const href = it.getAttribute('href');
      if (id && href) {
        manifest.set(id, {
          href,
          mediaType: it.getAttribute('media-type') || '',
          overlayId: it.getAttribute('media-overlay') || undefined
        });
      }
    });

    // Pre-parse every SMIL media overlay listed in the manifest (fallback index by XHTML basename)
    for (const item of manifest.values()) {
      if (item.mediaType.includes('smil') || item.href.toLowerCase().endsWith('.smil')) {
        const smilEntry = zip.file(resolveZipPath(opfDir, item.href));
        if (!smilEntry) continue;
        const pars = parseSmilXml(await smilEntry.async('text'));
        for (const p of pars) {
          const list = smilByFile.get(p.src) || [];
          list.push(p);
          smilByFile.set(p.src, list);
        }
      }
    }

    const spineRefs = Array.from(doc.getElementsByTagNameNS('*', 'itemref')).map((r) => r.getAttribute('idref')).filter(Boolean) as string[];
    const chapters: EbookChapter[] = [];
    const chapterAlignments: Record<number, EbookAlignmentEntry[]> = {};
    let totalSmilEntries = 0;
    let chNum = 1;

    for (const ref of spineRefs) {
      const item = manifest.get(ref);
      if (!item) continue;
      const entryPath = resolveZipPath(opfDir, item.href);
      const entry = zip.file(entryPath);
      if (!entry) continue;
      const html = await entry.async('text');
      const xdoc = new DOMParser().parseFromString(html, 'text/html');
      const text = (xdoc.body?.innerText || xdoc.body?.textContent || '').trim();
      if (text.length < 80) continue;
      const heading = xdoc.querySelector('h1,h2,h3')?.textContent?.trim() || `Chapter ${chNum}`;
      const matched = matchChapterNumber(heading) ?? chNum;

      // Resolve SMIL overlay either via explicit manifest `media-overlay` id or filename index
      let chapterPars: ParsedSmilPar[] = [];
      if (item.overlayId) {
        const ovItem = manifest.get(item.overlayId);
        if (ovItem) {
          const smilEntry = zip.file(resolveZipPath(opfDir, ovItem.href));
          if (smilEntry) chapterPars = parseSmilXml(await smilEntry.async('text'));
        }
      }
      if (chapterPars.length === 0) {
        const xhtmlBase = decodeURIComponent(item.href).split('/').pop() || item.href;
        chapterPars = smilByFile.get(xhtmlBase) || [];
      }

      if (chapterPars.length > 0) {
        const sentences: EbookSentence[] = [];
        const aligns: EbookAlignmentEntry[] = [];
        for (const p of chapterPars) {
          const node = xdoc.getElementById(p.fragmentId);
          const segText = (node?.textContent || '').replace(/\s+/g, ' ').trim();
          if (!segText) continue;
          const sid = `ep_${lang}_c${matched}_${p.fragmentId}`;
          sentences.push({ id: sid, chapterNum: matched, text: segText, pageNum: chNum, startMs: p.startMs, endMs: p.endMs });
          aligns.push({ sentenceId: sid, startMs: p.startMs, endMs: p.endMs });
        }
        if (sentences.length > 0) {
          chapters.push({ chapterNum: matched, title: heading.slice(0, 64), sentences });
          chapterAlignments[matched] = aligns;
          totalSmilEntries += aligns.length;
          chNum = matched + 1;
          continue;
        }
      }

      chapters.push({
        chapterNum: matched,
        title: heading.slice(0, 64),
        sentences: splitIntoSentences(text, matched, chNum, `ep_${lang}`)
      });
      chNum = matched + 1;
    }

    const syncMap: EbookSyncMap | null = totalSmilEntries > 0
      ? {
          schemaVersion: 1,
          key: `${bookId}:${lang}`,
          bookId,
          lang,
          source: 'smil',
          chapterAlignments,
          updatedAt: new Date().toISOString()
        }
      : null;

    return {
      doc: {
        id: `${bookId}:${lang}`,
        bookId,
        lang,
        format: 'epub',
        title,
        author,
        sourceName: syncMap ? `${file.name} (EPUB3 SMIL)` : file.name,
        chapters,
        updatedAt: new Date().toISOString()
      },
      syncMap
    };
  }

  if (lower.endsWith('.pdf')) {
    const pdfjs = await import('pdfjs-dist');
    // Disable external CDN worker fetch inside offline WebView (safe main-thread parse fallback)
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const rawPages: Array<{ pageNum: number; text: string }> = [];
    for (let i = 1; i <= pdf.numPages; i += 1) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      const text = tc.items
        .map((it) => ('str' in it ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      rawPages.push({ pageNum: i, text });
    }
    const sample = rawPages.slice(0, 8).map((p) => p.text).join(' ');
    const isKruti = looksLikeKrutiDev(sample);
    const hasDev = /[\u0900-\u097F]/.test(sample);
    const lang: EbookLang = preferredLang || (isKruti || hasDev || lower.includes('hindi') ? 'hi' : 'en');

    const chapters: EbookChapter[] = [];
    let current: EbookChapter | null = null;
    for (const p of rawPages) {
      if (!p.text) continue;
      const cleanText = isKruti ? krutiDevToUnicode(p.text) : p.text;
      const detectedNum = matchChapterNumber(cleanText.slice(0, 100));
      if (detectedNum && (!current || detectedNum > current.chapterNum)) {
        if (current) chapters.push(current);
        current = { chapterNum: detectedNum, title: lang === 'hi' ? `अध्याय ${detectedNum}` : `Chapter ${detectedNum}`, sentences: [] };
      }
      if (!current) {
        current = { chapterNum: 1, title: lang === 'hi' ? 'अध्याय 1' : 'Chapter 1', sentences: [] };
      }
      current.sentences.push(...splitIntoSentences(cleanText, current.chapterNum, p.pageNum, `pdf_${lang}`));
    }
    if (current) chapters.push(current);

    return {
      doc: {
        id: `${bookId}:${lang}`,
        bookId,
        lang,
        format: 'pdf',
        title: fallbackTitle,
        author: fallbackAuthor,
        sourceName: isKruti ? `${file.name} (Unicode converted)` : file.name,
        chapters,
        updatedAt: new Date().toISOString()
      },
      syncMap: null
    };
  }

  throw new Error('Unsupported ebook format (use .epub, .pdf, or .ebook.json)');
}

export async function importEbookFile(
  file: File,
  bookId: string,
  fallbackTitle: string,
  fallbackAuthor: string,
  preferredLang?: EbookLang
): Promise<EbookDocument> {
  const { doc } = await importEbookBundle(file, bookId, fallbackTitle, fallbackAuthor, preferredLang);
  return doc;
}

export async function importSyncMapFile(file: File, bookId: string, lang: EbookLang): Promise<EbookSyncMap> {
  const raw = JSON.parse(await file.text()) as Partial<EbookSyncMap>;
  if (!raw || !raw.chapterAlignments) {
    throw new Error('Invalid .sync.json file');
  }
  return {
    schemaVersion: 1,
    key: `${bookId}:${lang}`,
    bookId,
    lang,
    source: raw.source || 'imported',
    chapterAlignments: raw.chapterAlignments,
    updatedAt: new Date().toISOString()
  };
}

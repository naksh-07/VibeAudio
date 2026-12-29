import {
  krutiDevToUnicode,
  looksLikeKrutiDev,
  matchChapterNumber,
  splitIntoSentences,
  type EbookChapter,
  type EbookDocument,
  type EbookLang,
  type EbookSyncMap
} from '@vibeaudio/core';

/**
 * Lazy-loaded ebook importer supporting:
 *  - Pre-built `.ebook.json` bundles (instant!)
 *  - Unicode & legacy Kruti Dev 010 `.pdf` (via `pdfjs-dist`, auto-converted to crisp Devanagari Unicode)
 *  - `.epub` (via `jszip` OPF spine + XHTML extraction + basic SMIL timing hook)
 *  - `.sync.json` timestamp alignment sidecars
 */
export async function importEbookFile(
  file: File,
  bookId: string,
  fallbackTitle: string,
  fallbackAuthor: string,
  preferredLang?: EbookLang
): Promise<EbookDocument> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.json')) {
    const raw = JSON.parse(await file.text()) as EbookDocument;
    if (!raw || !Array.isArray(raw.chapters)) {
      throw new Error('Invalid .ebook.json file');
    }
    const lang: EbookLang = raw.lang === 'hi' ? 'hi' : 'en';
    return {
      ...raw,
      id: `${bookId}:${lang}`,
      bookId,
      lang,
      updatedAt: new Date().toISOString()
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

    const manifest = new Map<string, string>();
    Array.from(doc.getElementsByTagNameNS('*', 'item')).forEach((it) => {
      const id = it.getAttribute('id');
      const href = it.getAttribute('href');
      if (id && href) manifest.set(id, href);
    });

    const spineRefs = Array.from(doc.getElementsByTagNameNS('*', 'itemref')).map((r) => r.getAttribute('idref')).filter(Boolean) as string[];
    const chapters: EbookChapter[] = [];
    let chNum = 1;
    for (const ref of spineRefs) {
      const href = manifest.get(ref);
      if (!href) continue;
      const entry = zip.file(opfDir + decodeURIComponent(href));
      if (!entry) continue;
      const html = await entry.async('text');
      const xdoc = new DOMParser().parseFromString(html, 'text/html');
      const text = (xdoc.body?.innerText || xdoc.body?.textContent || '').trim();
      if (text.length < 80) continue;
      const heading = xdoc.querySelector('h1,h2,h3')?.textContent?.trim() || `Chapter ${chNum}`;
      const matched = matchChapterNumber(heading) ?? chNum;
      chapters.push({
        chapterNum: matched,
        title: heading.slice(0, 64),
        sentences: splitIntoSentences(text, matched, chNum, `ep_${lang}`)
      });
      chNum = matched + 1;
    }

    return {
      id: `${bookId}:${lang}`,
      bookId,
      lang,
      format: 'epub',
      title,
      author,
      sourceName: file.name,
      chapters,
      updatedAt: new Date().toISOString()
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
      id: `${bookId}:${lang}`,
      bookId,
      lang,
      format: 'pdf',
      title: fallbackTitle,
      author: fallbackAuthor,
      sourceName: isKruti ? `${file.name} (Unicode converted)` : file.name,
      chapters,
      updatedAt: new Date().toISOString()
    };
  }

  throw new Error('Unsupported ebook format (use .epub, .pdf, or .ebook.json)');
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

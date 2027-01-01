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
  audioSrc?: string;
  startMs: number;
  endMs: number;
}

const MAX_ZIP_ENTRIES = 500;
const MAX_ZIP_ENTRY_BYTES = 5 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 40 * 1024 * 1024;

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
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

/** Parses EPUB3 `.smil` Media Overlay XML into `<par>` text/audio time ranges (preserving `audioSrc` & path). */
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
    const filePart = hashIdx >= 0 ? rawSrc.slice(0, hashIdx) : rawSrc;
    const fragmentId = hashIdx >= 0 ? rawSrc.slice(hashIdx + 1) : '';
    if (!fragmentId) continue;
    const audioSrc = audioEl?.getAttribute('src')?.trim() || undefined;
    out.push({
      src: safeDecode(filePart).replace(/^\/+/, ''),
      fragmentId: safeDecode(fragmentId),
      audioSrc: audioSrc ? safeDecode(audioSrc) : undefined,
      startMs,
      endMs
    });
  }
  return out;
}

function resolveZipPath(baseDir: string, relativeHref: string): string {
  const decoded = safeDecode(relativeHref).replace(/\\/g, '/').replace(/^\/+/, '');
  const combined = relativeHref.startsWith('/') ? decoded : `${baseDir}${decoded}`;
  const parts: string[] = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

const MAX_OUTER_EBOOK_BYTES = 50 * 1024 * 1024;
const MAX_OUTER_JSON_BYTES = 15 * 1024 * 1024;
const MAX_PDF_PAGES = 2500;

async function readZipTextSafe(
  entry: {
    async: (type: 'uint8array') => Promise<Uint8Array>;
    internalStream?: (type: 'uint8array') => {
      on: (event: string, cb: (data: unknown) => void) => unknown;
      resume: () => void;
      pause?: () => void;
    };
  },
  tracker: { totalBytes: number }
): Promise<string> {
  if (typeof entry.internalStream === 'function') {
    const chunks: Uint8Array[] = [];
    let entryBytes = 0;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const stream = entry.internalStream!('uint8array');
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        try { stream.pause?.(); } catch { /* ignore */ }
        reject(err);
      };
      stream.on('data', (chunk) => {
        if (settled || !(chunk instanceof Uint8Array)) return;
        entryBytes += chunk.byteLength;
        tracker.totalBytes += chunk.byteLength;
        if (entryBytes > MAX_ZIP_ENTRY_BYTES) {
          fail(new Error('EPUB entry exceeds 5 MB safety cap'));
          return;
        }
        if (tracker.totalBytes > MAX_ZIP_TOTAL_BYTES) {
          fail(new Error('EPUB uncompressed content exceeds 40 MB safety cap'));
          return;
        }
        chunks.push(chunk);
      });
      stream.on('error', (e) => fail(e instanceof Error ? e : new Error('EPUB decompression error')));
      stream.on('end', () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      });
      stream.resume();
    });
    const merged = new Uint8Array(entryBytes);
    let offset = 0;
    for (const ch of chunks) {
      merged.set(ch, offset);
      offset += ch.byteLength;
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(merged);
  }
  const bytes = await entry.async('uint8array');
  if (bytes.byteLength > MAX_ZIP_ENTRY_BYTES) {
    throw new Error('EPUB entry exceeds 5 MB safety cap');
  }
  tracker.totalBytes += bytes.byteLength;
  if (tracker.totalBytes > MAX_ZIP_TOTAL_BYTES) {
    throw new Error('EPUB uncompressed content exceeds 40 MB safety cap');
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

const TOC_NOISE_RE = /\b(title\s*page|cover|welcome|extras|meet the author|about the author|also by|preview of|about orbit|newsletter|copyright|acknowledg[e]?ments?|dedication|table of contents|contents|colophon)\b/i;

interface TocAnchorEntry {
  filePath: string;
  anchorId: string;
  title: string;
  isNoise: boolean;
}

/**
 * Parses EPUB2 `toc.ncx` or EPUB3 `nav.xhtml` anchor entries in reading order.
 * Preserves parent story title when leaf items are Roman/Arabic part numbers (e.g. `THE BOUNDS OF REASON · I`),
 * and deduplicates identical `file#anchor` targets in favor of the more specific leaf title.
 */
function parseEpubTocAnchors(tocXml: string, tocDir: string, isNavXhtml: boolean): TocAnchorEntry[] {
  const rawEntries: TocAnchorEntry[] = [];
  const doc = new DOMParser().parseFromString(tocXml, isNavXhtml ? 'text/html' : 'application/xml');
  if (doc.querySelector('parsererror')) return [];

  const pushEntry = (rawHref: string, rawLabel: string, parentLabel?: string) => {
    const label = rawLabel.replace(/\s+/g, ' ').trim();
    if (!rawHref || !label) return;
    const hashIdx = rawHref.indexOf('#');
    const filePart = hashIdx >= 0 ? rawHref.slice(0, hashIdx) : rawHref;
    const anchorId = hashIdx >= 0 ? safeDecode(rawHref.slice(hashIdx + 1).trim()) : '';
    const filePath = resolveZipPath(tocDir, filePart);
    const isRomanOrDigit = /^(?:[ivxlcdm]+|\d+)$/i.test(label);
    const fullTitle = isRomanOrDigit && parentLabel && !TOC_NOISE_RE.test(parentLabel)
      ? `${parentLabel} · ${label}`
      : label;
    const isNoise = TOC_NOISE_RE.test(label) || (parentLabel ? TOC_NOISE_RE.test(parentLabel) : false);
    const key = `${filePath}#${anchorId}`;
    const prev = rawEntries[rawEntries.length - 1];
    if (prev && `${prev.filePath}#${prev.anchorId}` === key) {
      // Prefer the more specific leaf label (e.g. "THE BOUNDS OF REASON · I" over "THE BOUNDS OF REASON")
      rawEntries[rawEntries.length - 1] = { filePath, anchorId, title: fullTitle, isNoise: prev.isNoise || isNoise };
    } else {
      rawEntries.push({ filePath, anchorId, title: fullTitle, isNoise });
    }
  };

  if (isNavXhtml) {
    const navs = Array.from(doc.querySelectorAll('nav'));
    const tocNav = navs.find((n) => (n.getAttribute('epub:type') || n.getAttribute('role') || '').includes('toc')) || navs[0];
    if (!tocNav) return [];
    const walkList = (ul: Element, parentLabel?: string) => {
      for (const li of Array.from(ul.children)) {
        if (li.localName !== 'li') continue;
        const a = Array.from(li.children).find((c) => c.localName === 'a');
        const label = a?.textContent || '';
        const href = a?.getAttribute('href') || '';
        if (href && label) pushEntry(href, label, parentLabel);
        const sub = Array.from(li.children).find((c) => c.localName === 'ol' || c.localName === 'ul');
        if (sub) walkList(sub, label.trim() || parentLabel);
      }
    };
    const rootList = tocNav.querySelector('ol, ul');
    if (rootList) walkList(rootList);
    return rawEntries;
  }

  const walkNavPoint = (np: Element, parentLabel?: string) => {
    const navLabel = Array.from(np.children).find((c) => c.localName === 'navLabel');
    const textEl = navLabel ? Array.from(navLabel.children).find((c) => c.localName === 'text') : undefined;
    const contentEl = Array.from(np.children).find((c) => c.localName === 'content');
    const label = textEl?.textContent?.trim() || '';
    const src = contentEl?.getAttribute('src')?.trim() || '';
    if (src && label) pushEntry(src, label, parentLabel);
    const childPoints = Array.from(np.children).filter((c) => c.localName === 'navPoint');
    for (const child of childPoints) {
      walkNavPoint(child, label || parentLabel);
    }
  };
  const navMap = Array.from(doc.getElementsByTagName('*')).find((el) => el.localName === 'navMap');
  if (!navMap) return [];
  for (const child of Array.from(navMap.children)) {
    if (child.localName === 'navPoint') walkNavPoint(child);
  }
  return rawEntries;
}

function extractFragmentText(frag: DocumentFragment | HTMLElement): string {
  const holder = document.createElement('div');
  holder.appendChild(frag.cloneNode(true));
  holder.querySelectorAll('script,style,noscript,svg,iframe,object,embed').forEach((n) => n.remove());
  holder.querySelectorAll('p,div,h1,h2,h3,h4,h5,h6,li,br,blockquote').forEach((el) => {
    el.appendChild(document.createTextNode('\n'));
  });
  return (holder.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
}

function splitHtmlDocByAnchors(
  xdoc: Document,
  anchors: TocAnchorEntry[]
): { leadingText: string; sections: Array<{ entry: TocAnchorEntry; text: string }> } {
  if (!xdoc.body || anchors.length === 0) {
    return { leadingText: '', sections: [] };
  }
  const resolved: Array<{ entry: TocAnchorEntry; el: Element }> = [];
  for (const entry of anchors) {
    if (!entry.anchorId) continue;
    const el = xdoc.getElementById(entry.anchorId);
    if (!el || !xdoc.body.contains(el)) continue;
    // Skip duplicate DOM positions
    if (resolved.length > 0 && resolved[resolved.length - 1].el === el) {
      resolved[resolved.length - 1] = { entry, el };
      continue;
    }
    resolved.push({ entry, el });
  }
  if (resolved.length === 0) {
    return { leadingText: '', sections: [] };
  }

  let leadingText = '';
  try {
    const pre = xdoc.createRange();
    pre.setStart(xdoc.body, 0);
    pre.setEndBefore(resolved[0].el);
    leadingText = extractFragmentText(pre.cloneContents());
  } catch {
    leadingText = '';
  }

  const sections: Array<{ entry: TocAnchorEntry; text: string }> = [];
  for (let i = 0; i < resolved.length; i += 1) {
    const cur = resolved[i];
    const next = resolved[i + 1];
    let text = '';
    try {
      const range = xdoc.createRange();
      range.setStartBefore(cur.el);
      if (next) {
        range.setEndBefore(next.el);
      } else {
        range.setEnd(xdoc.body, xdoc.body.childNodes.length);
      }
      text = extractFragmentText(range.cloneContents());
    } catch {
      text = '';
    }
    sections.push({ entry: cur.entry, text });
  }
  return { leadingText, sections };
}

function extractReadableHtmlText(html: string): { heading: string; text: string; doc: Document } {
  const xdoc = new DOMParser().parseFromString(html, 'text/html');
  const heading = xdoc.querySelector('h1,h2,h3')?.textContent?.trim() || '';
  if (xdoc.body) {
    xdoc.body.querySelectorAll('script,style,noscript,svg,iframe,object,embed').forEach((n) => n.remove());
    xdoc.body.querySelectorAll('p,div,h1,h2,h3,h4,h5,h6,li,br,blockquote').forEach((el) => {
      el.appendChild(xdoc.createTextNode('\n'));
    });
  }
  const text = (xdoc.body?.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  return { heading, text, doc: xdoc };
}

/**
 * Lazy-loaded ebook importer supporting:
 *  - Pre-built `.ebook.json` bundles (instant!)
 *  - Unicode & legacy Kruti Dev 010 `.pdf` (via `pdfjs-dist` with bundled offline cmaps/standard_fonts)
 *  - `.epub` (via `jszip` with zip-bomb caps + XHTML block separation + full-path EPUB3 `.smil`)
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
    if (file.size > MAX_OUTER_JSON_BYTES) {
      throw new Error('Ebook JSON exceeds 15 MB safety cap');
    }
    const raw = JSON.parse(await file.text()) as Partial<EbookDocument>;
    if (!raw || !Array.isArray(raw.chapters)) {
      throw new Error('Invalid .ebook.json file');
    }
    const lang: EbookLang = raw.lang === 'hi' ? 'hi' : 'en';
    return {
      doc: {
        id: `${bookId}:${lang}`,
        bookId,
        lang,
        format: 'json',
        title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : fallbackTitle,
        author: typeof raw.author === 'string' && raw.author.trim() ? raw.author.trim() : fallbackAuthor,
        coverUrl: typeof raw.coverUrl === 'string' ? raw.coverUrl : undefined,
        sourceName: typeof raw.sourceName === 'string' ? raw.sourceName : file.name,
        chapters: raw.chapters,
        updatedAt: new Date().toISOString()
      },
      syncMap: null
    };
  }

  if (lower.endsWith('.epub')) {
    if (file.size > MAX_OUTER_EBOOK_BYTES) {
      throw new Error('EPUB file exceeds 50 MB safety cap');
    }
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const entryNames = Object.keys(zip.files);
    if (entryNames.length > MAX_ZIP_ENTRIES) {
      throw new Error(`EPUB has too many archive entries (>${MAX_ZIP_ENTRIES})`);
    }
    const tracker = { totalBytes: 0 };

    const containerEntry = zip.file('META-INF/container.xml');
    const containerXml = containerEntry ? await readZipTextSafe(containerEntry, tracker) : '';
    let opfPath = 'OEBPS/content.opf';
    if (containerXml) {
      const cDoc = new DOMParser().parseFromString(containerXml, 'application/xml');
      if (!cDoc.querySelector('parsererror')) {
        const rootfile = Array.from(cDoc.getElementsByTagName('*')).find((el) => el.localName === 'rootfile');
        const fp = rootfile?.getAttribute('full-path')?.trim();
        if (fp) opfPath = fp.replace(/^\/+/, '');
      } else {
        const m = /full-path=["']([^"']+)["']/i.exec(containerXml);
        if (m) opfPath = m[1].replace(/^\/+/, '');
      }
    }
    const opfEntry = zip.file(opfPath);
    const opfXml = opfEntry ? await readZipTextSafe(opfEntry, tracker) : '';
    const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
    const doc = new DOMParser().parseFromString(opfXml, 'application/xml');
    const title = doc.getElementsByTagNameNS('*', 'title')[0]?.textContent?.trim() || fallbackTitle;
    const author = doc.getElementsByTagNameNS('*', 'creator')[0]?.textContent?.trim() || fallbackAuthor;
    const langRaw = (doc.getElementsByTagNameNS('*', 'language')[0]?.textContent || '').toLowerCase();
    const lang: EbookLang = preferredLang || (langRaw.startsWith('hi') ? 'hi' : 'en');

    const manifest = new Map<string, { href: string; mediaType: string; overlayId?: string }>();
    const smilByPath = new Map<string, ParsedSmilPar[]>();
    const smilByBase = new Map<string, ParsedSmilPar[]>();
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

    for (const item of manifest.values()) {
      if (item.mediaType.includes('smil') || item.href.toLowerCase().endsWith('.smil')) {
        const smilFullPath = resolveZipPath(opfDir, item.href);
        const smilEntry = zip.file(smilFullPath);
        if (!smilEntry) continue;
        const smilDir = smilFullPath.includes('/') ? smilFullPath.slice(0, smilFullPath.lastIndexOf('/') + 1) : '';
        const pars = parseSmilXml(await readZipTextSafe(smilEntry, tracker));
        for (const p of pars) {
          const resolvedSrc = resolveZipPath(smilDir, p.src);
          const listPath = smilByPath.get(resolvedSrc) || [];
          listPath.push(p);
          smilByPath.set(resolvedSrc, listPath);

          const base = resolvedSrc.split('/').pop() || resolvedSrc;
          const listBase = smilByBase.get(base) || [];
          listBase.push(p);
          smilByBase.set(base, listBase);
        }
      }
    }

    const spineRefs = Array.from(doc.getElementsByTagNameNS('*', 'itemref')).map((r) => r.getAttribute('idref')).filter(Boolean) as string[];
    const chapters: EbookChapter[] = [];
    const chapterAlignments: Record<number, EbookAlignmentEntry[]> = {};
    let totalSmilEntries = 0;
    let chNum = 1;

    // Smart TOC anchor splitting for Calibre-split / omnibus EPUBs (e.g., 4 giant HTML files with 48 real toc.ncx sections)
    const hasSmil = smilByPath.size > 0 || smilByBase.size > 0 || Array.from(manifest.values()).some((m) => Boolean(m.overlayId));
    let usedTocSplit = false;
    if (!hasSmil && spineRefs.length <= 12) {
      let tocItem: { href: string; isNavXhtml: boolean } | null = null;
      for (const item of manifest.values()) {
        if (item.mediaType === 'application/x-dtbncx+xml' || item.href.toLowerCase().endsWith('.ncx')) {
          tocItem = { href: item.href, isNavXhtml: false };
          break;
        }
      }
      if (!tocItem) {
        const navEl = Array.from(doc.getElementsByTagNameNS('*', 'item')).find((it) =>
          (it.getAttribute('properties') || '').split(/\s+/).includes('nav')
        );
        const navHref = navEl?.getAttribute('href');
        if (navHref) tocItem = { href: navHref, isNavXhtml: true };
      }
      if (tocItem) {
        const tocFullPath = resolveZipPath(opfDir, tocItem.href);
        const tocEntry = zip.file(tocFullPath);
        if (tocEntry) {
          const tocDir = tocFullPath.includes('/') ? tocFullPath.slice(0, tocFullPath.lastIndexOf('/') + 1) : '';
          const tocXml = await readZipTextSafe(tocEntry, tracker);
          const allAnchors = parseEpubTocAnchors(tocXml, tocDir, tocItem.isNavXhtml);
          const storyAnchors = allAnchors.filter((a) => !a.isNoise);
          if (storyAnchors.length > spineRefs.length && storyAnchors.length <= 300) {
            const byFile = new Map<string, TocAnchorEntry[]>();
            for (const a of allAnchors) {
              if (!a.anchorId) continue;
              const arr = byFile.get(a.filePath) || [];
              arr.push(a);
              byFile.set(a.filePath, arr);
            }
            const splitSections: Array<{ title: string; text: string; isNoise: boolean }> = [];
            for (const ref of spineRefs) {
              const item = manifest.get(ref);
              if (!item) continue;
              const entryPath = resolveZipPath(opfDir, item.href);
              const entry = zip.file(entryPath);
              if (!entry) continue;
              const html = await readZipTextSafe(entry, tracker);
              const fileAnchors = byFile.get(entryPath);
              if (fileAnchors && fileAnchors.length > 0) {
                const xdoc = new DOMParser().parseFromString(html, 'text/html');
                const { leadingText, sections } = splitHtmlDocByAnchors(xdoc, fileAnchors);
                if (sections.length > 0) {
                  if (leadingText.length >= 40 && splitSections.length > 0 && !splitSections[splitSections.length - 1].isNoise) {
                    splitSections[splitSections.length - 1].text += `\n${leadingText}`;
                  }
                  for (const sec of sections) {
                    splitSections.push({ title: sec.entry.title, text: sec.text, isNoise: sec.entry.isNoise });
                  }
                  continue;
                }
              }
              const { heading: rawHeading, text } = extractReadableHtmlText(html);
              if (text.length >= 40 && splitSections.length > 0 && !splitSections[splitSections.length - 1].isNoise) {
                // Only append untitled continuation files, skip tiny cover/outline files
                if (!rawHeading || TOC_NOISE_RE.test(rawHeading)) continue;
                splitSections[splitSections.length - 1].text += `\n${text}`;
              }
            }
            const usable = splitSections.filter((s) => !s.isNoise && s.text.trim().length >= 80);
            if (usable.length > spineRefs.length) {
              usedTocSplit = true;
              usable.forEach((sec, idx) => {
                const num = idx + 1;
                chapters.push({
                  chapterNum: num,
                  title: sec.title.slice(0, 64),
                  sentences: splitIntoSentences(sec.text, num, num, `ep_${lang}`)
                });
              });
            }
          }
        }
      }
    }

    if (!usedTocSplit) {
    for (const ref of spineRefs) {
      const item = manifest.get(ref);
      if (!item) continue;
      const entryPath = resolveZipPath(opfDir, item.href);
      const entry = zip.file(entryPath);
      if (!entry) continue;
      const html = await readZipTextSafe(entry, tracker);
      const { heading: rawHeading, text, doc: xdoc } = extractReadableHtmlText(html);
      if (text.length < 80) continue;
      const heading = rawHeading || `Chapter ${chNum}`;
      const matchedNum = matchChapterNumber(heading);
      const isFrontMatter = /\b(prologue|preface|foreword|introduction|copyright|dedication|contents)\b/i.test(heading) ||
        heading.includes('प्रस्तावना') || heading.includes('परिचय');
      const matched = matchedNum !== null ? matchedNum : (chapters.length === 0 && isFrontMatter ? 0 : chNum);

      let chapterPars: ParsedSmilPar[] = [];
      if (item.overlayId) {
        const ovItem = manifest.get(item.overlayId);
        if (ovItem) {
          const smilFullPath = resolveZipPath(opfDir, ovItem.href);
          const smilEntry = zip.file(smilFullPath);
          if (smilEntry) {
            const smilDir = smilFullPath.includes('/') ? smilFullPath.slice(0, smilFullPath.lastIndexOf('/') + 1) : '';
            const allPars = parseSmilXml(await readZipTextSafe(smilEntry, tracker));
            const exactMatches = allPars.filter((p) => resolveZipPath(smilDir, p.src) === entryPath);
            if (exactMatches.length > 0) {
              chapterPars = exactMatches;
            } else {
              const entryBase = entryPath.split('/').pop() || entryPath;
              chapterPars = allPars.filter((p) => (resolveZipPath(smilDir, p.src).split('/').pop() || p.src) === entryBase);
            }
          }
        }
      }
      if (chapterPars.length === 0) {
        chapterPars = smilByPath.get(entryPath) || smilByBase.get(entryPath.split('/').pop() || entryPath) || [];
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
          if (!(matched in chapterAlignments)) {
            chapterAlignments[matched] = aligns;
            totalSmilEntries += aligns.length;
          }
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

  if (lower.endsWith('.txt') || file.type === 'text/plain') {
    if (file.size > MAX_OUTER_JSON_BYTES) {
      throw new Error('Text ebook exceeds 15 MB safety cap');
    }
    const rawText = (await file.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const isKruti = looksLikeKrutiDev(rawText.slice(0, 12_000));
    const hasDev = /[\u0900-\u097F]/.test(rawText.slice(0, 12_000));
    const lang: EbookLang = preferredLang || (isKruti || hasDev || lower.includes('hindi') ? 'hi' : 'en');
    const blocks = rawText.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
    const chapters: EbookChapter[] = [];
    let current: EbookChapter | null = null;
    for (const block of blocks) {
      const converted = isKruti ? krutiDevToUnicode(block) : block;
      const firstLine = converted.split('\n')[0].trim();
      const chNum = firstLine.length <= 96 ? matchChapterNumber(firstLine) : null;
      if (chNum !== null && (!current || chNum > current.chapterNum)) {
        if (current) chapters.push(current);
        current = { chapterNum: chNum, title: firstLine, sentences: [] };
        const rest = converted.split('\n').slice(1).join(' ').replace(/\s+/g, ' ').trim();
        if (rest) current.sentences.push(...splitIntoSentences(rest, current.chapterNum, undefined, `txt_${lang}`));
        continue;
      }
      if (!current) {
        current = { chapterNum: 1, title: fallbackTitle, sentences: [] };
      }
      const flat = converted.replace(/\s+/g, ' ').trim();
      if (flat) current.sentences.push(...splitIntoSentences(flat, current.chapterNum, undefined, `txt_${lang}`));
    }
    if (current) chapters.push(current);
    return {
      doc: {
        id: `${bookId}:${lang}`,
        bookId,
        lang,
        format: 'json',
        title: fallbackTitle,
        author: fallbackAuthor,
        sourceName: isKruti ? `${file.name} (Unicode converted)` : file.name,
        chapters,
        updatedAt: new Date().toISOString()
      },
      syncMap: null
    };
  }

  if (lower.endsWith('.pdf')) {
    if (file.size > MAX_OUTER_EBOOK_BYTES) {
      throw new Error('PDF file exceeds 50 MB safety cap');
    }
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      isEvalSupported: false,
      cMapUrl: './pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: './pdfjs/standard_fonts/'
    } as Parameters<typeof pdfjs.getDocument>[0]);
    const pdf = await loadingTask.promise;
    const rawPages: Array<{ pageNum: number; lines: string[]; text: string }> = [];
    try {
      const pageCount = Math.min(pdf.numPages, MAX_PDF_PAGES);
      for (let i = 1; i <= pageCount; i += 1) {
        const page = await pdf.getPage(i);
        try {
          const tc = await page.getTextContent();
          const lines: string[] = [];
          let curLine = '';
          for (const it of tc.items) {
            if (!('str' in it)) continue;
            const piece = it.str;
            if (piece) {
              curLine = curLine ? `${curLine} ${piece}` : piece;
            }
            if ('hasEOL' in it && it.hasEOL) {
              const cleaned = curLine.replace(/\s+/g, ' ').trim();
              if (cleaned) lines.push(cleaned);
              curLine = '';
            }
          }
          const trailing = curLine.replace(/\s+/g, ' ').trim();
          if (trailing) lines.push(trailing);
          const text = lines.join(' ').replace(/\s+/g, ' ').trim();
          rawPages.push({ pageNum: i, lines, text });
        } finally {
          page.cleanup();
        }
      }
    } finally {
      await loadingTask.destroy();
    }
    const sample = rawPages.slice(0, 15).map((p) => p.text).join(' ');
    const isKruti = looksLikeKrutiDev(sample);
    const hasDev = /[\u0900-\u097F]/.test(sample);
    const lang: EbookLang = preferredLang || (isKruti || hasDev || lower.includes('hindi') ? 'hi' : 'en');

    // Normalize running header/footer candidate keys by stripping leading/trailing page numbers
    const normEdgeKey = (line: string): string =>
      line
        .replace(/^\d{1,4}\s*[-–—|.]?\s*/, '')
        .replace(/\s*[-–—|.]?\s*\d{1,4}$/, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    const isStandalonePageNum = (line: string): boolean =>
      /^(?:\d{1,4}|[-–—]\s*\d{1,4}\s*[-–—]|page\s+\d{1,4}(?:\s+of\s+\d{1,4})?)$/i.test(line.trim());

    const edgeCounts = new Map<string, number>();
    for (const p of rawPages) {
      if (p.lines.length < 3) continue;
      const seenOnPage = new Set<string>();
      const edgeIndices = [0, 1, p.lines.length - 2, p.lines.length - 1];
      for (const idx of edgeIndices) {
        if (idx < 0 || idx >= p.lines.length) continue;
        const key = normEdgeKey(p.lines[idx]);
        if (key.length >= 2 && key.length <= 120) seenOnPage.add(key);
      }
      for (const key of seenOnPage) {
        edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
      }
    }
    const repeatingEdges = new Set<string>();
    for (const [key, count] of edgeCounts) {
      if (count >= 3) repeatingEdges.add(key);
    }

    const chapters: EbookChapter[] = [];
    let current: EbookChapter | null = null;
    for (const p of rawPages) {
      if (!p.lines.length) continue;
      const filteredLines = p.lines.filter((line, idx) => {
        const isEdge = idx < 2 || idx >= p.lines.length - 2;
        if (!isEdge) return true;
        if (isStandalonePageNum(line)) return false;
        const key = normEdgeKey(line);
        if (key && repeatingEdges.has(key)) return false;
        return true;
      });
      if (!filteredLines.length) continue;

      const cleanLines = filteredLines.map((l) => (isKruti ? krutiDevToUnicode(l) : l).trim()).filter(Boolean);
      if (!cleanLines.length) continue;

      // Skip chapter switching on TOC-dense pages (many chapter heading matches on one page)
      let chapterMatchesOnPage = 0;
      let firstHeadingNum: number | null = null;
      for (const line of cleanLines) {
        if (line.length > 96) continue;
        const num = matchChapterNumber(line);
        if (num !== null) {
          chapterMatchesOnPage += 1;
          if (firstHeadingNum === null) firstHeadingNum = num;
        }
      }
      const isTocPage = chapterMatchesOnPage >= 4;
      if (!isTocPage && firstHeadingNum !== null && (!current || firstHeadingNum > current.chapterNum)) {
        if (current) chapters.push(current);
        current = { chapterNum: firstHeadingNum, title: lang === 'hi' ? `अध्याय ${firstHeadingNum}` : `Chapter ${firstHeadingNum}`, sentences: [] };
      }
      if (!current) {
        // Front matter before Chapter 1 lives in chapterNum 0 so Chapter 1 doesn't shift to Chapter 2
        current = { chapterNum: 0, title: lang === 'hi' ? 'परिचय / प्रस्तावना' : 'Front Matter', sentences: [] };
      }
      const cleanText = cleanLines.join(' ').replace(/\s+/g, ' ').trim();
      if (cleanText) {
        current.sentences.push(...splitIntoSentences(cleanText, current.chapterNum, p.pageNum, `pdf_${lang}`));
      }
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

  throw new Error('Unsupported ebook format (use .epub, .pdf, .txt, or .ebook.json)');
}

export async function importSyncMapFile(file: File, bookId: string, lang: EbookLang): Promise<EbookSyncMap> {
  if (file.size > MAX_OUTER_JSON_BYTES) {
    throw new Error('Sync map JSON exceeds 15 MB safety cap');
  }
  const raw = JSON.parse(await file.text()) as Partial<EbookSyncMap>;
  if (!raw || typeof raw.chapterAlignments !== 'object' || raw.chapterAlignments === null || Array.isArray(raw.chapterAlignments)) {
    throw new Error('Invalid .sync.json file');
  }
  const src = raw.source === 'smil' || raw.source === 'forced_align' ? raw.source : 'imported';
  return {
    schemaVersion: 1,
    key: `${bookId}:${lang}`,
    bookId,
    lang,
    source: src,
    chapterAlignments: raw.chapterAlignments,
    updatedAt: new Date().toISOString()
  };
}

import type { RemoteServerConfig } from '@vibeaudio/core';
import { isValidServerUrl } from '../sync-client.ts';

export interface OpdsEntry {
  id: string;
  title: string;
  author: string;
  summary?: string;
  coverUrl?: string;
  downloadUrl?: string;
  mimeType?: string;
}

function utf8ToBase64(raw: string): string {
  const bytes = new TextEncoder().encode(raw);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function resolveHref(baseUrl: string, href?: string | null, allowLanHttp = false): string | undefined {
  if (!href) return undefined;
  try {
    const resolved = new URL(href.trim(), baseUrl);
    if (!isValidServerUrl(resolved.toString(), allowLanHttp)) return undefined;
    return resolved.toString();
  } catch {
    return undefined;
  }
}

const MAX_OPDS_BYTES = 5 * 1024 * 1024;

function firstChildLocal(parent: Element, localName: string): Element | undefined {
  return Array.from(parent.getElementsByTagName('*')).find((el) => el.localName === localName);
}

/** Parses OPDS 1.2 Atom XML feed (handles default & `atom:` namespaces cleanly). */
export function parseOpds1Xml(xml: string, baseUrl: string, allowLanHttp = false): OpdsEntry[] {
  if (!xml?.trim()) return [];
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) return [];
  const entries = Array.from(doc.getElementsByTagName('*')).filter((el) => el.localName === 'entry');
  return entries.map((el, idx) => {
    const title = firstChildLocal(el, 'title')?.textContent?.trim() || `Item ${idx + 1}`;
    const id = firstChildLocal(el, 'id')?.textContent?.trim() || `${baseUrl}#${idx}`;
    const authorEl = firstChildLocal(el, 'author');
    const author = (authorEl && firstChildLocal(authorEl, 'name')?.textContent?.trim()) || 'Unknown Author';
    const summary = firstChildLocal(el, 'summary')?.textContent?.trim();
    const links = Array.from(el.getElementsByTagName('*')).filter((n) => n.localName === 'link');
    let coverUrl: string | undefined;
    let downloadUrl: string | undefined;
    let mimeType: string | undefined;
    for (const l of links) {
      const rel = (l.getAttribute('rel') || '').toLowerCase();
      const type = (l.getAttribute('type') || '').toLowerCase();
      const href = l.getAttribute('href');
      if (!href) continue;
      if (!coverUrl && (rel.includes('image') || type.startsWith('image/'))) {
        coverUrl = resolveHref(baseUrl, href, allowLanHttp);
      }
      if (!downloadUrl && (rel.includes('acquisition') || type.startsWith('audio/'))) {
        downloadUrl = resolveHref(baseUrl, href, allowLanHttp);
        mimeType = l.getAttribute('type') || undefined;
      }
    }
    return { id, title, author, summary, coverUrl, downloadUrl, mimeType };
  });
}

/** Parses OPDS 2.0 JSON catalog publication entries. */
export function parseOpds2Json(raw: unknown, baseUrl: string, allowLanHttp = false): OpdsEntry[] {
  const obj = raw as {
    publications?: Array<{
      metadata?: { identifier?: string; title?: string; author?: { name?: string } | Array<{ name?: string }>; description?: string };
      images?: Array<{ href?: string }>;
      links?: Array<{ href?: string; rel?: string | string[]; type?: string }>;
    }>;
  };
  const pubs = Array.isArray(obj?.publications) ? obj.publications : [];
  return pubs.map((p, idx) => {
    const meta = p.metadata || {};
    const authorRaw = meta.author;
    const author = Array.isArray(authorRaw)
      ? authorRaw.map((a) => a?.name).filter(Boolean).join(', ') || 'Unknown Author'
      : authorRaw?.name || 'Unknown Author';
    const links = p.links || [];
    const acq = links.find((l) => {
      const rel = Array.isArray(l.rel) ? l.rel.join(' ') : String(l.rel || '');
      return rel.includes('acquisition') || String(l.type || '').startsWith('audio/');
    });
    return {
      id: meta.identifier || `${baseUrl}#${idx}`,
      title: meta.title || `Item ${idx + 1}`,
      author,
      summary: meta.description,
      coverUrl: resolveHref(baseUrl, p.images?.[0]?.href, allowLanHttp),
      downloadUrl: resolveHref(baseUrl, acq?.href, allowLanHttp),
      mimeType: acq?.type
    };
  });
}

export async function fetchOpdsFeed(cfg: RemoteServerConfig, token?: string): Promise<OpdsEntry[]> {
  const url = cfg.baseUrl.trim();
  if (!isValidServerUrl(url, cfg.allowLanHttp)) {
    throw new Error('OPDS URL must be HTTPS (or enable LAN HTTP for home servers)');
  }
  const headers: HeadersInit = { Accept: 'application/opds+json, application/atom+xml, application/xml, text/xml' };
  if (token?.trim()) {
    (headers as Record<string, string>).Authorization = token.includes(':')
      ? `Basic ${utf8ToBase64(token.trim())}`
      : `Bearer ${token.trim()}`;
  }
  const res = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(9000) });
  if (res.status >= 300 && res.status < 400) {
    throw new Error('OPDS redirect blocked for safety — use final server URL');
  }
  if (!res.ok) throw new Error(`OPDS feed failed (HTTP ${res.status})`);
  const ct = (res.headers.get('Content-Type') || '').toLowerCase();
  const len = Number(res.headers.get('Content-Length') || '0');
  if (Number.isFinite(len) && len > MAX_OPDS_BYTES) throw new Error('OPDS feed too large');
  const text = await res.text();
  if (text.length > MAX_OPDS_BYTES) throw new Error('OPDS feed too large');
  if (ct.includes('json') || text.trim().startsWith('{')) {
    try {
      return parseOpds2Json(JSON.parse(text), url, cfg.allowLanHttp);
    } catch {
      throw new Error('OPDS server returned invalid JSON');
    }
  }
  return parseOpds1Xml(text, url, cfg.allowLanHttp);
}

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

function resolveHref(baseUrl: string, href?: string | null): string | undefined {
  if (!href) return undefined;
  try {
    return new URL(href.trim(), baseUrl).toString();
  } catch {
    return undefined;
  }
}

/** Parses OPDS 1.2 Atom XML feed (works in browser & Vitest DOMParser). */
export function parseOpds1Xml(xml: string, baseUrl: string): OpdsEntry[] {
  if (!xml?.trim()) return [];
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) return [];
  const entries = Array.from(doc.getElementsByTagName('entry'));
  return entries.map((el, idx) => {
    const title = el.getElementsByTagName('title')[0]?.textContent?.trim() || `Item ${idx + 1}`;
    const id = el.getElementsByTagName('id')[0]?.textContent?.trim() || `${baseUrl}#${idx}`;
    const author =
      el.getElementsByTagName('author')[0]?.getElementsByTagName('name')[0]?.textContent?.trim() ||
      'Unknown Author';
    const summary = el.getElementsByTagName('summary')[0]?.textContent?.trim();
    const links = Array.from(el.getElementsByTagName('link'));
    let coverUrl: string | undefined;
    let downloadUrl: string | undefined;
    let mimeType: string | undefined;
    for (const l of links) {
      const rel = (l.getAttribute('rel') || '').toLowerCase();
      const type = (l.getAttribute('type') || '').toLowerCase();
      const href = l.getAttribute('href');
      if (!href) continue;
      if (!coverUrl && (rel.includes('image') || type.startsWith('image/'))) {
        coverUrl = resolveHref(baseUrl, href);
      }
      if (!downloadUrl && (rel.includes('acquisition') || type.startsWith('audio/'))) {
        downloadUrl = resolveHref(baseUrl, href);
        mimeType = l.getAttribute('type') || undefined;
      }
    }
    return { id, title, author, summary, coverUrl, downloadUrl, mimeType };
  });
}

/** Parses OPDS 2.0 JSON catalog publication entries. */
export function parseOpds2Json(raw: unknown, baseUrl: string): OpdsEntry[] {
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
      coverUrl: resolveHref(baseUrl, p.images?.[0]?.href),
      downloadUrl: resolveHref(baseUrl, acq?.href),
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
      ? `Basic ${btoa(token.trim())}`
      : `Bearer ${token.trim()}`;
  }
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(9000) });
  if (!res.ok) throw new Error(`OPDS feed failed (HTTP ${res.status})`);
  const ct = (res.headers.get('Content-Type') || '').toLowerCase();
  const text = await res.text();
  if (ct.includes('json') || text.trim().startsWith('{')) {
    return parseOpds2Json(JSON.parse(text), url);
  }
  return parseOpds1Xml(text, url);
}

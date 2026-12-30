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

function isRedirectResponse(res: Response): boolean {
  return res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
}

async function readTextWithByteCap(res: Response, maxBytes: number, label: string): Promise<string> {
  const len = Number(res.headers.get('Content-Length') || '0');
  if (Number.isFinite(len) && len > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`${label} too large`);
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`${label} too large`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    merged.set(ch, offset);
    offset += ch.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

function firstChildLocal(parent: Element, localName: string): Element | undefined {
  return Array.from(parent.children).find((el) => el.localName === localName);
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
    const links = Array.from(el.children).filter((n) => n.localName === 'link');
    let coverUrl: string | undefined;
    let audioUrl: string | undefined;
    let audioMime: string | undefined;
    let fallbackUrl: string | undefined;
    let fallbackMime: string | undefined;
    for (const l of links) {
      const rel = (l.getAttribute('rel') || '').toLowerCase();
      const type = (l.getAttribute('type') || '').toLowerCase();
      const href = l.getAttribute('href');
      if (!href) continue;
      if (!coverUrl && (rel.includes('image') || type.startsWith('image/'))) {
        coverUrl = resolveHref(baseUrl, href, allowLanHttp);
      }
      if (type.startsWith('audio/')) {
        if (!audioUrl) {
          const resolved = resolveHref(baseUrl, href, allowLanHttp);
          if (resolved) {
            audioUrl = resolved;
            audioMime = l.getAttribute('type') || undefined;
          }
        }
      } else if (!fallbackUrl && rel.includes('acquisition')) {
        const resolved = resolveHref(baseUrl, href, allowLanHttp);
        if (resolved) {
          fallbackUrl = resolved;
          fallbackMime = l.getAttribute('type') || undefined;
        }
      }
    }
    const downloadUrl = audioUrl || fallbackUrl;
    const mimeType = downloadUrl ? (audioUrl ? audioMime : fallbackMime) : undefined;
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
    let audioUrl: string | undefined;
    let audioMime: string | undefined;
    let fallbackUrl: string | undefined;
    let fallbackMime: string | undefined;
    for (const l of links) {
      const rel = Array.isArray(l.rel) ? l.rel.join(' ').toLowerCase() : String(l.rel || '').toLowerCase();
      const type = String(l.type || '').toLowerCase();
      if (type.startsWith('audio/')) {
        if (!audioUrl) {
          const resolved = resolveHref(baseUrl, l.href, allowLanHttp);
          if (resolved) {
            audioUrl = resolved;
            audioMime = l.type || undefined;
          }
        }
      } else if (!fallbackUrl && rel.includes('acquisition')) {
        const resolved = resolveHref(baseUrl, l.href, allowLanHttp);
        if (resolved) {
          fallbackUrl = resolved;
          fallbackMime = l.type || undefined;
        }
      }
    }
    const downloadUrl = audioUrl || fallbackUrl;
    const mimeType = downloadUrl ? (audioUrl ? audioMime : fallbackMime) : undefined;
    return {
      id: meta.identifier || `${baseUrl}#${idx}`,
      title: meta.title || `Item ${idx + 1}`,
      author,
      summary: meta.description,
      coverUrl: resolveHref(baseUrl, p.images?.[0]?.href, allowLanHttp),
      downloadUrl,
      mimeType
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
  if (isRedirectResponse(res)) {
    throw new Error('OPDS redirect blocked for safety — use final server URL');
  }
  if (!res.ok) throw new Error(`OPDS feed failed (HTTP ${res.status})`);
  const ct = (res.headers.get('Content-Type') || '').toLowerCase();
  const text = await readTextWithByteCap(res, MAX_OPDS_BYTES, 'OPDS feed');
  if (ct.includes('json') || text.trim().startsWith('{')) {
    try {
      return parseOpds2Json(JSON.parse(text), url, cfg.allowLanHttp);
    } catch {
      throw new Error('OPDS server returned invalid JSON');
    }
  }
  return parseOpds1Xml(text, url, cfg.allowLanHttp);
}

import type { RemoteServerConfig } from '@vibeaudio/core';
import { isValidServerUrl } from '../sync-client.ts';

export interface WebDavEntry {
  href: string;
  name: string;
  isDirectory: boolean;
  contentLength: number;
  lastModified?: string;
}

function utf8ToBase64(raw: string): string {
  const bytes = new TextEncoder().encode(raw);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const MAX_WEBDAV_BYTES = 5 * 1024 * 1024;

function isRedirectResponse(res: Response): boolean {
  return res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
}

function isSafeWebDavHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return /^https?:\/\//i.test(trimmed);
  }
  return true;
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

/** Parses WebDAV PROPFIND multistatus XML (handles default & `d:`/`D:` namespace prefixes). */
export function parseWebDavMultistatusXml(xml: string): WebDavEntry[] {
  if (!xml?.trim()) return [];
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) return [];
  const responses = Array.from(doc.getElementsByTagName('*')).filter((el) => el.localName === 'response');
  return responses
    .map((resp) => {
      const findText = (local: string) =>
        Array.from(resp.getElementsByTagName('*')).find((el) => el.localName === local)?.textContent?.trim() || '';
      const href = findText('href');
      if (!isSafeWebDavHref(href)) return null;
      const isDir = Array.from(resp.getElementsByTagName('*')).some((el) => el.localName === 'collection');
      const sizeRaw = findText('getcontentlength');
      const parsedSize = Number(sizeRaw);
      const cleanHref = href.replace(/\/+$/, '');
      const name = safeDecode(cleanHref.split('/').pop() || cleanHref || '/');
      return {
        href,
        name,
        isDirectory: isDir,
        contentLength: Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : 0,
        lastModified: findText('getlastmodified') || undefined
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
}

function davHeaders(username?: string, password?: string): Record<string, string> {
  const h: Record<string, string> = {};
  if (username && password !== undefined) {
    h.Authorization = `Basic ${utf8ToBase64(`${username}:${password}`)}`;
  }
  return h;
}

export async function webDavList(cfg: RemoteServerConfig, password?: string): Promise<WebDavEntry[]> {
  const url = cfg.baseUrl.trim();
  if (!isValidServerUrl(url, cfg.allowLanHttp)) {
    throw new Error('WebDAV URL must be HTTPS (or enable LAN HTTP for home servers)');
  }
  const res = await fetch(url, {
    method: 'PROPFIND',
    headers: { ...davHeaders(cfg.username, password), Depth: '1', 'Content-Type': 'application/xml' },
    body: '<?xml version="1.0" encoding="utf-8" ?><D:propfind xmlns:D="DAV:"><D:allprop/></D:propfind>',
    redirect: 'manual',
    signal: AbortSignal.timeout(9000)
  });
  if (isRedirectResponse(res)) {
    throw new Error('WebDAV redirect blocked for safety');
  }
  if (!res.ok && res.status !== 207) throw new Error(`WebDAV PROPFIND failed (HTTP ${res.status})`);
  return parseWebDavMultistatusXml(await readTextWithByteCap(res, MAX_WEBDAV_BYTES, 'WebDAV response'));
}

export async function webDavPutText(
  cfg: RemoteServerConfig,
  relativePath: string,
  content: string,
  contentType: string,
  password?: string
): Promise<boolean> {
  const base = cfg.baseUrl.trim().replace(/\/+$/, '');
  if (!isValidServerUrl(base, cfg.allowLanHttp)) {
    throw new Error('WebDAV URL must be HTTPS (or enable LAN HTTP for home servers)');
  }
  const segments = relativePath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s === '.' || s === '..' || s.includes('/') || s.includes('\\'))) {
    throw new Error('Invalid WebDAV path');
  }
  const encodedPath = segments.map((s) => encodeURIComponent(s)).join('/');
  const targetUrl = new URL(encodedPath, `${base}/`);
  const baseOrigin = new URL(`${base}/`).origin;
  if (targetUrl.origin !== baseOrigin) {
    throw new Error('WebDAV path escaped configured server origin');
  }
  const res = await fetch(targetUrl.toString(), {
    method: 'PUT',
    headers: { ...davHeaders(cfg.username, password), 'Content-Type': contentType },
    body: content,
    redirect: 'manual',
    signal: AbortSignal.timeout(10000)
  });
  if (isRedirectResponse(res)) return false;
  return res.ok;
}

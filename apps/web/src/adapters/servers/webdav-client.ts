import type { RemoteServerConfig } from '@vibeaudio/core';
import { isValidServerUrl } from '../sync-client.ts';

export interface WebDavEntry {
  href: string;
  name: string;
  isDirectory: boolean;
  contentLength: number;
  lastModified?: string;
}

/** Parses WebDAV PROPFIND multistatus XML (handles default & `d:`/`D:` namespace prefixes). */
export function parseWebDavMultistatusXml(xml: string): WebDavEntry[] {
  if (!xml?.trim()) return [];
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) return [];
  const responses = Array.from(doc.getElementsByTagName('*')).filter((el) => el.localName === 'response');
  return responses.map((resp) => {
    const findText = (local: string) =>
      Array.from(resp.getElementsByTagName('*')).find((el) => el.localName === local)?.textContent?.trim() || '';
    const href = findText('href');
    const isDir = Array.from(resp.getElementsByTagName('*')).some((el) => el.localName === 'collection');
    const sizeRaw = findText('getcontentlength');
    const cleanHref = href.replace(/\/+$/, '');
    const name = decodeURIComponent(cleanHref.split('/').pop() || cleanHref || '/');
    return {
      href,
      name,
      isDirectory: isDir,
      contentLength: Number.isFinite(Number(sizeRaw)) ? Number(sizeRaw) : 0,
      lastModified: findText('getlastmodified') || undefined
    };
  });
}

function davHeaders(username?: string, password?: string): Record<string, string> {
  const h: Record<string, string> = {};
  if (username && password) {
    h.Authorization = `Basic ${btoa(`${username}:${password}`)}`;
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
    signal: AbortSignal.timeout(9000)
  });
  if (!res.ok && res.status !== 207) throw new Error(`WebDAV PROPFIND failed (HTTP ${res.status})`);
  return parseWebDavMultistatusXml(await res.text());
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
  const safePath = relativePath.replace(/^\/+/, '').replace(/\.\./g, '');
  const res = await fetch(`${base}/${safePath}`, {
    method: 'PUT',
    headers: { ...davHeaders(cfg.username, password), 'Content-Type': contentType },
    body: content,
    signal: AbortSignal.timeout(10000)
  });
  return res.ok;
}

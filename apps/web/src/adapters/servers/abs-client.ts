import type { RemoteServerConfig } from '@vibeaudio/core';
import { isValidServerUrl } from '../sync-client.ts';

export interface AbsLibrary {
  id: string;
  name: string;
  mediaType: string;
}

export interface AbsBookSummary {
  id: string;
  title: string;
  author: string;
  narrator?: string;
  durationSec: number;
  coverUrl?: string;
  updatedAt?: number;
}

export interface AbsProgressPayload {
  duration: number;
  currentTime: number;
  progress: number;
  isFinished: boolean;
}

function cleanBase(cfg: RemoteServerConfig): string {
  const url = cfg.baseUrl.trim().replace(/\/+$/, '');
  if (!isValidServerUrl(url, cfg.allowLanHttp)) {
    throw new Error('Server URL must be HTTPS (or enable "Allow local LAN HTTP" for private home servers)');
  }
  return url;
}

function authHeaders(token: string, withJsonBody = false): HeadersInit {
  const clean = token.trim();
  if (!clean) throw new Error('Missing Audiobookshelf token');
  const h: Record<string, string> = { Authorization: `Bearer ${clean}`, Accept: 'application/json' };
  if (withJsonBody) h['Content-Type'] = 'application/json';
  return h;
}

function isRedirectResponse(res: Response): boolean {
  return res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
}

function joinAbsUrl(base: string, rel: string): URL {
  if (/^https?:\/\//i.test(rel)) return new URL(rel);
  const baseUrlObj = new URL(`${base}/`);
  const basePath = baseUrlObj.pathname.replace(/\/+$/, '');
  if (basePath && rel.startsWith(`${basePath}/`)) {
    return new URL(rel, baseUrlObj.origin);
  }
  const cleanedRel = rel.startsWith('/') ? rel.slice(1) : rel;
  return new URL(cleanedRel, baseUrlObj);
}

export async function absLogin(baseUrl: string, allowLanHttp: boolean, username: string, password: string): Promise<string> {
  const url = baseUrl.trim().replace(/\/+$/, '');
  if (!isValidServerUrl(url, allowLanHttp)) {
    throw new Error('Server URL must be HTTPS (or enable LAN HTTP for home servers)');
  }
  const res = await fetch(`${url}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
    redirect: 'manual',
    signal: AbortSignal.timeout(8000)
  });
  if (isRedirectResponse(res)) throw new Error('ABS login redirect blocked');
  if (!res.ok) throw new Error(`ABS login failed (HTTP ${res.status})`);
  const data = (await res.json()) as { user?: { token?: string } };
  const token = data.user?.token?.trim();
  if (!token) throw new Error('ABS login returned no token');
  return token;
}

export async function absListLibraries(cfg: RemoteServerConfig, token: string): Promise<AbsLibrary[]> {
  const base = cleanBase(cfg);
  const res = await fetch(`${base}/api/libraries`, {
    headers: authHeaders(token),
    redirect: 'manual',
    signal: AbortSignal.timeout(8000)
  });
  if (isRedirectResponse(res)) throw new Error('ABS redirect blocked');
  if (!res.ok) throw new Error(`ABS libraries failed (HTTP ${res.status})`);
  const data = (await res.json()) as { libraries?: Array<{ id?: string; name?: string; mediaType?: string }> };
  return (data.libraries || [])
    .filter((l) => Boolean(l.id))
    .map((l) => ({
      id: String(l.id),
      name: String(l.name || 'Library'),
      mediaType: String(l.mediaType || 'book')
    }));
}

export function mapAbsItemToSummary(baseUrl: string, item: {
  id?: string;
  updatedAt?: number;
  media?: {
    duration?: number;
    metadata?: { title?: string; authorName?: string; narratorName?: string };
  };
}): AbsBookSummary | null {
  if (!item.id) return null;
  const meta = item.media?.metadata;
  return {
    id: item.id,
    title: meta?.title?.trim() || 'Untitled',
    author: meta?.authorName?.trim() || 'Unknown Author',
    narrator: meta?.narratorName?.trim(),
    durationSec: Math.max(0, Number(item.media?.duration || 0)),
    coverUrl: `${baseUrl.replace(/\/+$/, '')}/api/items/${encodeURIComponent(item.id)}/cover`,
    updatedAt: item.updatedAt
  };
}

export async function absListItems(
  cfg: RemoteServerConfig,
  token: string,
  libraryId: string,
  limit = 50,
  opts?: { page?: number; maxPages?: number }
): Promise<AbsBookSummary[]> {
  const base = cleanBase(cfg);
  const pageSize = Number.isFinite(limit) ? Math.min(200, Math.max(1, Math.floor(limit))) : 50;
  const startPage = opts?.page !== undefined && Number.isFinite(opts.page) ? Math.max(0, Math.floor(opts.page)) : 0;
  const maxPages =
    opts?.page !== undefined
      ? 1
      : opts?.maxPages !== undefined && Number.isFinite(opts.maxPages)
        ? Math.max(1, Math.min(50, Math.floor(opts.maxPages)))
        : 10;

  const out: AbsBookSummary[] = [];
  for (let p = 0; p < maxPages; p += 1) {
    const pageNum = startPage + p;
    const res = await fetch(
      `${base}/api/libraries/${encodeURIComponent(libraryId)}/items?limit=${pageSize}&page=${pageNum}`,
      {
        headers: authHeaders(token),
        redirect: 'manual',
        signal: AbortSignal.timeout(10000)
      }
    );
    if (isRedirectResponse(res)) throw new Error('ABS redirect blocked');
    if (!res.ok) throw new Error(`ABS items failed (HTTP ${res.status})`);
    const data = (await res.json()) as {
      results?: Array<Parameters<typeof mapAbsItemToSummary>[1]>;
      total?: number;
    };
    const results = data.results || [];
    for (const it of results) {
      const mapped = mapAbsItemToSummary(base, it);
      if (mapped) out.push(mapped);
    }
    if (results.length < pageSize) break;
    if (typeof data.total === 'number' && Number.isFinite(data.total) && out.length >= data.total) break;
  }
  return out;
}

export async function absPushProgress(
  cfg: RemoteServerConfig,
  token: string,
  itemId: string,
  payload: AbsProgressPayload
): Promise<boolean> {
  const base = cleanBase(cfg);
  const res = await fetch(`${base}/api/me/progress/${encodeURIComponent(itemId)}`, {
    method: 'PATCH',
    headers: authHeaders(token, true),
    body: JSON.stringify(payload),
    redirect: 'manual',
    signal: AbortSignal.timeout(8000)
  });
  if (isRedirectResponse(res)) return false;
  return res.ok;
}

export interface AbsAudioTrack {
  index: number;
  title: string;
  contentUrl: string;
  durationMs: number;
}

/** Strips `?token=` query params (case-insensitive) before persisting ABS track URLs into Dexie / SharedPreferences. */
export function stripUrlToken(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    let changed = false;
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (key.toLowerCase() === 'token') {
        parsed.searchParams.delete(key);
        changed = true;
      }
    }
    return changed ? parsed.toString() : rawUrl;
  } catch {
    const hashIdx = rawUrl.indexOf('#');
    const basePart = hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
    const hashPart = hashIdx >= 0 ? rawUrl.slice(hashIdx) : '';
    const cleaned = basePart
      .replace(/([?&])token=[^&]*(&?)/gi, (_, p1, p2) => (p2 ? p1 : ''))
      .replace(/[?&]$/, '');
    return `${cleaned}${hashPart}`;
  }
}

/** Injects ABS Bearer token transiently in memory ONLY when origin matches the configured server. */
export function attachAbsToken(rawUrl: string, baseUrl: string, token: string, allowLanHttp = false): string {
  const cleanTok = token.trim();
  if (!cleanTok) return rawUrl;
  try {
    const target = new URL(rawUrl);
    const base = new URL(baseUrl);
    if (target.origin !== base.origin) return rawUrl;
    if (target.protocol === 'http:' && !allowLanHttp) return rawUrl;
    target.searchParams.set('token', cleanTok);
    return target.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * Starts an Audiobookshelf playback session and returns origin-checked, token-free track URLs.
 * Callers inject `?token=` ephemerally at playback time via `attachAbsToken()` so tokens never touch disk.
 */
export async function absFetchItemTracks(
  cfg: RemoteServerConfig,
  token: string,
  itemId: string
): Promise<AbsAudioTrack[]> {
  const base = cleanBase(cfg);
  const baseOrigin = new URL(base).origin;
  const res = await fetch(`${base}/api/items/${encodeURIComponent(itemId)}?expanded=1`, {
    headers: authHeaders(token),
    redirect: 'manual',
    signal: AbortSignal.timeout(10000)
  });
  if (isRedirectResponse(res)) throw new Error('ABS redirect blocked');
  if (!res.ok) throw new Error(`ABS item failed (HTTP ${res.status})`);
  const data = (await res.json()) as {
    media?: {
      audioFiles?: Array<{
        index?: number;
        ino?: string;
        duration?: number;
        metadata?: { filename?: string };
        contentUrl?: string;
      }>;
    };
  };
  const files = [...(data.media?.audioFiles || [])].sort(
    (a, b) => (a.index ?? Number.MAX_SAFE_INTEGER) - (b.index ?? Number.MAX_SAFE_INTEGER)
  );
  return files.map((f, idx) => {
    const rel = f.contentUrl || (f.ino ? `/api/items/${encodeURIComponent(itemId)}/file/${encodeURIComponent(f.ino)}` : '');
    if (!rel) return { index: idx, title: '', contentUrl: '', durationMs: 0 };
    let resolved: URL;
    try {
      resolved = joinAbsUrl(base, rel);
    } catch {
      return { index: idx, title: '', contentUrl: '', durationMs: 0 };
    }
    if (resolved.origin !== baseOrigin || (resolved.protocol !== 'https:' && !(cfg.allowLanHttp && resolved.protocol === 'http:'))) {
      return { index: idx, title: '', contentUrl: '', durationMs: 0 };
    }
    for (const key of Array.from(resolved.searchParams.keys())) {
      if (key.toLowerCase() === 'token') resolved.searchParams.delete(key);
    }
    return {
      index: idx,
      title: f.metadata?.filename?.replace(/\.[^.]+$/, '') || `Track ${idx + 1}`,
      contentUrl: resolved.toString(),
      durationMs: Math.round(Math.max(0, Number(f.duration || 0)) * 1000)
    };
  }).filter((t) => Boolean(t.contentUrl));
}

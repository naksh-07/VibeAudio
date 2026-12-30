import { isAndroidNative, VibeTools } from '../adapters/capacitor-native-adapter.ts';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to read export data'));
    reader.readAsDataURL(blob);
  });
}

function inferExportMime(blob: Blob, filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.xml')) return 'application/xml';
  if (lower.endsWith('.srt')) return 'application/x-subrip';
  if (lower.endsWith('.txt')) return 'text/plain';
  return blob.type || 'application/octet-stream';
}

/**
 * Triggers a real file save/share across Android WebView (via FileProvider + ACTION_SEND)
 * and desktop/mobile browsers (via `<a download>`). Returns `true` only when confirmed.
 */
export async function downloadBlob(blob: Blob, filename: string): Promise<{ ok: boolean; reason?: string }> {
  if (isAndroidNative()) {
    try {
      const base64 = await blobToBase64(blob);
      const mimeType = inferExportMime(blob, filename);
      const res = await VibeTools.saveAndShareFile({ filename, mimeType, base64 });
      return res?.ok ? { ok: true } : { ok: false, reason: res?.reason || 'Export failed' };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : 'Export failed' };
    }
  }

  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : 'Download failed' };
  }
}

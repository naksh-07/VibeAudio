import { describe, expect, it } from 'vitest';
import { isValidHttpsOriginUrl } from './sync-client.ts';

describe('sync-client HTTPS origin guard', () => {
  it('accepts valid public HTTPS sync URLs', () => {
    expect(isValidHttpsOriginUrl('https://vibeaudio-sync-api.example.workers.dev')).toBe(true);
  });

  it('rejects HTTP, localhost, loopback, and malformed URLs', () => {
    expect(isValidHttpsOriginUrl('http://vibeaudio-sync-api.example.workers.dev')).toBe(false);
    expect(isValidHttpsOriginUrl('https://localhost:8787')).toBe(false);
    expect(isValidHttpsOriginUrl('https://127.0.0.1')).toBe(false);
    expect(isValidHttpsOriginUrl('https://nas.local/sync')).toBe(false);
    expect(isValidHttpsOriginUrl('javascript:alert(1)')).toBe(false);
    expect(isValidHttpsOriginUrl('')).toBe(false);
  });
});

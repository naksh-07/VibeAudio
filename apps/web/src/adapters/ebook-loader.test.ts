import { describe, expect, it } from 'vitest';
import { MODEL_PACK_CATALOG } from '../domain/model-catalog.ts';
import { parseSmilClockMs, parseSmilXml } from './ebook-loader.ts';

describe('EPUB3 SMIL Media Overlays & Model Catalog', () => {
  it('parses all EPUB3 SMIL clock formats into milliseconds', () => {
    expect(parseSmilClockMs('00:01:23.450')).toBe(83450);
    expect(parseSmilClockMs('01:02:03')).toBe(3723000);
    expect(parseSmilClockMs('1:02')).toBe(62000);
    expect(parseSmilClockMs('12.5s')).toBe(12500);
    expect(parseSmilClockMs('250ms')).toBe(250);
    expect(parseSmilClockMs('1.5min')).toBe(90000);
    expect(parseSmilClockMs('0.5h')).toBe(1800000);
    expect(parseSmilClockMs('42')).toBe(42000);
    expect(parseSmilClockMs('')).toBeNull();
    expect(parseSmilClockMs('invalid')).toBeNull();
    expect(parseSmilClockMs('-5s')).toBeNull();
  });

  it('parses EPUB3 SMIL XML <par> entries with full path and audioSrc under happy-dom', () => {
    const smil = `<?xml version="1.0" encoding="utf-8"?>
      <smil xmlns="http://www.w3.org/ns/SMIL" version="3.0">
        <body>
          <par id="p1">
            <text src="Text/ch1.xhtml#s1"/>
            <audio src="Audio/ch1.mp3" clipBegin="0:00:01.200" clipEnd="0:00:05.750"/>
          </par>
          <par id="p2">
            <text src="Text/ch1.xhtml#s2"/>
            <audio src="Audio/ch1.mp3" clipBegin="5.75s" clipEnd="11.0s"/>
          </par>
          <par id="invalid_reversed">
            <text src="Text/ch1.xhtml#s3"/>
            <audio src="Audio/ch1.mp3" clipBegin="12s" clipEnd="8s"/>
          </par>
          <par id="no_fragment">
            <text src="Text/ch1.xhtml"/>
            <audio src="Audio/ch1.mp3" clipBegin="1s" clipEnd="2s"/>
          </par>
        </body>
      </smil>`;
    const parsed = parseSmilXml(smil);
    expect(parsed).toEqual([
      { src: 'Text/ch1.xhtml', fragmentId: 's1', audioSrc: 'Audio/ch1.mp3', startMs: 1200, endMs: 5750 },
      { src: 'Text/ch1.xhtml', fragmentId: 's2', audioSrc: 'Audio/ch1.mp3', startMs: 5750, endMs: 11000 }
    ]);
  });

  it('keeps DPDFNet studio denoiser and Whisper Hinglish packs aligned in catalog', () => {
    const ids = MODEL_PACK_CATALOG.map((m) => m.id);
    expect(ids).toContain('gtcrn-denoise');
    expect(ids).toContain('dpdfnet-denoise');
    expect(ids).toContain('silero-vad');
    expect(ids).toContain('whisper-base-en-hi');
    expect(ids).toContain('indic-conformer-hi');
    expect(ids).toContain('whisper-small-en-hi');
    expect(ids).toContain('whisper-hinglish-int8');

    const dpdf = MODEL_PACK_CATALOG.find((m) => m.id === 'dpdfnet-denoise');
    expect(dpdf?.sizeMb).toBe(8.4);
    expect(dpdf?.script).toBe('denoise');

    const hinglish = MODEL_PACK_CATALOG.find((m) => m.id === 'whisper-hinglish-int8');
    expect(hinglish?.script).toBe('hinglish');
    expect(hinglish?.chargingOnly).toBe(true);
  });
});

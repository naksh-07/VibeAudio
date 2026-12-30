import { describe, expect, it } from 'vitest';
import {
  computeAutoRewindMs,
  computePageMatchTimestamp,
  computeTimeSavedMs,
  findActiveCue,
  formatProgressReadout,
  formatSrt,
  krutiDevToUnicode,
  parseCueSheet,
  parseLibbyChapters,
  parseOverDriveMarkers,
  parseSabpBookmarksXml,
  parseSabpCharactersXml,
  parseSrt,
  pushHistoryJump,
  searchSpoilerFreeCues,
  semitonesToPitchRatio,
  serializeSabpBookmarksXml,
  serializeSabpCharactersXml
} from './index.ts';

describe('VibeAudio v4 core parsers & helpers', () => {
  it('parses and formats SRT including BOM and Hindi Devanagari', () => {
    const raw =
      '\uFEFF1\r\n00:00:01,500 --> 00:00:04,200\r\nतुम्हारे पास मन पर अधिकार है।\r\n\r\n2\r\n00:00:05,000 --> 00:00:08,000\r\nOutside events? <i>No.</i>';
    const cues = parseSrt(raw, 'hi');
    expect(cues).toHaveLength(2);
    expect(cues[0].text).toBe('तुम्हारे पास मन पर अधिकार है।');
    expect(cues[1].text).toBe('Outside events? No.');
    expect(findActiveCue(cues, 2500)?.index).toBe(1);
    expect(findActiveCue(cues, 4800)).toBeNull();
    const out = formatSrt(cues);
    expect(out).toContain('00:00:01,500 --> 00:00:04,200');
    expect(parseSrt(out)).toHaveLength(2);
  });

  it('parses CUE sheets, OverDrive MediaMarkers XML, and Libby openbook.json', () => {
    const cue = `
FILE "book.mp3" MP3
  TRACK 01 AUDIO
    TITLE "Prologue"
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "Chapter One"
    INDEX 01 02:30:38
`;
    const cueCh = parseCueSheet(cue);
    expect(cueCh).toHaveLength(2);
    expect(cueCh[0].title).toBe('Prologue');
    expect(cueCh[1].startMs).toBeGreaterThan(150_000);
    expect(cueCh[0].sourceBadge).toBe('CUE');

    const od = `<Markers><Marker><Name>Part 1</Name><Time>0:00.000</Time></Marker><Marker><Name>Part 2</Name><Time>12:05.500</Time></Marker></Markers>`;
    const odCh = parseOverDriveMarkers(od);
    expect(odCh).toHaveLength(2);
    expect(odCh[1].startMs).toBe(725_500);
    expect(odCh[0].durationMs).toBe(725_500);

    const libby = JSON.stringify({
      spine: [
        { path: 'p1.mp3', duration: 600 },
        { path: 'p2.mp3', duration: 900 }
      ],
      nav: {
        toc: [
          { title: 'Opening', path: 'p1.mp3#0' },
          { title: 'Middle', path: 'p2.mp3#30' }
        ]
      }
    });
    const libCh = parseLibbyChapters(libby);
    expect(libCh).toHaveLength(2);
    expect(libCh[1].startMs).toBe(630_000);
  });

  it('round-trips SABP bookmarks.sabp.xml and characters.sabp.xml with escaping', () => {
    const bmXml = serializeSabpBookmarksXml([
      {
        id: '1',
        bookId: 'med',
        chapterIndex: 0,
        fileName: '01_intro.mp3',
        positionMs: 42_500,
        label: 'Quote & "Test"',
        note: 'कर्म ही प्रधान',
        createdAt: '2026-12-29T00:00:00Z'
      }
    ]);
    expect(bmXml).toContain('<root>');
    expect(bmXml).toContain('<filePosition>42500</filePosition>');
    const parsedBm = parseSabpBookmarksXml(bmXml, 'med');
    expect(parsedBm).toHaveLength(1);
    expect(parsedBm[0].label).toBe('Quote & "Test"');
    expect(parsedBm[0].note).toBe('कर्म ही प्रधान');
    expect(parsedBm[0].fileName).toBe('01_intro.mp3');

    const chXml = serializeSabpCharactersXml([
      { id: 'c1', bookId: 'med', name: 'Marcus Aurelius', roleNote: 'Stoic Emperor', updatedAt: '2026-12-29T00:00:00Z' }
    ]);
    const parsedCh = parseSabpCharactersXml(chXml, 'med');
    expect(parsedCh).toHaveLength(1);
    expect(parsedCh[0].name).toBe('Marcus Aurelius');
  });

  it('computes parameterized auto-rewind, pitch ratio, time saved, page match & readouts', () => {
    expect(computeAutoRewindMs(3_600_000, true, 15)).toBe(15_000);
    expect(semitonesToPitchRatio(0)).toBe(1);
    expect(semitonesToPitchRatio(12)).toBeCloseTo(1.4142, 3); // clamped at +6

    const saved = computeTimeSavedMs(3_600_000, 1.5, 'normal');
    expect(saved.savedBySpeedMs).toBe(1_800_000);
    expect(saved.savedBySilenceMs).toBe(216_000);

    expect(computePageMatchTimestamp(100, 400, 4_000_000)).toBe(1_000_000);
    expect(
      formatProgressReadout({
        mode: 'chapter_left',
        positionMs: 60_000,
        durationMs: 360_000,
        chapterIndex: 0,
        totalChapters: 5,
        playbackSpeed: 1.5
      })
    ).toBe('-3:20 left · 1.5×');
  });

  it('caps history ring buffer at 50 entries', () => {
    let stack = [] as ReturnType<typeof pushHistoryJump>;
    for (let i = 0; i < 65; i += 1) {
      stack = pushHistoryJump(stack, {
        bookId: 'b1',
        chapterIndex: 0,
        positionMs: i * 10_000,
        reason: 'seek'
      });
    }
    expect(stack).toHaveLength(50);
  });

  it('enforces hard spoiler-free guard (endMs <= maxPositionMs) in Ask Book search', () => {
    const cues = [
      { index: 1, startMs: 1_000, endMs: 5_000, text: 'Arjun met Mira in Lucknow.' },
      { index: 2, startMs: 10_000, endMs: 15_000, text: 'Mira hid the brass key.' },
      { index: 3, startMs: 25_000, endMs: 30_000, text: 'SPOILER: Mira betrayed Arjun at the station.' }
    ];
    const hits = searchSpoilerFreeCues(cues, 16_000, 'Mira Arjun');
    expect(hits.map((h) => h.index)).toEqual([1, 2]);
    expect(hits.some((h) => h.text.includes('SPOILER'))).toBe(false);
    const edgeHits = searchSpoilerFreeCues(cues, 29_999, 'SPOILER');
    expect(edgeHits).toHaveLength(0);
    const recapHits = searchSpoilerFreeCues(cues, 16_000, 'Recap last cues', 5);
    expect(recapHits).toHaveLength(2);
    expect(recapHits.every((h) => h.endMs <= 16_000)).toBe(true);
  });

  it('REG-09: preserves mixed English spacing while still repairing Kruti Dev splits', () => {
    expect(krutiDevToUnicode('Plan A')).toContain(' ');
    expect(krutiDevToUnicode('Part S')).toContain(' ');
    expect(krutiDevToUnicode('Chapter W')).toContain(' ');
    expect(krutiDevToUnicode('I a')).toContain(' ');
    expect(krutiDevToUnicode('vk Sj')).toBe('और');
    expect(krutiDevToUnicode('u gh')).toBe('नही');
  });
});

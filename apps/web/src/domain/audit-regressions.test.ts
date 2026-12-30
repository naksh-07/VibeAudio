import { describe, expect, it } from 'vitest';
import {
  findActiveCueIndex,
  findActiveSentence,
  formatProgressReadout,
  krutiDevToUnicode,
  looksLikeKrutiDev,
  matchChapterNumber,
  parseCueSheet,
  parseLibbyChapters,
  parseOverDriveMarkers,
  parseSrt
} from '@vibeaudio/core';
import { isValidHttpsOriginUrl, isValidServerUrl } from '../adapters/sync-client.ts';

describe('VibeAudio v4 audit regressions', () => {
  it('rejects English PDFs in looksLikeKrutiDev and preserves 12:30 / 10% without cascade', () => {
    expect(
      looksLikeKrutiDev(
        'The vodka adhocracy kids sat quietly discussing history and philosophy in the library hall.'
      )
    ).toBe(false);
    expect(looksLikeKrutiDev('og vkSj mldk cPpk esa gS ugha Fkk Fks dk dh ds ij')).toBe(true);
    const converted = krutiDevToUnicode('le; 12:30 vkSj 10% gS ³');
    expect(converted).toContain('12:30');
    expect(converted).toContain('10%');
    expect(converted).toContain('और');
    expect(converted).toContain('ङ');
    expect(converted).not.toContain('12रू30');
    expect(converted).not.toContain('10रू');
  });

  it('anchors matchChapterNumber and handles Devanagari digits', () => {
    expect(matchChapterNumber('March 5 was a sunny day')).toBeNull();
    expect(matchChapterNumber('अध्याय १')).toBe(1);
    expect(matchChapterNumber('अध्याय १५')).toBe(15);
    expect(matchChapterNumber('अध्याय पन्द्रह')).toBe(15);
    expect(matchChapterNumber('Chapter 4: The Keeper')).toBe(4);
  });

  it('handles mixed timed/untimed sentences and NaN in findActiveSentence', () => {
    const sents = [
      { id: 'a', chapterNum: 1, text: 'Intro without time.' },
      { id: 'b', chapterNum: 1, text: 'Second line', startMs: 5000, endMs: 9000 },
      { id: 'c', chapterNum: 1, text: 'Third line', startMs: 9000, endMs: 14000 }
    ];
    expect(findActiveSentence(sents, 10000, 20000).index).toBe(2);
    expect(findActiveSentence(sents, Number.NaN, 20000).index).toBeGreaterThanOrEqual(0);
  });

  it('parses multi-file CUE sheets, Libby #MM:SS / NaN durations, and numeric XML entities', () => {
    const cue = `FILE "cd1.mp3" MP3\n  TRACK 01 AUDIO\n    TITLE "Part One"\n    INDEX 01 00:00:00\nFILE "cd2.mp3" MP3\n  TRACK 02 AUDIO\n    TITLE "Part Two"\n    INDEX 01 00:00:00`;
    const tracks = parseCueSheet(cue);
    expect(tracks).toHaveLength(2);
    expect(tracks[0].fileName).toBe('cd1.mp3');
    expect(tracks[1].fileName).toBe('cd2.mp3');

    const libby = JSON.stringify({
      spine: [
        { path: 'a.mp3', duration: 'bad' },
        { path: 'b.mp3', duration: 120 }
      ],
      nav: { toc: [{ title: 'Intro', path: 'a.mp3#01:30' }, { title: 'Ch 2', path: 'b.mp3#10' }] }
    });
    const lm = parseLibbyChapters(libby);
    expect(lm[0].startMs).toBe(90000);
    expect(lm[1].startMs).toBe(10000);

    const od = parseOverDriveMarkers('<Markers><Marker><Name>Harry&#39;s Letter &#x27;91</Name><Time>00:05.000</Time></Marker></Markers>');
    expect(od[0].title).toBe("Harry's Letter '91");
  });

  it('skips WebVTT NOTE/STYLE blocks, strips ASS tags, and handles overlapping SRT cues', () => {
    const vtt = `WEBVTT\n\nNOTE comment block\n\n1\n00:00:01.000 --> 00:00:08.000\n{\\an8}<i>First</i> <angle> line\n \n2\n00:00:03.000 --> 00:00:04.000\nShort overlap`;
    const cues = parseSrt(vtt);
    expect(cues).toHaveLength(2);
    expect(cues[0].text).toBe('First <angle> line');
    expect(findActiveCueIndex(cues, 6000)).toBe(0);
  });

  it('guards formatProgressReadout against NaN/Infinity/negative pct', () => {
    expect(
      formatProgressReadout({
        mode: 'percent',
        positionMs: 1000,
        durationMs: 5000,
        chapterIndex: 0,
        totalChapters: 2,
        playbackSpeed: Number.NaN,
        bookElapsedMs: -5000,
        bookTotalMs: 10000
      })
    ).toBe('0% done');
  });

  it('validates IPv6 / localhost / trailing dot URLs in sync-client', () => {
    expect(isValidHttpsOriginUrl('https://localhost.')).toBe(false);
    expect(isValidHttpsOriginUrl('https://127.0.0.1/api')).toBe(false);
    expect(isValidHttpsOriginUrl('https://sync.example.com')).toBe(true);
    expect(isValidServerUrl('http://[::1]:13378', true)).toBe(true);
    expect(isValidServerUrl('http://[fd00::1]:8080', true)).toBe(true);
    expect(isValidServerUrl('http://example.com', true)).toBe(false);
  });
});

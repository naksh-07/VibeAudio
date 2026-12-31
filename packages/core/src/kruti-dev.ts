/**
 * Pure zero-dependency Kruti Dev 010 -> Unicode Devanagari detector & converter.
 * Handles legacy Hindi PDFs (like Harry Potter aur Paras Patthar) that store ASCII
 * glyphs mapped via the Kruti Dev 010 font instead of Unicode codepoints (`U+0900..097F`).
 */

const KRUTI_WORD_MARKERS = new Set([
  'vkSj',
  'ugha',
  'esa',
  'gS',
  'gSa',
  'Fkk',
  'Fkh',
  'Fks',
  'D;k',
  'v/;k;',
  'ijar',
  'lksp',
  'cPpk',
  'fy;s',
  'dk',
  'dh',
  'ds',
  'ij',
  'fd',
  'rks',
  'tks',
  'x;k',
  ',d',
  'us',
  'ls',
  'gks'
]);

/**
 * Word-boundary heuristic check: avoids false-positives on normal English PDFs
 * (e.g. `"vodka adhocracy kids"` previously matched substrings `dk`, `dh`, `ds`).
 */
export function looksLikeKrutiDev(text: string): boolean {
  if (!text || text.length < 40) return false;
  const devanagariMatches = text.match(/[\u0900-\u097F]/g);
  if (devanagariMatches && devanagariMatches.length > text.length * 0.05) {
    return false;
  }
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length < 8) return false;
  let markerCount = 0;
  for (const rawTok of tokens) {
    const clean = rawTok.replace(/^[("'\[.!?]+|[)"'\].!?]+$/g, '');
    if (KRUTI_WORD_MARKERS.has(clean)) markerCount += 1;
  }
  return markerCount >= 3 && markerCount / tokens.length >= 0.08;
}

// Single-pass ordered token map (longest-first prevents `% -> : -> रू` cascade corruption!)
const REPLACE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['Q+Z', 'फ़्र'],
  ['vkS', 'औ'],
  ['vks', 'ओ'],
  ['vk', 'आ'],
  ['bZ', 'ई'],
  ['kW', 'ॉ'],
  ['aa', 'ा'],
  ['ZZ', 'र्'],
  ['[k', 'ख'],
  ['?k', 'घ'],
  ['>k', 'झ'],
  ['.k', 'ण'],
  ['Fk', 'थ'],
  ['/k', 'ध'],
  ['Hk', 'भ'],
  ["'k", 'श'],
  ['"k', 'ष'],
  ['{k', 'क्ष'],
  [',s', 'ऐ'],
  ['ñ', '॰'],
  ['¡', 'ँ'],
  ['¤', 'र्'],
  ['*', '‘'],
  ['^', '’'],
  ['˜', '्'],
  ['¨', 'ू'],
  ['≠', 'क्ष'],
  ['ª', '्र'],
  ['«', 'त्र'],
  ['¬', 'श्र'],
  ['®', 'द्र'],
  ['¯', 'र्'],
  ['±', 'ं'],
  ['²', '़'],
  ['³', 'ङ'],
  ['´', '्'],
  ['µ', 'ं'],
  ['¶', 'फ'],
  ['·', '्र'],
  ['¸', 'ृ'],
  ['¹', 'ँ'],
  ['º', '्'],
  ['»', '्'],
  ['¼', 'श्र'],
  ['½', 'द्ध'],
  ['¾', 'क्ष'],
  ['¿', 'ह्र'],
  ['À', 'ऋ'],
  ['Á', 'ँ'],
  ['Â', 'ज्ञ'],
  ['Ã', 'क्ष'],
  ['Ä', 'त्र'],
  ['Å', 'ऊ'],
  ['Æ', 'ड्ड'],
  ['Ç', 'ट्ट'],
  ['È', 'ठ्ठ'],
  ['É', 'ड्ड'],
  ['Ê', 'ट्ट'],
  ['Ë', 'द्य'],
  ['Ì', 'द्द'],
  ['Í', 'ट्ट'],
  ['Î', 'त्र'],
  ['Ï', 'ह्म'],
  ['Ð', 'हृ'],
  ['Ñ', 'कृ'],
  ['Ò', 'क्त्'],
  ['Ó', 'द्ध'],
  ['Ô', 'ट्ट'],
  ['Õ', 'क्त'],
  ['Ö', 'ड्ड'],
  ['×', 'द्ध'],
  ['Ø', 'क्र'],
  ['Ù', 'त्त'],
  ['Ú', 'रु'],
  ['Û', 'रू'],
  ['Ü', 'क्त'],
  ['Ý', 'फ्र'],
  ['Þ', 'ट्ट'],
  ['ß', 'द्ध'],
  ['à', 'ह्ण'],
  ['á', 'ह्न'],
  ['â', 'ह्म'],
  ['ã', 'ह्य'],
  ['ä', 'ह्ल'],
  ['å', 'ह्व'],
  ['æ', '्र'],
  ['ç', 'प्र'],
  ['è', 'द्ध'],
  ['é', 'त्र'],
  ['ê', 'र्'],
  ['ë', 'ह्'],
  ['ì', 'क्'],
  ['í', 'त्'],
  ['î', 'श्र'],
  ['ï', 'द्य'],
  ['ð', 'द्द'],
  ['ò', 'द्भ'],
  ['ó', 'द्व'],
  ['ô', 'द्य'],
  ['õ', '्र'],
  ['ö', 'त्'],
  ['÷', '।'],
  ['ø', '्र'],
  ['ù', 'ह्'],
  ['ú', 'ू'],
  ['û', '्'],
  ['ü', 'ं'],
  ['ý', '्र'],
  ['þ', 'ध'],
  ['ÿ', '्य'],
  ['v', 'अ'],
  ['b', 'इ'],
  ['m', 'उ'],
  [',', 'ए'],
  ['_', 'ऋ'],
  ['d', 'क'],
  ['[', 'ख्'],
  ['x', 'ग'],
  ['?', 'घ्'],
  ['p', 'च'],
  ['N', 'छ'],
  ['t', 'ज'],
  ['>', 'झ'],
  ['¥', 'ञ'],
  ['V', 'ट'],
  ['B', 'ठ'],
  ['M', 'ड'],
  ['<', 'ढ'],
  ['.', 'ण्'],
  ['r', 'त'],
  ['R', 'त्'],
  ['F', 'थ्'],
  ['n', 'द'],
  ['/', 'ध्'],
  ['u', 'न'],
  ['U', 'न्'],
  ['i', 'प'],
  ['I', 'प्'],
  ['Q', 'फ'],
  ['c', 'ब'],
  ['C', 'ब्'],
  ['H', 'भ्'],
  ['e', 'म'],
  ['E', 'म्'],
  [';', 'य'],
  ['j', 'र'],
  ['y', 'ल'],
  ['Y', 'ल्'],
  ['o', 'व'],
  ['O', 'व्'],
  ["'", 'श्'],
  ['"', 'ष्'],
  ['l', 'स'],
  ['L', 'स्'],
  ['g', 'ह'],
  ['{', 'क्ष्'],
  ['=', 'त्र'],
  ['K', 'ज्ञ'],
  ['J', 'श्र'],
  ['D', 'क्'],
  ['X', 'ग्'],
  ['P', 'च्'],
  ['T', 'ज्'],
  ['G', 'ह्'],
  ['k', 'ा'],
  ['h', 'ी'],
  ['q', 'ु'],
  ['w', 'ू'],
  ['`', 'ृ'],
  ['s', 'े'],
  ['S', 'ै'],
  ['W', 'ॉ'],
  ['a', 'ं'],
  ['~', '्'],
  ['+', '़'],
  ['A', '।'],
  ['\\', '?'],
  ['&', '-'],
  ['%', ':'],
  ['#', 'रु'],
  [':', 'रू'],
  ['}', 'द्व'],
  ['|', 'द्य'],
  [']', ','],
  ['z', '्र']
];

const REPLACE_MAP = new Map<string, string>(REPLACE_PAIRS);
const REPLACE_TOKEN_RE = new RegExp(
  REPLACE_PAIRS.map(([k]) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
  'g'
);

const DEV_CONSONANTS = 'कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसह';
const MATRA_SIGNS = 'ािीुूृेैोौॉंँ़्';

/**
 * Converts a Kruti Dev 010 ASCII string into clean Unicode Devanagari via a single-pass tokenizer
 * so punctuation/digit tokens never cascade (fixes `12:30 -> 12रू30`, `10% -> 10रू`, `³`, `Q+Z`, `Ù`).
 */
export function krutiDevToUnicode(raw: string): string {
  if (!raw) return '';
  let s = raw
    // Strictly repair known intra-word PDF kerning splits without merging real words
    .replace(/\b(vk)\s+(Sj)\b/g, '$1$2')
    .replace(/\b(u)\s+(gh|gk)\b/g, '$1$2')
    .replace(/\b(Fk)\s+(s)\b/g, '$1$2')
    .replace(/\b(g)\s+(S|Sa)\b/g, '$1$2')
    .replace(/\b(dk)\s+(sb)\s+(Z)\b/g, 'dksbZ')
    .replace(/([a-zA-Z]+)\s+([kShwqWaZ+¡~])(?=\s|$|[.,])/g, (m, a: string, b: string) => {
      // Keep plain English words followed by standalone letters (e.g. "Plan A", "Part S", "Chapter W", "I a")
      // using a temporary space sentinel so the post-conversion Devanagari matra-join rule won't merge them either.
      if (/^[A-Z][a-z]{2,}$/.test(a) && /^[A-Za-z]$/.test(b)) return `${a}\uE012${b}`;
      if ((b === 'a' || b === 'A') && /^[A-Za-z]{2,}$/.test(a)) return `${a}\uE012${b}`;
      if (a === 'I' && /^[a-z]$/.test(b)) return `${a}\uE012${b}`;
      return `${a}${b}`;
    });

  // Preserve numeric times, decimals & percentages untouched (`12:30`, `10%`, `12.5%`, `3.14`)
  const protectedTokens: string[] = [];
  s = s.replace(/\b\d+(?:\.\d+)?%|\b\d+:\d+\b|\b\d+\.\d+\b/g, (m) => {
    const idx = protectedTokens.push(m) - 1;
    return `\uE010${idx}\uE011`;
  });

  // High-frequency whole words before single-pass token replacement
  s = s.replace(/\bgSa\b/g, 'हैं').replace(/\bgS\b/g, 'है').replace(/\bvkSj\b/g, 'और').replace(/\bugha\b/g, 'नहीं');

  // Mark chhoti-i `f` and reph `Z` temporarily (after protecting `Q+Z`, `bZ`, and `ZZ`)
  s = s.replace(/Q\+Z/g, '\uE003');
  s = s.replace(/bZ/g, '\uE004');
  s = s.replace(/ZZ/g, '\uE005');
  s = s.replace(/f/g, '\uE001');
  s = s.replace(/Z/g, '\uE002');

  // Single-pass token replacement (eliminates `% -> : -> रू` cascade!)
  s = s.replace(REPLACE_TOKEN_RE, (tok) => REPLACE_MAP.get(tok) ?? tok);
  // Restore protected sequences using decomposed forms so chhoti-i/reph reorder accurately
  s = s.replace(/\uE003/g, 'फ\u093C्र');
  s = s.replace(/\uE004/g, 'ई');
  s = s.replace(/\uE005/g, 'र्');
  // Normalize halant-before-nukta (e.g. half-consonant `D+` -> `क़्`) before chhoti-i/reph reordering
  s = s.replace(/([कखगजडढफ])\u094D\u093C/g, '$1\u093C\u094D');

  // Reorder chhoti-i (`\uE001`) past optional half-consonant cluster + base consonant + nukta
  const chhotiRe = new RegExp(`\\uE001((?:[${DEV_CONSONANTS}]़?्)*[${DEV_CONSONANTS}]़?)`, 'g');
  s = s.replace(chhotiRe, '$1ि');
  s = s.replace(/\uE001/g, 'ि');

  // Reorder reph (`\uE002`) before previous consonant cluster
  const rephRe = new RegExp(`((?:[${DEV_CONSONANTS}]़?्)*[${DEV_CONSONANTS}]़?[${MATRA_SIGNS}]*)\\uE002`, 'g');
  s = s.replace(rephRe, 'र्$1');
  s = s.replace(/\uE002/g, 'र्');

  // Clean common Unicode artifacts (redundant matra combos & precomposed nukta)
  s = s
    .replace(/ाे/g, 'ो')
    .replace(/ाै/g, 'ौ')
    .replace(/ाॉ/g, 'ॉ')
    .replace(/अा/g, 'आ')
    .replace(/आे/g, 'ओ')
    .replace(/आै/g, 'औ')
    .replace(/एे/g, 'ऐ')
    .replace(/([कखगजडढफ])\u093E\u093C/g, '$1\u093C\u093E')
    .replace(/([कखगजडढफ])\u094D\u093Cा/g, '$1\u093C\u093E')
    .replace(/क\u093C/g, 'क़')
    .replace(/ख\u093C/g, 'ख़')
    .replace(/ग\u093C/g, 'ग़')
    .replace(/ज\u093C/g, 'ज़')
    .replace(/ड\u093C/g, 'ड़')
    .replace(/ढ\u093C/g, 'ढ़')
    .replace(/फ\u093C/g, 'फ़')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/([क-ह]़?)[ \t]+([ािीुूृेैोौॉ])/g, '$1$2')
    .replace(/[ \t]{2,}/g, ' ');

  // Restore protected numeric times/percentages and guarded English spaces
  s = s.replace(/\uE010(\d+)\uE011/g, (_, idx) => protectedTokens[Number(idx)] ?? '');
  s = s.replace(/\uE012/g, ' ');

  return s.trim();
}

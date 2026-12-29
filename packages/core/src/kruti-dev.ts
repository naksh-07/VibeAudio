/**
 * Pure zero-dependency Kruti Dev 010 -> Unicode Devanagari detector & converter.
 * Handles legacy Hindi PDFs (like Harry Potter aur Paras Patthar) that store ASCII
 * glyphs mapped via the Kruti Dev 010 font instead of Unicode codepoints (`U+0900..097F`).
 */

const KRUTI_MARKERS = [
  'vkSj',
  'ugha',
  'esa',
  'gS',
  'gSa',
  'Fkk',
  'Fkh',
  'Fk s',
  'D;k',
  'v/;k;',
  'ijar',
  'lksp',
  'cPpk',
  'fy;s',
  'dk',
  'dh',
  'ds'
];

/** Heuristic check: true when text contains Kruti Dev tokens and virtually zero Unicode Devanagari. */
export function looksLikeKrutiDev(text: string): boolean {
  if (!text || text.length < 40) return false;
  const devanagariMatches = text.match(/[\u0900-\u097F]/g);
  if (devanagariMatches && devanagariMatches.length > text.length * 0.05) {
    return false;
  }
  const compact = text.replace(/\s+/g, ' ');
  let hits = 0;
  for (const m of KRUTI_MARKERS) {
    if (compact.includes(m)) hits += 1;
  }
  return hits >= 3;
}

// Ordered multi-char & single-char replacements matching standard Kruti Dev 010 layout
const REPLACE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['ñ', '॰'],
  ['Q+Z', 'फ़्र'],
  ['sas', 'से'],
  ['aa', 'ा'],
  ['ZZ', 'र्'],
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
  ['³', 'र्'],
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
  ['ñ', '॰'],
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
  ['kW', 'ॉ'],
  ['vkS', 'औ'],
  ['vks', 'ओ'],
  ['vk', 'आ'],
  ['v', 'अ'],
  ['bZ', 'ई'],
  ['b', 'इ'],
  ['m', 'उ'],
  ['Å', 'ऊ'],
  [',s', 'ऐ'],
  [',', 'ए'],
  ['_', 'ऋ'],
  ['d', 'क'],
  ['[k', 'ख'],
  ['[', 'ख्'],
  ['x', 'ग'],
  ['?k', 'घ'],
  ['?', 'घ्'],
  ['³', 'ङ'],
  ['p', 'च'],
  ['N', 'छ'],
  ['t', 'ज'],
  ['>k', 'झ'],
  ['>', 'झ'],
  ['¥', 'ञ'],
  ['V', 'ट'],
  ['B', 'ठ'],
  ['M', 'ड'],
  ['<', 'ढ'],
  ['.k', 'ण'],
  ['.', 'ण्'],
  ['r', 'त'],
  ['R', 'त्'],
  ['Fk', 'थ'],
  ['F', 'थ्'],
  ['n', 'द'],
  ['/k', 'ध'],
  ['/', 'ध्'],
  ['u', 'न'],
  ['U', 'न्'],
  ['i', 'प'],
  ['I', 'प्'],
  ['Q', 'फ'],
  ['c', 'ब'],
  ['C', 'ब्'],
  ['Hk', 'भ'],
  ['H', 'भ्'],
  ['e', 'म'],
  ['E', 'म्'],
  [';', 'य'],
  ['j', 'र'],
  ['y', 'ल'],
  ['Y', 'ल्'],
  ['o', 'व'],
  ['O', 'व्'],
  ['\'k', 'श'],
  ['\'', 'श्'],
  ['"k', 'ष'],
  ['"', 'ष्'],
  ['l', 'स'],
  ['L', 'स्'],
  ['g', 'ह'],
  ['{k', 'क्ष'],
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

const DEV_CONSONANTS = 'कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसहक़ख़ग़ज़ड़ढ़फ़य़';
const MATRA_SIGNS = 'ािीुूृेैोौॉंँ़्';

/**
 * Converts a Kruti Dev 010 ASCII string into clean Unicode Devanagari.
 * Includes chhoti-i (`f`), reph (`Z`), and nukta reordering passes.
 */
export function krutiDevToUnicode(raw: string): string {
  if (!raw) return '';
  let s = raw
    // Repair common PDF text-extraction intra-word splits before glyphs like `vk Sj` -> `vkSj`, `g S` -> `gS`
    .replace(/([a-zA-Z])\s+([ksShwqWaZ+¡~])/g, '$1$2')
    .replace(/([vk])\s+(Sj|ks|k)/g, '$1$2')
    .replace(/([Ff])\s+([a-zA-Z])/g, '$1$2')
    .replace(/([M])\s+(ª|M)/g, '$1$2')
    .replace(/\b(vk)\s+(Sj)\b/g, '$1$2')
    .replace(/\b(u)\s+(gk|gh)\b/g, '$1$2')
    .replace(/\b(rk)\s+(s)\b/g, '$1$2')
    .replace(/\b(n)\s+(s)\b/g, '$1$2')
    .replace(/\b(F)\s+(k)\b/g, '$1$2')
    .replace(/\b(g)\s+(S)\b/g, '$1$2');

  // Protect literal spaces and newlines while mapping characters
  s = s.replace(/gS/g, 'है').replace(/gSa/g, 'हैं').replace(/vkSj/g, 'और').replace(/ugha/g, 'नहीं');

  // Mark chhoti-i `f` temporarily so we can place it cleanly after the consonant cluster
  s = s.replace(/f/g, '\uE001');
  // Mark reph `Z` temporarily
  s = s.replace(/Z/g, '\uE002');
  // Fix PDF-split `b` + reph -> `ई` (`dk sb Z` -> `कोई`)
  s = s.replace(/b\uE002/g, 'ई');
  // Mark half-forms that produce trailing halant
  for (const [from, to] of REPLACE_PAIRS) {
    if (from.length === 0) continue;
    s = s.split(from).join(to);
  }

  // Reorder chhoti-i (`\uE001`) past optional half-consonant cluster + base consonant + nukta
  const chhotiRe = new RegExp(`\\uE001((?:[${DEV_CONSONANTS}]्)*[${DEV_CONSONANTS}]़?)`, 'g');
  s = s.replace(chhotiRe, '$1ि');
  s = s.replace(/\uE001/g, 'ि');

  // Reorder reph (`\uE002`) before previous consonant cluster
  const rephRe = new RegExp(`((?:[${DEV_CONSONANTS}]्)*[${DEV_CONSONANTS}][${MATRA_SIGNS}]*)\\uE002`, 'g');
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
    .replace(/([कखगजडढफ])\u094D\u093Cा/g, '$1\u093C')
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

  return s.trim();
}

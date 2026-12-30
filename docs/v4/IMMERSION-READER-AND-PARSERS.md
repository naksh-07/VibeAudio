# VibeAudio v4 — Immersion Reader & Parsers

> **Status**: Code-verified directly against `apps/web/src/features/ImmersionReaderView.tsx`, `apps/web/src/adapters/ebook-loader.ts`, `apps/web/src/domain/chapter-parser.ts`, `apps/android/app/src/main/java/com/vibeaudio/app/SafLibraryPlugin.kt`, `packages/core/src/kruti-dev.ts`, `packages/core/src/ebook-sync.ts`, `packages/core/src/chapter-markers.ts`, and `packages/core/src/srt-parser.ts`.

---

## 1. Immersion Reader (`apps/web/src/features/ImmersionReaderView.tsx`)

`ImmersionReaderView` is a lazy-loaded full-screen modal (`fixed inset-0 z-[70]`, `role="dialog"`, `aria-modal="true"`) rendering reflowable English and Hindi text synchronized live with playback position.

### 1.1 Data & Concurrency Flow

```mermaid
flowchart TD
    Open["ImmersionReaderView mounts (currentBook.bookId)"] --> Clear["Clear docs, syncMaps, stagedFiles, autoLoading"]
    Clear --> LoadDB["Load db.ebooks & db.ebookSyncMaps for targetBookId"]
    LoadDB --> IsNative{"isAndroidNative()?"}
    IsNative -- Yes --> List["SafLibrary.listAppEbooks()"]
    List --> Filter["Filter matching bookId & refresh rule: missing OR ([staged] and missing [sz:N])"]
    Filter --> Read["SafLibrary.readAppEbook(fileName) -> normalize sourceName with [staged] [sz:N] [v2]"]
    Read --> ClearMap["Delete stale db.ebookSyncMaps[bookId:lang] & store in db.ebooks"]
    IsNative -- No --> SelectLang
    ClearMap --> SelectLang["Pick active lang: sole edition -> progressMap.activeAudioLang -> Devanagari chapter check"]
    SelectLang --> ChNum["resolveTargetChapterNum(currentChName)"]
    ChNum --> Match{"readerChapter found?"}
    Match -- No --> Empty["Render 'No matching text chapter' empty state"]
    Match -- Yes --> Apply["applySyncMapToChapter() -> findActiveSentence() -> Render clickable sentences"]
```

- **Race Guard**: `activeBookIdRef` always mirrors `currentBook?.bookId ?? ''`. Async handlers (`handleImportEbook`, `handleImportSync`, `loadStagedByName`) persist to Dexie safely and skip `setState`/toasts if the user switched books mid-flight. The book-load effect also uses a `mounted` cancellation flag.

### 1.2 Android `[staged] [sz:N] [v2]` Auto-Discovery

- **Native discovery** (`SafLibraryPlugin.appEbookDirs()`): scans in order:
  1. `context.getExternalFilesDir("Ebooks")`
  2. `File(context.filesDir, "ebooks")`
  3. `Documents/VibeAudio/Ebooks` (`Environment.DIRECTORY_DOCUMENTS`)
- **Native safety checks**: canonical-path prefix check prevents symlink/traversal escape; restricts extensions to `.json` / `.ebook.json`; enforces `MAX_EBOOK_BYTES = 15 MB`; deduplicates filenames via `seen`; `readAppEbook()` rejects `/`, `\`, and `..`. Metadata (`bookId`, `lang`, `title`, `author`) is sniffed from the first `16 KB` head buffer using regex.
- **Refresh invariant**: auto-loading overwrites an existing Dexie ebook **only** when `existing.sourceName` includes `[staged]` **and** does not contain `[sz:${f.sizeBytes}]`. User-imported EPUB/PDF/JSON books never carry `[staged]` and are never clobbered.
- **Tag format**: auto-loaded bundles write `sourceName: "${raw.sourceName || m.fileName} [staged] [sz:${m.sizeBytes}] [v2]"` and delete any prior `db.ebookSyncMaps` entry for `${targetBookId}:${l}`. *(Note: manual `loadStagedByName()` currently writes `[staged] [v2]` without `[sz:N]`, so a subsequent auto-discovery check sees `[staged]` without `[sz:${f.sizeBytes}]` and refreshes it once to attach the size marker.)*

### 1.3 Dual EN / `हिंदी` Track + Text Switching

When both `docs.en` and `docs.hi` are present, the header renders a segmented `EN` / `हिंदी` toggle calling `handleSwitchLang(nextLang)`:

1. Sets reader `lang = nextLang`, clears `userScrolledAway = false`, and resets `scrollRef.current.scrollTop = 0`.
2. Checks `hasAudioForLang` (`currentBook.chaptersEn?.length` for `en`, `currentBook.chaptersHi?.length` for `hi`).
3. Determines current audio language from `progressMap[bookId]?.activeAudioLang`, falling back to URL comparison (`currentBook.chapters[0]?.url === currentBook.chaptersEn[0]?.url`).
4. Invokes `useVibeStore.switchAudioLanguage(nextLang)` **only** if the target audio exists and differs from the active stream. Inside the store, `switchAudioLanguage` maps to the same chapter via `matchChapterNumber(curChName) ?? 1` (falling back to clamped index), persists `activeAudioLang`, resets `positionMs = 0`, and guards the confirmation toast with `langSwitchSeq` + `openSeq === seqBeforeOpen + 1`.

Initial language selection order when a book opens:
1. Sole available doc (`docs.en && !docs.hi` -> `'en'`, `docs.hi && !docs.en` -> `'hi'`).
2. `progressMap[targetBookId]?.activeAudioLang` if `'hi' | 'en'`.
3. Devanagari detection on current audio chapter name (`/[\u0900-\u097F]/.test(chName)` -> `'hi'`, else `'en'`).

### 1.4 `resolveTargetChapterNum` & Missing-Chapter Empty State

```ts
function resolveTargetChapterNum(rawName: string): number | null
```

1. Delegates first to `matchChapterNumber(rawName)` from `@vibeaudio/core`.
2. If `null`, matches lowercase front-matter markers (`prologue`, `opening credit`, `front matter`, `introduction`, `preface`, `foreword`, `प्रस्तावना`, `भूमिका`) and maps them to **`0`**.
3. Otherwise returns `null`.
4. **Empty state**: if `activeDoc` exists but `readerChapter` is `null`, renders `"No matching text chapter"` with tailored copy:
   - `targetChNum === null`: `"“<currentChName || Track N>” has no matching chapter number in <title>."`
   - `targetChNum !== null`: `"Chapter <N> was not found in this <Hindi|English> ebook edition."`

### 1.5 `scrollend` Auto-Scroll & `"Jump to Audio"` Center-Distance Guard

- **Programmatic scroll**: whenever `syncState.index`, `followAudio`, `userScrolledAway`, or `readerChapter?.chapterNum` changes (and auto-scroll is active), the effect sets `programmaticScrollRef.current = true`, attaches a `{ once: true }` `scrollend` listener to `scrollRef.current`, calls `activeSentRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' })`, and arms a `2000 ms` fallback timeout so browsers lacking `scrollend` or interrupted animations still clear the ref.
- **Manual scroll handler**: ignores events when `programmaticScrollRef.current || !followAudio`. Measures vertical distance from the active sentence's center to the scroll container's center:
  ```ts
  const distFromCenter = Math.abs((sr.top + sr.height / 2) - (cr.top + cr.height / 2));
  if (distFromCenter < cr.height * 0.45) { setUserScrolledAway(false); return; }
  setUserScrolledAway(true);
  ```
- When `userScrolledAway && activeDoc`, a floating `"Jump to Audio"` pill renders at `bottom: calc(92px + var(--safe-bottom))` to snap back immediately.

### 1.6 Interactive Controls

- **Sync tier header badge**: `Exact SMIL` (`exact_smil`), `Exact Sync` (`exact_aligned`), `Live Match` (`live_fuzzy`), `Est. Sync` (`estimated`).
- **Tap-to-seek sentence**: seeks to `sent.startMs` when timed, otherwise proportional `Math.round((idx / Math.max(1, timedSentences.length)) * durationMs)`.
- **`Aa` typography popover**: font size `15–28 px` (default `19 px`, `lineHeight: 1.72`), `Auto-Scroll On/Off`, `+ Book`, `+ Sync`.
- **Bottom audio bar**: rewind/play-pause/forward plus sentence bookmarking (saves `quoteText: s?.text?.slice(0, 260)` labeled `Page N` or `Ch N`).

---

## 2. Ebook Loader (`apps/web/src/adapters/ebook-loader.ts`)

Exports `parseSmilClockMs`, `parseSmilXml`, `importEbookBundle`, and `importSyncMapFile`. Heavy dependencies (`jszip`, `pdfjs-dist`) are dynamically imported on demand.

### 2.1 Safety Caps

| Constant | Value | Applies To |
| :--- | :--- | :--- |
| `MAX_OUTER_EBOOK_BYTES` | `50 * 1024 * 1024` (50 MB) | Input `.epub` and `.pdf` file size |
| `MAX_OUTER_JSON_BYTES` | `15 * 1024 * 1024` (15 MB) | Input `.ebook.json` and `.sync.json` file size |
| `MAX_ZIP_ENTRIES` | `500` | Total archive entry count in `.epub` |
| `MAX_ZIP_ENTRY_BYTES` | `5 * 1024 * 1024` (5 MB) | Per-entry uncompressed limit during stream inflation |
| `MAX_ZIP_TOTAL_BYTES` | `40 * 1024 * 1024` (40 MB) | Cumulative uncompressed archive budget |
| `MAX_PDF_PAGES` | `2500` | Maximum extracted PDF pages |

### 2.2 EPUB3 Path (JSZip + SMIL Matching + Zip-Bomb Protection)

1. **Streaming zip-bomb guard (`readZipTextSafe`)**: prefers `entry.internalStream('uint8array')`, counting `entryBytes` and `tracker.totalBytes` chunk-by-chunk and pausing/rejecting immediately on cap breach before full buffer allocation. Falls back to `entry.async('uint8array')` with identical post-read checks if `internalStream` is absent.
2. **Container & OPF resolution**: reads `META-INF/container.xml` -> `<rootfile full-path="...">` (with regex fallback on `parsererror`, default `OEBPS/content.opf`). Uses `resolveZipPath()` to normalize `..`, `.`, `\`, and URL-encoded segments cleanly.
3. **Manifest & SMIL indexing**: indexes manifest `<item>` entries (`href`, `media-type`, `media-overlay`). Parses every `.smil` / SMIL media-type entry via `parseSmilXml()`:
   - Matches `<par>` elements by `localName`, extracting `<text src="file#fragmentId">` and `<audio clipBegin clipEnd src>`.
   - `parseSmilClockMs()` supports `hh:mm:ss.fff`, `mm:ss.fff`, and unit suffixes `ms`, `s`, `min`, `h`.
   - Builds two maps: `smilByPath` (full resolved zip path) and `smilByBase` (basename fallback).
4. **Spine processing & SMIL matching priority**:
   - Strips `script,style,noscript,svg,iframe,object,embed` and appends `\n` after block elements (`p,div,h1..h6,li,br,blockquote`). Skips spine documents shorter than `80` chars.
   - Assigns chapter number via `matchChapterNumber(heading)`; front-matter headings (`prologue|preface|foreword|introduction|copyright|dedication|contents|प्रस्तावना|परिचय`) on the first chapter map to `0`.
   - **SMIL lookup order**: (1) explicit `item.overlayId` -> exact `resolveZipPath(smilDir, p.src) === entryPath`, falling back to basename match; (2) `smilByPath.get(entryPath)` -> `smilByBase.get(entryBase)`.
   - When SMIL matches exist, looks up `xdoc.getElementById(p.fragmentId)` for exact sentence text and emits an `EbookSyncMap` (`schemaVersion: 1`, `source: 'smil'`, sentence IDs `ep_${lang}_c${matched}_${p.fragmentId}`). Otherwise falls back to `splitIntoSentences()`.

### 2.3 PDF Path (`pdfjs-dist@^6.5.438` Offline Assets)

- **Worker & offline fonts**: dynamically imports `pdfjs-dist`, points `GlobalWorkerOptions.workerSrc` to `new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url)`, disables JS evaluation (`isEvalSupported: false`), and loads bundled offline assets from `./pdfjs/cmaps/` (`cMapPacked: true`) and `./pdfjs/standard_fonts/`.
- **Line grouping via `hasEOL`**: iterates `tc.items`, concatenating `it.str` fragments into `curLine` and flushing a trimmed line whenever `it.hasEOL` is true (plus trailing buffer flush).
- **Memory discipline**: invokes `page.cleanup()` in an inner `finally` block after every page and `await loadingTask.destroy()` in the outer `finally` block.
- **Script & Kruti Dev detection**: inspects the first 8 pages (`rawPages.slice(0, 8)`), running `looksLikeKrutiDev(sample)` and `/[\u0900-\u097F]/` to auto-select `'hi'` vs `'en'` and enable per-line Kruti Dev conversion.
- **Running header/footer frequency stripping**: on pages with `>= 3` lines, inspects edge indices `[0, 1, lines.length - 2, lines.length - 1]`. Normalizes each candidate with `normEdgeKey()` (strips leading/trailing 1–4 digit page numbers and delimiters `-–—|.`). Keys appearing on **`>= 3` pages** (`repeatingEdges`) and standalone page numbers (`isStandalonePageNum`) are removed strictly from edge positions.
- **TOC-dense page skip**: counts lines (`length <= 96`) matching `matchChapterNumber(line)`. If `chapterMatchesOnPage >= 4`, flags `isTocPage = true` and suppresses chapter switching so table-of-contents pages never fracture chapter numbering.
- **Front-matter safety**: pages before the first recognized chapter live in `chapterNum = 0`, preventing Chapter 1 from shifting to Chapter 2. Chapter transitions require `firstHeadingNum > current.chapterNum`.

---

## 3. Kruti Dev 010 Converter (`packages/core/src/kruti-dev.ts`)

Zero-dependency detector and single-pass converter repairing legacy ASCII-mapped Hindi PDFs into Unicode Devanagari (`U+0900..U+097F`).

### 3.1 Detection Heuristic (`looksLikeKrutiDev`)

Uses word-boundary set matching against `KRUTI_WORD_MARKERS` (26 markers: `vkSj`, `ugha`, `esa`, `gS`, `gSa`, `Fkk`, `Fkh`, `Fks`, `D;k`, `v/;k;`, `ijar`, `lksp`, `cPpk`, `fy;s`, `dk`, `dh`, `ds`, `ij`, `fd`, `rks`, `tks`, `x;k`, `,d`, `us`, `ls`, `gks`) to avoid English substring false positives (e.g., `"vodka adhocracy kids"`).

All four conditions must pass:
1. `text.length >= 40`
2. Existing Devanagari characters `<= text.length * 0.05`
3. Whitespace-split `tokens.length >= 8`
4. After stripping outer punctuation `[("'\[.!?]+` / `[)"'\].!?]+`, `markerCount >= 3` **and** `markerCount / tokens.length >= 0.08`.

### 3.2 Exact Conversion Ordering (`krutiDevToUnicode`)

Ordering is critical to prevent cascading corruption (such as `% -> : -> रू` turning `10%` into `10रू` or `12:30` into `12रू30`) and broken nukta/reph reordering:

1. **Intra-word PDF kerning repairs**: strictly fixes known splits (`vk Sj`, `u gh|gk`, `Fk s`, `g S|Sa`, `dk sb Z`, and trailing matra splits).
2. **Numeric/time/percentage shielding**: replaces `\b\d+(?:\.\d+)?%|\b\d+:\d+\b|\b\d+\.\d+\b` with Private Use Area placeholders `\uE010${idx}\uE011`.
3. **High-frequency whole words**: replaces `\bgSa\b` -> `हैं`, `\bgS\b` -> `है`, `vkSj` -> `और`, `ugha` -> `नहीं`.
4. **Sentinel tagging before token pass**: `Q+Z` -> `\uE003`, `f` -> `\uE001` (chhoti-i), `Z` -> `\uE002` (reph), `b\uE002` -> `ई`.
5. **Single-pass longest-first token map**: compiles `REPLACE_PAIRS` into `REPLACE_TOKEN_RE` backed by `REPLACE_MAP.get(tok)` so multi-char glyphs match first and mapped punctuation never re-enters substitution.
6. **Nukta normalization before reordering**:
   - Restores `\uE003` -> `'फ\u093C्र'` (decomposed base + nukta).
   - Normalizes halant-before-nukta `([कखगजडढफ])\u094D\u093C` -> `$1\u093C\u094D` (e.g., `D+` -> `क़्`).
7. **Chhoti-i (`\uE001`) reordering**: moves `\uE001` past `(?:[DEV_CONSONANTS]़?्)*[DEV_CONSONANTS]़?` as trailing `ि` (stray `\uE001` -> `ि`).
8. **Reph (`\uE002`) reordering**: moves `\uE002` before `(?:[DEV_CONSONANTS]़?्)*[DEV_CONSONANTS]़?[MATRA_SIGNS]*` as leading `र्` (stray `\uE002` -> `र्`).
9. **Unicode cleanup & precomposition**: collapses redundant matras (`ाे`->`ो`, `ाै`->`ौ`, `ाॉ`->`ॉ`, `अा`->`आ`, `आे`->`ओ`, `आै`->`औ`, `एे`->`ऐ`), swaps nukta before `ा` (`\u093E\u093C` and `\u094D\u093Cा` -> `\u093C\u093E`), composes precomposed nukta consonants (`क़`, `ख़`, `ग़`, `ज़`, `ड़`, `ढ़`, `फ़`), strips control chars, removes stray spaces before matras, collapses repeated spaces.
10. **Restore numeric placeholders**: swaps `\uE010(\d+)\uE011` back from `protectedTokens` and `.trim()`.

---

## 4. 4-Tier Hybrid Sync Engine (`packages/core/src/ebook-sync.ts`)

| Tier | `SyncTier` Value | Source | Selection Rule in `findActiveSentence()` |
| :--- | :--- | :--- | :--- |
| 1 | `'exact_smil'` | EPUB3 `.smil` Media Overlays | `syncSource === 'smil'` and binary search hits a timed sentence covering `safePos` |
| 2 | `'exact_aligned'` | Pre-aligned `.sync.json` / ForcedAligner | `syncSource !== 'smil'` and binary search hits a timed sentence covering `safePos` |
| 3 | `'live_fuzzy'` | Active `.srt` / live ASR cue | Fallback when untimed/past timed tail, `liveCueText.trim().length >= 6`, and Jaccard similarity `>= 0.3` inside `radius = 14` |
| 4 | `'estimated'` | Chapter-relative proportion | Baseline `Math.min(len - 1, Math.floor(clamp(safePos / safeDur, 0, 0.9999) * len))` |

### Key Functions & Bounds

- **`matchChapterNumber(rawName)`**: normalizes Devanagari digits (`०-९` -> `0-9`), rejects `opening credit`, `end credit`, and `copyright`. Anchored regex matches `chapter|ch|अध्याय|भाग` + 1–3 digits, or English/Hindi word numbers (`WORD_NUMS`: English 1–20 + 30/40/50 with compound support like `twenty-one`; Hindi `एक`–`बीस` with nukta/chandrabindu variants `पांच/पाँच`, `छह/छः`, `पंद्रह/पन्द्रह`).
- **`formatShortChapterLabel(chapterName, chapterIndex)`**: canonical short label across dock/drive/home/bookmarks (`Opening Credits`, `End Credits`, `Prologue`/`प्रस्तावना`, `Epilogue`/`उपसंहार`, `Ch ${num}`, fallback `Ch ${safeIdx + 1}`).
- **`splitIntoSentences(rawText, chapterNum, pageNum?, idPrefix = 's')`**: protects abbreviations (`Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|e.g|i.e`) with `\uE020` and ellipses with `\uE021\uE021\uE021`, splits on `(?<=[.!?।]["”’']?)\s+(?=[\p{L}\p{N}“"‘'—-])`, emits IDs `${idPrefix}_c${chapterNum}_${idx + 1}`.
- **`fuzzyMatchSentenceInWindow(sentences, cueText, centerIdx, radius = 12)`**: Unicode-safe tokenization (`[^\p{L}\p{M}\p{N}\s]`, token length `>= 2`), requires `qTokens.size >= 2`, computes Jaccard overlap/union inside `[centerIdx - radius, centerIdx + radius]`, accepts best hit only if `bestScore >= 0.3`.
- **`applySyncMapToChapter(sentences, alignment?)`**: immutable overlay matching `sentenceId`. Accepts an entry **only** when both `startMs` and `endMs` are finite numbers, `startMs >= 0`, and `endMs >= startMs`.
- **Mixed timed/untimed binary search**: `findActiveSentence()` collects only sentences with finite `startMs` and `endMs`, sorts by `startMs`, binary-searches `startMs <= safePos`. If `safePos < timed[0].startMs`, snaps to `timed[0].idx`. If the last timed entry is followed by untimed sentences and `safePos > hit.endMs + 2000`, falls through to Tier 3 / Tier 4 instead of freezing on the last timed sentence.

---

## 5. Chapter, Sidecar & Subtitle Parsers

### 5.1 Local Audio & MP4 `chpl` Parser (`apps/web/src/domain/chapter-parser.ts`)

- **Supported extensions (`AUDIO_EXT_RE`)**: `m4b`, `m4a`, `mp3`, `ogg`, `oga`, `opus`, `flac`, `wav`, `mka`, `aac`, `wma`, `3gp`, `amr`, `awb`, `aiff`, `mp2`, `m4v`, `mkv`, `webm`.
- **Stable ID**: `local_${slug}_${fnv1aHex8}_${first.size}` (FNV-1a 32-bit hash: offset `2166136261`, prime `16777619`).
- **Two-stage `extractM4bChapters(file, knownDurationMs)`**:
  1. `music-metadata` `parseBlob` with `duration: true`, `skipPostHeaders: false`, `includeChapters: true` (extracts QuickTime `chap` tracks & Vorbis/ID3 chapters; requires `> 1` chapter).
  2. Zero-dependency `DataView` MP4 box walker handling non-faststart **tail `moov` atoms** past 4 MB without loading full audiobooks into RAM. `readBoxHeader()` supports standard 32-bit, 64-bit extended (`rawSize === 1`), and EOF (`rawSize === 0`) boxes. Caps `moov` read at `MAX_MOOV_BYTES = 16 MB`. Walks `moov` -> `mvhd` (`version 0/1` timescale/duration) + `udta` -> `chpl` (Nero `version 0/1`, 100 ns timestamps divided by `10_000` -> ms, UTF-8 title bytes, sorted with computed `durationMs`).
- **Chapter source precedence in `parseLocalFilesToBook(files, folderLabel?)`**:
  1. Embedded OverDrive `TXXX` XML tag (single audio file)
  2. Companion `.cue` sheet (single-file or multi-file matched by lowercase filename)
  3. Companion `openbook.json` Libby manifest (single audio file)
  4. Embedded M4B/M4A/MP4 chapters via `extractM4bChapters()` (single audio file)
  5. Natural-sorted multi-file tracks (`naturalCompare`)
- **Blob persistence map**: returns `{ book, blobs, blobSlotByChapterUrl }` so `useVibeStore.importLocalFiles()` saves binaries to `db.localBlobs` under `cover` / `file:${idx}` and swaps ephemeral `blob:` URLs to `idb-blob://` markers.

### 5.2 CUE, OverDrive, Libby & SABP XML (`packages/core/src/chapter-markers.ts`)

| Format | Function | Key Details |
| :--- | :--- | :--- |
| `.cue` | `parseCueSheet(raw)` | Strips BOM, preserves `FILE` directives (multi-file), parses `TRACK N AUDIO`, `TITLE`, `INDEX 01 MM:SS:FF` at **75 frames/sec**, computes `durationMs` strictly between adjacent tracks with the same lowercase `fileName`, badge `'CUE'`. |
| OverDrive XML | `parseOverDriveMarkers(xml)` | Extracts `<Marker>` -> `<Name>` & `<Time>` (supports CDATA + safe XML entity/codepoint unescaping clamped to `0..0x10ffff`), sorts by `startMs`, badge `'OverDrive'`. |
| Libby `openbook.json` | `parseLibbyChapters(rawJson)` | Builds cumulative `spine` offset map (URL-decoded, skipping NaN/non-positive durations), resolves `nav.toc` paths + `#t=` / `#MM:SS` / `#seconds` fragments, sorts by `startMs`, badge `'Libby'`. |
| SABP Bookmarks XML | `parseSabpBookmarksXml(xml, bookId, chapters?)` / `serializeSabpBookmarksXml(bookmarks)` | Deterministic FNV-1a IDs (`sabp_bm_${hex}` from `${bookId}:${fileName}:${safePos}:${title}`) ensure idempotent re-imports. `resolveSabpChapterIndex()` strips query/hash, URI-decodes, matches basename against `sourceUri \|\| url` first, then `name` (basename or stem) and `sourceUri`/`url` stem, defaulting to `0`. Serializes with 4-space indent + CRLF (`<root/>` when empty), omitting `deletedAt` tombstones. |
| SABP Characters XML | `parseSabpCharactersXml(xml, bookId)` / `serializeSabpCharactersXml(characters)` | Deterministic FNV-1a IDs (`sabp_ch_${hex}` from `${bookId}:${name}`), skips blank `<name>`, same 4-space CRLF XML formatting. |

### 5.3 SRT / VTT Parser & Formatter (`packages/core/src/srt-parser.ts`)

- **`parseSrt(raw, lang?)`**: strips UTF-8 BOM and leading `WEBVTT` header, normalizes CRLF/CR to LF, splits on `\n[ \t]*\n+`, ignores `NOTE` / `STYLE` / `REGION` VTT blocks, locates `SRT_TIME_LINE_RE` in the first 2 lines of a block, strips cue positioning settings after the end timestamp, parses `,` or `.` fractional ms padded to 3 digits, strips ASS `{\an8}` tags (`\{\\[^}]*\}`) and allowed inline HTML tags (`i|b|u|em|strong|font|s|ruby|rt|v|c`), sorts by `startMs`, and re-indexes `1..N`.
- **`formatSrt(cues)`**: outputs CRLF-delimited `HH:MM:SS,mmm --> HH:MM:SS,mmm` blocks (returns `''` for empty arrays).
- **`findActiveCueIndex(cues, positionMs)` / `findActiveCue`**: $O(\log n)$ binary search for last `startMs <= positionMs`, then scans back up to 4 entries (`i >= candidate - 4`) checking `positionMs <= cues[i].endMs + 400` to capture overlapping cues cleanly.
- **`searchSpoilerFreeCues(cues, maxPositionMs, query, limit = 6)`**: pure JS counterpart to native `RagIndexManager.searchSpoilerFree()`, strictly filtering `c.endMs <= Math.max(0, maxPositionMs)`. Empty or `'recap'` queries return the latest `limit` eligible cues; otherwise matches any Unicode token (`length >= 2`) via case-insensitive substring search.

# 04 — Data Storage, Persistence Schemas & Parsers

> Exhaustive reference for SABP's folder-first library architecture, Java-serialized caches, portable XML sidecars, `SharedPreferences` key dictionary, SAF scanner & file parsers, and USB incremental backup guards.

---

## 1. Folder-First Storage Architecture

SABP uses **zero SQLite/Room databases**. The filesystem *is* the library hierarchy, accessed via Android Storage Access Framework (SAF) tree URIs (`g7.smali`):

- **Recommended Hierarchy:** `Audiobooks/Author Name/Book Title/*.mp3` (1 subfolder = 1 book, even for single-file `.m4b` books).
- **Loose `.m4b` Warning:** If audio files (such as `*.m4b`) are placed directly in a root folder, SABP displays `move_m4b_files` / `please_move_audio_files` warning that they will stack into one giant book unless moved into separate subfolders.
- **Folder Merge:** Users can merge multi-disc subfolders (`CD1`, `CD2`, `CD3`) into a single logical book via long-press (`merge_folders`).
- **`.nomedia` Hiding:** `dialog_create_nomedia_files.xml` creates `.nomedia` files in selected root folders so Android media scanners and galleries ignore audiobook files/covers (`cant_hide_root_folder_summary` advises renaming or creating a new root folder if Android fails to respect `.nomedia`).
- **Root Folder Cache:** Stored under `rootCachePath` (`EmbeddedCover.jpg`, `mh_v25.dat`, `history.dat`, `position.sabp.dat`).

---

## 2. Persistence Artifacts & XML Schemas

| Artifact / Filename | Format | Location | Purpose |
| --- | --- | --- | --- |
| `BookData` | Java Serialized | App internal / cache state | Master per-book state & playback settings (32 fields) |
| `mh_v25.dat` | Java Serialized (`MetadataHolder`) | Book cache folder | Cached file list, durations, chapters, `.srt` files, companion docs |
| `position.sabp.dat` | Java Serialized (`BookDataBackup`) | Book folder / backup | Portable binary backup of book position & settings |
| `history.dat` | Java Serialized (`ArrayList<BookHistoryNode>`) | Book cache folder | Rescue timeline of play/pause/seek/jump actions |
| `bookmarks.sabp.xml` | UTF-8 XML (`\r\n`, 4-space indent) | Book folder | Portable user bookmarks (`Bookmark`) |
| `characters.sabp.xml` | UTF-8 XML (`\r\n`, 4-space indent) | Book folder | Portable story character glossary (`CharacterDescription`) |
| `statistics.xml` & `statistics copy.xml` | UTF-8 XML (`\r\n`, 4-space indent) | `!Smart AudioBook Player Statistics/` (with `.nomedia`) | Local-only monthly/per-book playback statistics (`BookStatistics`) + automatic safety copy |
| `info.txt` (or `Info.txt`) | Plain Text | Book folder | Book description (manual or saved from Goodreads search) |

### 2.1 Exact XML Schemas

All three XML writers (`Bookmark.smali`, `CharacterDescription.smali`, `statistics/a.smali`) configure the XSLT `Transformer` identically: `indent="yes"`, `{http://xml.apache.org/xslt}indent-amount="4"`, `{http://xml.apache.org/xalan}line-separator="\r\n"`.

#### `bookmarks.sabp.xml` (`Bookmark.smali`)
```xml
<root>
    <bookmark>
        <title>...</title>
        <description>...</description>
        <fileName>...</fileName>
        <filePosition>...</filePosition>
    </bookmark>
</root>
```

#### `characters.sabp.xml` (`CharacterDescription.smali`)
```xml
<root>
    <character>
        <name>...</name>
        <description>...</description>
    </character>
</root>
```

#### `statistics.xml` & `statistics copy.xml` (`statistics/a.smali`)
```xml
<root>
    <book>
        <path>...</path>
        <time>YYYY-MM seconds ...</time>
        <note>...</note>
    </book>
</root>
```
*(Note: `statistics/a.smali` writes space-delimited month-key and playback-second values into `<time>` and automatically creates `.nomedia` inside `!Smart AudioBook Player Statistics/` plus a mirror `statistics copy.xml` for crash resilience.)*

---

## 3. Complete Domain Model Schemas & Enums

### 3.1 `BookData` (32 fields, `BookData.smali`, `serialVersionUID = 1L`)

| Field | Type | Transient | Role |
| --- | --- | --- | --- |
| `mFolderUri` | `String` | No | SAF tree URI string identifying the book folder |
| `mCachePath` | `String` | No | Book-specific cache directory path |
| `mRootCachePath` | `String` | No | Parent root-folder cache path |
| `mBookState` | `BookData$BookState` | No | Lifecycle state (`New`, `Started`, `Finished`, etc.) |
| `mBookQueuePosition` | `int` | No | Index in `BookQueueActivity` |
| `mCurrentFileIndex` | `int` | No | Active audio file index |
| `mFileName` | `String` | No | Active audio filename |
| `mFilePosition` | `int` | No | Current position within file (ms/s per internal unit) |
| `mFileDuration` | `int` | No | Duration of current file |
| `mNumberOfFiles` | `int` | No | Total audio files in book |
| `mCurrentPlaybackTimeCache` | `int` | No | Cached elapsed book playback time |
| `mTotalPlaybackTimeCache` | `int` | No | Cached total book duration |
| `mPlaybackSpeed` | `float` | No | Active per-book playback speed |
| `mSavedPlaybackSpeed` | `float` | No | Secondary speed for `ActionToggleSpeed` |
| `mBoostVolume` | `int` | No | Volume boost level (`0..3`) |
| `mSkipSilence` | `int` | No | Per-book skip silence level |
| `mEqualizerLevels` | `EqualizerLevels` | No | Per-book 5-band EQ, balance, mono, pitch, denoise |
| `mRepeatSettings` | `RepeatSettings` | No | Per-book File/Book repeat configuration |
| `mSkipStartEndSettings` | `SkipStartEndSettings` | No | Per-book intro/outro skip configuration |
| `mShowId3Titles` | `boolean` | No | Toggle between ID3 track titles and filenames |
| `mCoverName` | `String` | No | Selected cover filename (e.g., `"EmbeddedCover.jpg"`) |
| `mEmbeddedCoverFromFileName` | `String` | No | Source audio file from which embedded cover was extracted |
| `mInfoTxtExists` | `boolean` | No | Whether `info.txt` exists in book folder |
| `mLastOpenedTextFile` | `String` | No | Last opened companion `.pdf`/`.epub`/`.fb2`/`.doc` |
| `mProcessedMp3Length` | `long` | No | Cumulative MP3 byte length processed by Opus converter |
| `mLastPlaybackTime` | `long` | No | Epoch timestamp of last playback |
| `mAddTime` | `long` (`final`) | No | Epoch timestamp when book was first added |
| `c` | `MetadataHolder` | **Yes** | In-memory reference to deserialized `mh_v25.dat` |
| `e` | `ArrayList` | **Yes** | In-memory list (chapters/history) |
| `f` | `boolean` | **Yes** | Transient runtime flag |
| `g` | `int` | **Yes** | Transient runtime state |

### 3.2 `BookDataBackup` (`position.sabp.dat`, 19 fields, `BookDataBackup.smali`, `serialVersionUID = 1L`)

Stores portable recovery state: `mBookCreationTime` (`Date`), `mBookQueuePosition`, `mBookState`, `mBoostVolume`, `mCoverName`, `mCurrentPlaybackTimeCache`, `mEqualizerLevels`, `mFileName`, `mFilePosition`, `mLastOpenedTextFile`, `mLastPlaybackTime`, `mPlaybackSpeed`, `mProcessedMp3Length`, `mRepeatSettings`, `mShowId3Titles`, `mSkipSilence`, `mSkipStartEndSettings`, `mTotalPlaybackTimeCache`.

### 3.3 `MetadataHolder` (`mh_v25.dat`, 9 fields, `MetadataHolder.smali`, `serialVersionUID = 1L`)

| Field | Type | Transient | Role |
| --- | --- | --- | --- |
| `mFileInfo` | `MetadataHolder$FileInfo[]` | No | Ordered array of audio file metadata (supports `l()` filename, `k()` ID3 title, `m()` cumulative start offset) |
| `mFileIndex` | `HashMap` (`final`) | No | Fast filename-to-index lookup map |
| `mChapterFileInfo` | `MetadataHolder$ChapterFileInfo[]` | No | Parsed chapter metadata from audio/CUE/Libby sources |
| `mSrtFileInfo` | `MetadataHolder$SrtFileInfo[]` | No | Discovered `.srt` subtitle tracks |
| `mTextFiles` | `String[]` | No | Companion document paths prefixed by `"PDF/"`, `"EPUB/"`, `"FB2/"`, `"DOC/"` |
| `mTextFilesExtensions` | `String` | No | Summary string of companion document extensions |
| `mTotalPlaybackTime` | `int` | No | Aggregate duration across all files in book |
| `c` / `e` | `boolean` / `int` | **Yes** | Transient dirty/version flags |

### 3.4 Remaining Models & Enums

| Model / Enum | Fields / Enum Constants |
| --- | --- |
| **`Bookmark`** (`Bookmark.smali`, `serialVersionUID = 1L`) | `mTitle` (`String`), `mDescription` (`String`), `mFileName` (`String`), `mFilePosition` (`int`) |
| **`CharacterDescription`** (`CharacterDescription.smali`, `serialVersionUID = 1L`) | `mName` (`String`), `mDescription` (`String`) |
| **`BookHistoryNode`** | `mAction` (`BookHistoryNode$Action`), `mFileName`, `mFilePosition`, `mTime` *(class smali fields not dumped; referenced via `BookData` & `HistoryActivity`)* |
| **`EqualizerLevels`** | Static `c: float[]` (`[60, 230, 910, 4000, 14000]` Hz); exposes `g(int band)` (`±15 dB`), `e()` (Balance), `h()` (Mono), `i()` (Pitch), `f()` (RNNoise Denoise), `b()` (isFlat). *(Exact internal field names not printed in smali dump; UI binds `sbLevel0..4`, `sbBalance`, `cbMono`, `sbPitch`, `cbDenoise`.)* |
| **`RepeatSettings`** | Wraps `RepeatSettings$Mode` (`File2`, `File3`, `File4`, `File5`, `File1000`, `Book2`, `Book3`, `Book4`, `Book5`, `Book1000`). *(Internal fields not printed in dump.)* |
| **`SkipStartEndSettings`** | Holds per-book intro/outro skip durations (`dialog_skip_start_end.xml`). *(Internal fields not printed in dump.)* |
| **`BookStatistics`** (`statistics/BookStatistics`) | `mPathShort`, `mPathLong`, `mPlaybackTime` (monthly map), `mTotalTime`, `mNote` (`statistics/a.smali` + `teardown.md`) |
| **`GlobalChapter` / `Chapter` / `Srt`** | Internal runtime/chapter/subtitle structs used by `PlayerService`, `MetadataHolder`, `y7.smali`. *(Exact field names not printed in static dump.)* |
| **`BookData$BookState`** | `New`, `Started`, `Finished`, `Unread`, `Read`, `Music` |
| **`BookHistoryNode$Action`** | `Prev`, `Next`, `Start`, `Pause`, `Back`, `Fwd`, `ManualSetPosition`, `Sleep` |
| **`SearchCoverActivity$SearchEngine`** | `Google`, `Bing` |
| **`SmartMediaPlayer$PlaybackMode`** | `Bass`, `Normal` |

---

## 4. Complete `SharedPreferences` Key Dictionary

Extracted from all 9 preference-owning classes in `backend_evidence.md`:

| Owner Class | Keys | Notes / Observed Defaults |
| --- | --- | --- |
| **`LibrarySettingsActivity`** | `bookSorting`, `libraryLayout`, `openLibraryInAllBooksTab`, `playbackStatisticsEnabled`, `quickScroll`, `rootCachePath`, `showBookQueueButton`, `showFolderViewButton_v2`, `showSearchButton`, `showSortButton` | Controls library tabs, sort order, folder layout, stats recording, and toolbar visibility |
| **`PlaybackStatisticsActivity`** | `statisticsSort`, `statisticsTimePeriod` | Sort mode & Month/Year grouping |
| **`BookmarksActivity`** | `showFilenames` | Toggle audio filenames in bookmark list |
| **`PlayerSettingsActivity`** | `askForReviewTime`, `locked`, `trialStartTime`, `wmaFilesSupport` | Button lock state, Play Core In-App Review prompt timing, 30-day trial start timestamp, WMA probe result |
| **`PlayerSettingsPlaybackActivity`** | `autoRewind` (`"Medium"` / `"Small"` / `"Off"`), `headsetConnectPlay` (`false`), `pauseOnMessage` (`true`), `stopWhenOthersPlaying` (`true`), `resumePlaybackAtEndOfCall` (`true`), `forceStop` (`"2"` hours; `1,2,3,4,0`), `forceExit` (`"0"` min; `15,30,45,60,120,180,240,0`) | Playback automation, audio focus, watchdogs |
| **`PlayerSettingsSleepActivity`** | `sleepActivated2` (`false`), `sleepTime` (`"10"` min; `5,10,15,20,30,45,60,75,90`, `-1` End of file), `trackMotion` (`"0"`; `0,1,2`), `shakeForce_v2` (`"6"`), `fadeoutNotificationVolume` (`"0"`; `0,10,20,30,50`), `resetNotificationVolume` (`"50"`; `0,10,50,100`), `turnOffSleepTimerInAndroidAuto` (`true`) | Sleep timer, shake sensitivity, cue volumes |
| **`PlayerSettingsFullVersionSettingsActivity`** | `backButton_v2`, `defaultPlaybackSpeed`, `defaultShowId3Titles`, `defaultSkipSilence_v2`, `progressFormat`, `rotateActivated`, `showBookmarksButton`, `showBoostVolumeButton`, `showChapters`, `showCharacterListButton`, `showChromecastButton`, `showConvertMp3ToOpusButton_v2`, `showEqualizerButton`, `showId3TitlesButton`, `showPlaybackSpeedButton_v2`, `showRepeatButton`, `showRotateButton`, `showSkipStartAndEndButton`, `showSrts`, `convertMp3ToOpusActivated`, `convertMp3ToOpusCurrentFileIndex`, `convertMp3ToOpusCurrentFolderIndex`, `convertMp3ToOpusMinimumBatteryLevel`, `convertMp3ToOpusRootFolders`, `convertMp3ToOpusSavedSpace`, `convertMp3ToOpusStatus`, `convertMp3ToOpusWithEmbeddedCover` | Full-version defaults, toolbar icon toggles, MP3→Opus converter state |
| **`PlayerSettingsTroubleshootingActivity`** | `decoder_v12` (`"App 1"` / `"App 2"` / `"System"`), `defaultNotification_v2`, `fixHeadsetControl` (`false`), `fixWearOSControl` (`false`), `preventWordClippingLevel` (`"0"`; `0,7,14,28,56`) | Decoder selection & hardware compatibility toggles |
| **`PlayerSettingsAdvancedActivity`** | `theme_v3` (`light`, `dark`, `black`, `blackWithoutBlur`, `systemDefault`), `showCoverOnLockScreen`, `lockPortraitOrientation`, `keepScreenOnWhileCharging` | Theme & display behavior |

---

## 5. Folder Scanner (`g7.smali`) & Companion Parsers

### 5.1 Supported Extensions (`g7.smali`, 38 extensions + special files)

`g7.smali` (`2,084` lines) queries SAF `DocumentsContract` columns (`mime_type`, `_display_name`, `last_modified`, `_size`), filters directories (`vnd.android.document/directory`), sanitizes filenames against `? * < > : " / \ |`, and classifies files into 5 buckets:

| Bucket | Exact Extensions / Filenames Checked in `g7.smali` |
| --- | --- |
| **Audio (27)** | `.3gp`, `.3gpp`, `.aac`, `.aiff`, `.amr`, `.avi`, `.awb`, `.exo`, `.flac`, `.m4a`, `.m4b`, `.m4v`, `.mka`, `.mkv`, `.mp2`, `.mp3`, `.mp3package`, `.mp4`, `.mpga`, `.oga`, `.ogg`, `.opus`, `.wav`, `.weba`, `.webm`, `.wma`, `.wv` |
| **Chapters** | Embedded in `.m4a`, `.m4b`, `.mp4`, `.mp3`, `.ogg`, `.opus`; external `.cue`, `openbook.json`, `libby.txt` |
| **Cover Art (5)** | `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp` |
| **Subtitles (1)** | `.srt` |
| **Companion Docs (4)** | `.pdf`, `.epub`, `.fb2`, `.doc` |
| **Book Description** | `info.txt`, `Info.txt` |

### 5.2 Chapter, ID3 & Subtitle Parsers

1. **MP4 Atom Parser (`Mp4AtomIdentifier.smali`):** Enumerates **17 MP4 boxes** for M4A/M4B/MP4 chapter & metadata parsing: `free`, `hdlr`, `ilst`, `mdat`, `mdhd`, `mdia`, `meta`, `minf`, `moov`, `mvhd`, `smhd`, `stbl`, `stco`, `tags` (Nero Encoder Tags), `trak`, `udta`, `chpl` (Chapter list).
2. **BASS Tag & Duration Probe (`v3.smali`, `j8.smali`):** Opens file via `BASS_StreamCreateFile`, measures exact seconds via `BASS_ChannelGetLength` + `BASS_ChannelBytes2Seconds`, extracts tags via `TAGS_Read` (`%TITL`, `%ALBM`, `%AART`, `%ARTI`) and `BASS_ChannelGetTags` (`1` and `2` for `.opus`/`.ogg`/`.mp4`/`.mp3`/`.m4b`/`.m4a`).
3. **OverDrive MediaMarkers & ID3 (`w3.smali` + `com.mpatric.mp3agic`):** Scans ID3 `TXXX` frames for `"OverDrive MediaMarkers"`, parses `<Markers><Marker><Name>...</Name><Time>...</Time></Marker></Markers>` XML blocks, and converts `MM:SS.mmm` / `HH:MM:SS` timestamps into chapter offsets.
4. **Libby & CUE (`MetadataHolder.smali` & `g7.smali`):** Detects `openbook.json`, `libby.txt`, and `*.cue` inside book folders to synthesize chapter boundaries.
5. **SRT Subtitle Parser (`y7.smali`, 350 lines):** Strips UTF-8 BOM (`\ufeff`), splits cue intervals on `" --> "`, parses `HH:MM:SS,mmm` timestamps (`:` and `,`), and joins multi-line cue text with `\n`.

---

## 6. USB Drive Incremental Backup (`b.smali`, 1,014 lines)

`LibrarySettingsActivity` (`menu_backup_to_usb_drive`) launches `b.smali` (`AsyncTask`) to mirror audiobooks and sidecars to an external USB drive:
- **Wake Lock & Progress:** Acquires `PowerManager$WakeLock` and displays `ProgressDialog`.
- **Incremental Diffing:** Computes 5 diff lists (`j..n`) comparing source root folders vs target USB folder: folders to add/delete, and files to add/update/delete (`the_following_folders_will_be_added`, etc.).
- **Sidecar Awareness:** Explicitly handles `.nomedia`, `bookmarks.sabp.xml`, `characters.sabp.xml`, `EmbeddedCover.jpg`, and `!Smart AudioBook Player Statistics/`.
- **Data-Loss Safety Guards:**
  1. Rejects entire storage roots (`please_select_a_folder_not_entire_storage`).
  2. Rejects drives containing existing root folders (`select_a_drive_that_doesnt_contain_root_folders`).
  3. Forbids duplicate root folder names (`to_prevent_backing_up_to_the_wrong_folder_you_cant_have_root_folders_with_the_same_name`).
  4. Whitelists allowed target folder names (`to_prevent_backing_up_to_the_wrong_folder`) so users cannot accidentally overwrite unrelated USB directories.

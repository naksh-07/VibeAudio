# 03 — Audio Engine, Native Stack & DSP Pipeline

> Exhaustive technical specification of SABP's 12 `arm64-v8a` native libraries, 177 JNI signatures, `x7.smali` BASS/RNNoise/MediaPlayer audio engine, DSP rack, Bluetooth anti-clipping, runtime WMA probe, and built-in MP3 → Opus transcoder.

---

## 1. Native Library Inventory (`lib/arm64-v8a/`) & JNI Surface

SABP ships **12 ARM64 shared libraries** (`extractNativeLibs="false"`) and **6 Java JNI wrapper classes** exposing **177 native methods** total.

### 1.1 Bundled Shared Libraries

| Library | Size | Role in Pipeline |
| --- | --- | --- |
| `libbass.so` | 324 KB | Un4seen BASS core audio decoding, pull streaming, channel attributes, DSP/sync callbacks, and output |
| `libbass_aac.so` | 226 KB | AAC / M4A / M4B / MP4 container decoding plugin |
| `libbass_fx.so` | 104 KB | Time-stretching (`BASS_FX_TempoCreate`), pitch, 5-band `PEAKEQ`, `MIX`, and `VOLUME` FX |
| `libbassalac.so` | 22 KB | Apple Lossless (ALAC) decoding plugin |
| `libbassenc.so` | 64 KB | Encoding framework core |
| `libbassenc_opus.so` | 231 KB | On-device Opus encoder (`BASS_Encode_OPUS_StartFile`) for MP3 → Opus compression |
| `libbassflac.so` | 66 KB | FLAC decoding plugin |
| `libbassopus.so` | 118 KB | Opus decoding plugin |
| `libbasswebm.so` | 45 KB | WebM / WebA decoding plugin |
| `libbasswv.so` | 66 KB | WavPack (`.wv`) decoding plugin |
| `librnnoise.so` | 130 KB | Xiph **RNNoise** recurrent neural network speech denoiser |
| `libtags.so` | 230 KB | Fast audio tag reading (`TAGS_Read`) |

### 1.2 JNI Wrapper Classes & Native Method Counts

| Java Class | Native Methods | Key Native Calls Used by SABP |
| --- | --- | --- |
| `com.un4seen.bass.BASS` | 123 | `BASS_SetConfig`, `BASS_Init`, `BASS_PluginLoad`, `BASS_StreamCreateFile`, `BASS_StreamCreate`, `BASS_ChannelGetData`, `BASS_ChannelSetAttribute`, `BASS_ChannelSetAttributeEx`, `BASS_ChannelGetAttributeEx`, `BASS_ChannelSetFX`, `BASS_ChannelRemoveFX`, `BASS_FXSetParameters`, `BASS_FXGetParameters`, `BASS_ChannelSetDSP`, `BASS_ChannelSetSync`, `BASS_ChannelGetLength`, `BASS_ChannelBytes2Seconds`, `BASS_ChannelGetTags`, `BASS_StreamFree` |
| `com.un4seen.bass.BASSenc` | 26 | `BASS_Encode_Stop` |
| `com.un4seen.bass.BASS_FX` | 17 | `BASS_FX_GetVersion`, `BASS_FX_TempoCreate` |
| `com.un4seen.bass.TAGS` | 5 | `TAGS_Read` (`%TITL`, `%ALBM`, `%AART`, `%ARTI`) |
| `com.un4seen.bass.BASSenc_OPUS` | 4 | `BASS_Encode_OPUS_StartFile` |
| `org.xiph.rnnoise.Rnnoise` | 2 | `init()` (private), `process([BZI)V` (public) |

---

## 2. Master Audio Engine (`x7.smali`, 2,228 lines)

### 2.1 Signal Flow Architecture

```mermaid
flowchart LR
    Src["Local Audio File\n(ParcelFileDescriptor)"] --> Dec["BASS_StreamCreateFile\n(+ 6 loaded format plugins)"]
    Dec -->|"BASS_ChannelGetData"| Pull["BASS_StreamCreate Pull Stream\n(x7 ByteBuffer e)"]
    Pull -->|"If denoise enabled"| RNN["org.xiph.rnnoise.Rnnoise.process\n([BZI)"]
    RNN --> Tempo["BASS_FX_TempoCreate\n(0x10013=42f, 0x10014=14f, 0x10015=12f)"]
    Tempo --> Speed["Tempo & Pitch Attributes\n(0x10000 speed, 0x10001 pitch)"]
    Speed --> EQ["5-Band BASS_BFX_PEAKEQ\n(0x10004: 60/230/910/4k/14k Hz)"]
    EQ --> Mix["Mono Mix BASS_BFX_MIX\n(0x10007: lChannel=[3,3])"]
    Mix --> Bal["Balance & Volume\n(Attr 3 Pan, Attr 2 Vol, Boost FX)"]
    Bal --> DSP["BASS_ChannelSetDSP\n(v7.smali Tap)"]
    Bal --> Out["Speaker / BT / Wired Output"]
    DSP -->|"PCM frames + freq/chans"| Cast["z0.smali NanoHTTPD\n(audio/wav -> Chromecast)"]
    RawNoise["res/raw/background_noise.wav\n(SoundPool in j5.smali)"] -.->|"Prevent Word Clipping"| Out
```

### 2.2 Decoder Modes (`decoder_v12` & `SmartMediaPlayer$PlaybackMode`)

`PlayerSettingsTroubleshootingActivity` exposes 3 selectable decoders (`decoder_v12`), mapped internally in `x7.smali` onto `SmartMediaPlayer$PlaybackMode` (`Bass` = `c`, `Normal` = `e`):

| UI Option (`decoder_v12`) | `PlaybackMode` | Initialization & Behavior in `x7.smali` |
| --- | --- | --- |
| **`App 1`** *(default)* | `Bass` | `BASS_SetConfig(0x1b, 0x5a)` (config `27` = `90`), `BASS_Init(-1, 44100, 0x20000)` (`0xac44` = 44,100 Hz), loads 6 `BASS_PluginLoad` plugins + `BASS_FX_GetVersion()`. |
| **`App 2`** | `Bass` | Alternate BASS device initialization branch: if primary `BASS_Init(-1, 0xac44, 0x20000)` succeeds, calls secondary `BASS_Init(v2, 0xac44, 0x20000)` to work around OEM/Bluetooth HAL routing quirks. |
| **`System`** | `Normal` | Uses Android `android.media.MediaPlayer` (`r`) + `android.media.audiofx.Equalizer` (`v`) + `android.media.audiofx.LoudnessEnhancer` (`u`). *(Note: `x7.o()` maps `"System"` to `"App 1"` during BASS plugin initialization checks.)* |

---

## 3. Real-Time DSP Rack & Fallbacks

### 3.1 Real-Time RNNoise Neural Denoising

Inside the `x7.smali` pull-stream callback (`c(...)` / `BASS_StreamCreate` streamproc):
1. Raw PCM bytes are pulled from the source decoding stream (`x7.a`) into `ByteBuffer e` via `BASS_ChannelGetData`.
2. Sample rate checks against `0x2b11` (11,025 Hz), `0x2ee0` (12,000 Hz), and `0x5622` (22,050 Hz) determine the frame parameter `v2` (falling back to `4`).
3. When denoising is active (`EqualizerLevels.f()` -> `x7.f`), `Rnnoise.process(byte[] buf, boolean flag, int mode)` denoises speech in-place before the tempo/FX chain.

### 3.2 `BASS_FX` Tempo, Pitch, 5-Band EQ, Mono, Balance & Boost (`x7.smali`)

When `PlaybackMode == Bass`:

| Effect / Parameter | Exact BASS / BASS_FX API & Constants Observed in `x7.smali` |
| --- | --- |
| **Tempo Engine** | `BASS_FX.BASS_FX_TempoCreate(handle, 0x10000)` |
| **Speech-Tuned Tempo Params** | `BASS_ChannelSetAttribute(b, 0x10013, 42.0f)` (`BASS_ATTRIB_TEMPO_OPTION_SEQUENCE_MS`), `0x10014` = `14.0f` (`SEEKWINDOW_MS`), `0x10015` = `12.0f` (`OVERLAP_MS`) |
| **Playback Speed** | `BASS_ChannelSetAttribute(b, 0x10000, (speed - 1.0f) * 100.0f)` (percentage delta) |
| **Pitch Shift** | `BASS_ChannelSetAttribute(b, 0x10001, EqualizerLevels.i())` |
| **5-Band Equalizer** | `BASS_ChannelSetFX(b, 0x10004, 1)` (`BASS_FX$BASS_BFX_PEAKEQ`): `lChannel = -1` (all channels), `fBandwidth = 2.0f`, centers from `EqualizerLevels.c` (`[60, 230, 910, 4000, 14000]` Hz), per-band `fGain = (float) EqualizerLevels.g(i)` (`±15 dB`) |
| **L/R Balance** | `BASS_ChannelSetAttribute(b, 3, EqualizerLevels.e())` (`BASS_ATTRIB_PAN`) |
| **Mono Downmix** | `BASS_ChannelSetFX(b, 0x10007, 1)` (`BASS_FX$BASS_BFX_MIX`): `lChannel = [3, 3]` |
| **Volume & Boost** | Base volume via `BASS_ChannelSetAttribute(b, 2, vol)`; boost via `BASS_ChannelSetFX` (`0x10003` / `0x10008` in `x7.smali`) + `BASS_FX$BASS_BFX_VOLUME.fVolume` via `BASS_FXSetParameters` |
| **End-of-Stream Sync** | `BASS_ChannelSetSync(handle, 2, 0L, syncProc, null)` (`BASS_SYNC_END`) |
| **Cast Audio Tap** | `BASS_ChannelSetDSP(b, v7, null, priority)` |

> **System Mode Fallback (`PlaybackMode == Normal`):** `x7.z()` creates `android.media.audiofx.Equalizer` (`v`) and `android.media.audiofx.LoudnessEnhancer` (`u`, calling `setTargetGain` and `setEnabled`) attached to the `MediaPlayer` audio session. Mono downmix, L/R balance, and RNNoise are only available in the native `Bass` engine.

### 3.3 Skip Silence & Prevent Word Clipping

- **Skip Silence:** Configured per-book (`mSkipSilence` in `BookData`) and defaulted via `defaultSkipSilence_v2`. *(Note: The exact RMS/amplitude silence threshold inside `x7.smali` is not exposed in the extracted static dump.)*
- **Prevent Word Clipping (`preventWordClippingLevel`):**
  - Preference values in `PlayerSettingsTroubleshootingActivity.smali`: `"0"` (default), `"7"`, `"14"`, `"28"`, `"56"`.
  - `j5.smali` loads `res/raw/background_noise.wav` (88 KB) into `PlayerService`'s `SoundPool` and plays it at a subtle gain level to keep Bluetooth speakers/earbuds from entering power-saving sleep during short pauses and clipping the first syllable of resumed speech.

### 3.4 Runtime WMA Probe (`test_wma.wma`) & `silence.ogg`

- **`test_wma.wma` (3.7 KB):** Referenced in `BookData.smali` to probe device WMA codec support at runtime (`wmaFilesSupport` preference in `PlayerSettingsActivity`).
- **`silence.ogg`:** Referenced in `i6.smali` and `k1.smali` as a silent audio utility clip.

---

## 4. Built-In MP3 → Opus Converter (`e1.smali` & `a6.smali`)

SABP includes an on-device, resumable audiobook transcoder (`ConvertMp3ToOpusActivity`) designed to shrink large MP3 libraries without breaking compatibility.

### 4.1 Encoding Pipeline & Parameters (`e1.smali`, 720 lines)

1. **Bitrate Gate:** Inspects source MP3 bitrate; converts **only** files above **`50.0f` kbps** (`0x42480000`, `convert_mp3_to_opus_warning_1`).
2. **Decode & Encode Loop:**
   - Opens source via `BASS.BASS_StreamCreateFile(pfd, 0, 0, 0x200000)` (`BASS_STREAM_DECODE`).
   - Starts Opus encoder via `BASSenc_OPUS.BASS_Encode_OPUS_StartFile(stream, cmdLine, 0x40000, tempOutputPath)` writing to `/output.opus` (`a6.smali`).
   - Pumps decoded PCM chunks through a `0x100000` (1 MiB) `ByteBuffer` using `BASS.BASS_ChannelGetData`, then stops via `BASSenc.BASS_Encode_Stop` and `BASS.BASS_StreamFree`.
3. **Opus Encoder Flags:** Hardcoded CLI string **`"--bitrate 32, --complexity 10"`** alongside metadata tags extracted via `android.media.MediaMetadataRetriever`:
   `--artist`, `--title`, `--album`, `--tracknumber`, `--date`, `--genre`.
4. **Optional Embedded Cover Preservation (`convertMp3ToOpusWithEmbeddedCover`):** Extracts embedded picture via `MediaMetadataRetriever.getEmbeddedPicture()`, decodes & scales via `Bitmap.createScaledBitmap`, compresses to JPEG (`/cover.jpg` in `a6.smali`), and passes **`--picture`** to `libbassenc_opus.so`.
5. **Compatibility Trick (`convert_mp3_to_opus_warning_3`):** After encoding completes, the Opus file **keeps the original `.mp3` file extension** so existing folder layouts, playlists, and third-party players continue opening the files seamlessly (though extended metadata such as MP3 chapters is lost).

### 4.2 Resumability, Battery Guard & Space Tracking (`a6.smali`, 514 lines)

- **Battery Guard (`convertMp3ToOpusMinimumBatteryLevel`):** Menu options `20%`, `30%`, `40%`, `50%`, `60%`, `70%`, `80%`. If unplugged below threshold, conversion pauses automatically and resumes when connected to a charger or battery exceeds 80%.
- **Resumable Progress State (`SharedPreferences`):**
  - `convertMp3ToOpusActivated`
  - `convertMp3ToOpusRootFolders`
  - `convertMp3ToOpusCurrentFolderIndex`
  - `convertMp3ToOpusCurrentFileIndex`
  - `convertMp3ToOpusStatus`
  - `convertMp3ToOpusSavedSpace` (cumulative bytes saved, resettable via `menu_reset_saved_space`)
- **UI Synchronization:** `a6.smali` broadcasts `ak.alizandro.smartaudiobookplayer.ConvertMp3ToOpusStatusUpdatedIntent` to update `ConvertMp3ToOpusActivity` and `ConvertMp3ToOpusView` in `PlayerActivity`.

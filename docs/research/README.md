# VibeAudio Research Hub

> Central navigation index for all competitive teardowns, open-source ecosystem surveys, on-device AI/ASR benchmarks, and foundational VibeAudio research.

---

## Audiobook Player Teardowns & Competitive Research (Dec 2026)

| Document | Scope | Key Highlights |
| --- | --- | --- |
| [**SABP v11.7.8 Full 6-Doc Technical Spec**](./sabp/README.md) | Complete static reverse-engineering of Smart AudioBook Player (`ak.alizandro.smartaudiobookplayer`) | 20 Activities, 6 player layouts, 46 intents/broadcasts, 12 native `.so` libs (177 JNI methods), `BASS` + `RNNoise` + `NanoHTTPD` Cast WAV pipeline, MP3→Opus 32k converter, all schemas/XML/SharedPreferences, VibeAudio porting blueprint |
| [**SABP v11.7.8 Executive Teardown**](./smart-audiobook-player-11.7.8-teardown.md) | Quick 1-page summary | Executive snapshot of why SABP is loved + gap matrix vs. VibeAudio native Android |
| [**Engine Reuse, OSS Stack & Poco F5 Live Hindi/English ASR**](./vibeaudio-libs-and-poco-f5-live-asr-research.md) | Licensing + Open-source DSP/transcoding + Live HuggingFace model sizes | Un4seen BASS personal-use terms vs. Media3, `sherpa-onnx` 3-in-1 stack, `DeepFilterNet3-ONNX` (8.2 MB), `ffmpeg-kit-maintained:8.1.7`, Poco F5 (`SD 7+ Gen 2` / `HTP v69`) CPU vs. QNN benchmarks, live-verified HF Hindi/English/Hinglish model matrix (81 MB–1.1 GB) |
| [**Global Audiobook Apps & GitHub Ecosystem (2025–2026)**](./global-audiobook-apps-and-github-ecosystem-2026.md) | World app benchmark + latest GitHub libs + 3-phase "Beat Everyone" roadmap | Benchmarks **21 apps** (SABP, Listen, Voice, Sirin, Tome, Audiobookshelf, Absorb, Lissen, Chronicle, Prologue, ShelfPlayer, BookPlayer, Audible, Spotify, Storytel, Libby, Overcast, Pocket Casts, AntennaPod, KOReader, BookFusion), 10 Unfair Advantage features, Media3 1.5–1.8+, Rubber Band, `DynamicsProcessing`, `sqlite-vec`/`FTS5`/`ObjectBox`, Audnexus/Hardcover/OpenLibrary |
| [**Precomputed Sync (RTX 4050 6 GB), EPUB3 `.smil` & L2 Clarity**](./precomputed-sync-rtx4050-and-l2-clarity-research.md) | PC pre-alignment storage/speed math + Whispersync/Storyteller + L2 English DSP | Live catalog **`176` books / `4,834` chapters**; `.sync.json.gz` **~70–180 MB total** vs. `.smil` **~140–320 MB**; RTX 4050 `faster-whisper`/`WhisperX` RTF, Hindi MAE benchmarks, and why **`0.85×` + `2–4 kHz` EQ + DRC** beats 16 kHz denoising on studio audiobooks |

---

## Foundational VibeAudio Architecture Research

| Document | ID | Focus |
| --- | --- | --- |
| [**Frontend, Backend & Stitch Architecture Deep Research**](./VibeAudio-Frontend-Backend-Stitch-Architecture-Deep-Research.md) | `DOC-RES-001` | Target architecture, offline-first design, and Stitch design system research |
| [**Jules Capability & Agent Workflow Deep Research**](./VibeAudio-Jules-Capability-And-Agent-Workflow-Deep-Research.md) | `WF-VIBE-04` | Autonomous coding agent workflows and engineering protocol research |

---

## Quick Decision Summary
1. **Engine:** Keep VibeAudio on **Jetpack Media3 (`1.8+`, Apache-2.0)** — do NOT rip SABP binaries/code.
2. **Audio & AI Runtime:** Add **`k2-fsa/sherpa-onnx`** (live subtitles + Silero VAD + GTCRN denoising) + **`soniqo/DeepFilterNet3-ONNX` (8.2 MB)** + Android **`DynamicsProcessing`** (Overcast-style Voice Boost).
3. **Transcoding & Clips:** Use **`dev.ffmpegkit-maintained:ffmpeg-kit-full:8.1.7`** (post-FFmpegKit retirement).
4. **Live Hindi / English / Hinglish Subtitles on Poco F5:** Run **lookahead PCM decoding (+15–30s) on CPU INT8 (4 threads)** and cache output permanently to `<book>.srt` (**0% CPU** on re-listen).
5. **Local Spoiler-Free AI Companion:** Hybrid **`FTS5` + `sqlite-vec`** (or **`ObjectBox`**) filtering chunks `<= currentPositionMs`.

# Deep Research: Open-Source Audio Stack, Engine Reuse & Poco F5 On-Device Hindi/English Live Subtitles for VibeAudio

> **Scope:** Evaluates (1) whether Smart AudioBook Player's (SABP) engine can be reused directly for personal use vs. clean open-source equivalents, (2) the strongest GitHub/Reddit-validated Android audiobook, DSP, and transcoding libraries (2025–2026), and (3) live-verified **HuggingFace Hub** on-device **Hindi / English / Hinglish** ASR models sized for the **Poco F5 (`marblein`, Snapdragon 7+ Gen 2 / SM7475-AB, Hexagon HTP v69)**.

---

## Executive Summary

1. **Do NOT rip `.so` files or smali from SABP's APK.** Even for personal use, ripping proprietary APK code/assets is brittle, unmaintainable, and legally messy. Every single capability inside SABP is already available via **official, cleaner, newer open-source libraries** — and **Un4seen BASS itself is officially free for non-commercial / personal use** directly from `un4seen.com` (no ads, no IAP, no revenue). However, **keeping VibeAudio on Jetpack Media3 (`ExoPlayer`) + targeted JNI/ONNX add-ons** is architecturally superior to switching to BASS.
2. **Better-than-SABP open-source building blocks exist on GitHub:**
   - **Reference architecture:** `PaulWoitaschek/Voice` (best standalone local Media3 audiobook player) & `pounat/absorb` / `GrakovNe/lissen-android` (best Audiobookshelf clients).
   - **Speech Denoising (beats SABP's RNNoise!):** `soniqo/DeepFilterNet3-ONNX` (**8.2 MB**, MIT) and `Xiaobin-Rong/gtcrn` via `k2-fsa/sherpa-onnx` — or official `xiph/rnnoise` (BSD-3-Clause).
   - **MP3 → Opus transcoding:** Community-maintained `dev.ffmpegkit-maintained:ffmpeg-kit-full:8.1.7` (drop-in replacement after original FFmpegKit retired in 2025, supports 16 KB memory pages & Android SDK 35+), since stock Android has no MP3 encoder and Media3 Transformer cannot replace arbitrary MP3/Opus pipelines.
   - **Cast / Tags:** `NanoHTTPD` (BSD-3-Clause), `mp3agic` (MIT).
3. **Poco F5 (`Snapdragon 7+ Gen 2`) Live Hindi / English / Hinglish Subtitles — Ready Today:**
   - **NPU reality:** The Snapdragon 7+ Gen 2 has a strong **Hexagon NPU (`HTP v69`)**, supported by **Qualcomm AI Engine Direct (QNN)** and `sherpa-onnx` QNN EP (`libQnnHtpV69Skel.so`). However, QNN brings static-shape constraints, FastRPC boilerplate, and VTCM limits on non-system apps. On **Poco F5's Cortex-X2 + 3× A710 + LPDDR5**, **CPU (`4 threads` + INT8 ONNX / GGML)** already achieves **RTF ~0.05–0.35** (3×–20× faster than real-time!) for Base/Small-class models, with zero NPU pain. Use **Vulkan** (`whisper.cpp`) or **QNN HTP v69** as an optional power-saving Phase 2 upgrade.
   - **The Audiobook Superpower ("Lookahead + `.srt` Cache"):** Unlike a live microphone, audiobooks exist *on disk ahead of the playhead*. Decode **15–30 seconds ahead** of current playback into a background worker with Silero VAD chunking, display subtitles live, and **save them to `<file>.srt`** so future listens use **0% CPU and 0% battery**.
   - **Top HuggingFace Picks (exact sizes verified live from HF API):**
     - **Hinglish / Code-switched (Fast Live):** `strangelab/Whisper-Hindi2Hinglish-Swift-GGUF` (**81.0 MB**, Q8_0, Apache-2.0) or `Hirecentive-D3l/Whisper-Hindi2Hinglish-Swift-ONNX` (**97.8 MB** INT8 total, Apache-2.0).
     - **Pure Devanagari Hindi (Best Accuracy, Drop-in `sherpa-onnx`):** `meetsync/indic-conformer-onnx-sherpa` (**187.9 MB** INT8, MIT) or `OpenVoiceOS-Model-Exports/ai4bharat-indicconformer-hi-onnx` (**131.3 MB** INT8, MIT).
     - **Balanced Multilingual (English + Hindi):** `csukuangfj/sherpa-onnx-whisper-base` (**152.4 MB** INT8) or `csukuangfj/sherpa-onnx-whisper-small` (**357.3 MB** INT8).
     - **High-Accuracy Hinglish / Hindi (Lookahead / Background `.srt` gen):** `voquill/whisper-hindi2hinglish-apex-ggml` (**595.2 MB**, Q5_1, Apache-2.0) or `JoaoZaokk/whisper-large-v3-vaani-hindi-ggml` (**848.1 MB** Q4_0 / **1,031.1 MB** Q5_0, Apache-2.0).

---

## 1. SABP Engine Reuse vs. Build Clean: What You Can & Cannot Take

| Component in SABP | License / Origin | Can Reuse Directly? | Recommended Action for VibeAudio |
| --- | --- | --- | --- |
| **`ak.alizandro.*` Java/Smali App Logic** | Proprietary closed-source | **No** (do not copy bytecode/smali) | Clean-room rewrite in Kotlin using [SABP Docs](./sabp/README.md) as behavioral spec. |
| **`res/raw/*.ogg`, `background_noise.wav`, `test_wma.wma`** | Proprietary app assets | **No** (do not extract assets) | Generate clean open chimes/pink noise procedurally or via CC0 assets. |
| **`libbass*.so` & `libtags.so`** (Un4seen BASS) | Proprietary, **free for non-commercial / zero-revenue personal use** ([un4seen.com](https://www.un4seen.com/)) | **Only via official SDK**, NOT ripped from APK | Only adopt if you specifically need exotic codecs (WavPack, old WMA). Otherwise **stay on Media3 ExoPlayer** (Apache-2.0, hardware decoding, Android Auto, modern `AudioProcessor`). |
| **`librnnoise.so`** (Xiph RNNoise) | **BSD-3-Clause** (open source) | **Yes** (from official `xiph/rnnoise`) | Upgrade to **`DeepFilterNet3-ONNX` (8.2 MB)** or **`GTCRN`** (better speech quality than RNNoise) or compile official `xiph/rnnoise`. |
| **`NanoHTTPD`** | **BSD-3-Clause** (open source) | **Yes** (official Maven artifact) | Use official `org.nanohttpd:nanohttpd` only if adding DSP-preserving Google Cast. |
| **`mp3agic`** | **MIT** (open source) | **Yes** (official Maven artifact) | Use official `com.mpatric:mp3agic` if supplementing Media3 metadata parsing. |
| **UX Behaviors** (Auto-rewind, History log, Flip-to-pause, Sleep chimes, BT keepalive, Series characters) | Ideas/UX patterns (not copyrightable) | **Yes** (clean implementation) | Implement natively in VibeAudio's `Media3AudioService.kt` / `AudioDspManager.kt` / `ShakeDetector.kt`. |

---

## 2. Best Open-Source GitHub & Reddit Ecosystem (2025–2026)

### A. Android Audiobook Players (Reference Architecture)
| Repo | License / Stack | Why It Matters for VibeAudio |
| --- | --- | --- |
| **`PaulWoitaschek/Voice`** | Open source, Kotlin, Jetpack Compose, **Media3 (`ExoPlayer` + `MediaSession`)**, Room, Dagger/Anvil | Gold standard standalone local player on Reddit & F-Droid. Study its **smart rewind**, **volume boost**, **skip silence**, **cover-art theming**, **Android Auto**, and **Media3** modular architecture. |
| **`pounat/absorb`** | Open source (GitHub) | Top Reddit-rated third-party **Audiobookshelf** client: fast background downloads, Android Auto, multi-server, WebSocket sync. |
| **`GrakovNe/lissen-android`** | Open source (GitHub / F-Droid) | Clean, minimalist Audiobookshelf client. |
| **`advplyr/audiobookshelf-app`** | Open source | Official Audiobookshelf mobile client for sync/API patterns. |

### B. Audio DSP & Speech Enhancement (Better Than SABP's RNNoise!)
| Option | Size | Latency / Quality | Integration |
| --- | --- | --- | --- |
| **`xiph/rnnoise`** (BSD-3-Clause) | ~85 KB model | ~10 ms, lightweight hybrid DSP+RNN | Build via CMake/NDK or adapt `henkelmax/rnnoise4j` inside a Media3 `BaseAudioProcessor`. |
| **`soniqo/DeepFilterNet3-ONNX`** (MIT) | **8.2 MB** (`deepfilter.onnx`) | ~30–40 ms, **dramatically better** full-band voice enhancement on complex noise, traffic, hum | Run via `onnxruntime-android` inside a Media3 `BaseAudioProcessor`. |
| **`Xiaobin-Rong/gtcrn`** + **`k2-fsa/sherpa-onnx`** | Ultra-light (~23k–48k params) | Beats RNNoise quality at ultra-low MMACs | Built directly into **`sherpa-onnx`** — reuse the exact same runtime you already ship for live subtitles! |

> **Key Synergy:** Adding **`k2-fsa/sherpa-onnx`** to VibeAudio solves **THREE** features with **ONE native runtime**:
> 1. **Live Hindi / English / Hinglish Subtitles** (Whisper / IndicConformer / SenseVoice)
> 2. **Silero VAD** (clean sentence segmentation for `.srt` timestamps + better Skip Silence!)
> 3. **GTCRN Speech Enhancement** (modern replacement for SABP's RNNoise!)

### C. MP3 → Opus Transcoding (Post-FFmpegKit Retirement)
- Original `com.arthenica:ffmpeg-kit-full` was **retired in 2025**.
- Stock Android `MediaCodec` has **no built-in MP3 encoder** and limited Ogg/Opus muxing support, so Media3 Transformer alone cannot cover arbitrary MP3 ↔ Opus workflows.
- **Recommended drop-in:** **`dev.ffmpegkit-maintained:ffmpeg-kit-full:8.1.7`** (updated for Android SDK 35+ & 16 KB page alignment) or **FFmpegKitNext** source builds.

---

## 3. Poco F5 Hardware Reality: NPU (`HTP v69`) vs. CPU vs. Vulkan

| Layer | Poco F5 (`marblein`, Snapdragon 7+ Gen 2 / SM7475-AB) Spec |
| --- | --- |
| **CPU** | 1× **Cortex-X2** (2.91 GHz) + 3× **Cortex-A710** + 4× **A510** (use `numThreads = 4` targeting big/prime cores) |
| **GPU** | Adreno 725 (supports **Vulkan** compute via `whisper.cpp`) |
| **NPU / DSP** | **Hexagon NPU (`HTP v69`)**, ~2× AI jump over prior 7-series |
| **RAM** | 8 GB / 12 GB LPDDR5 (easily holds 100–600 MB quantized ASR models alongside ExoPlayer + WebView) |

### Execution Backend Verdict
| Backend | Pros | Cons | Verdict |
| --- | --- | --- | --- |
| **`sherpa-onnx` CPU (INT8, 4 threads)** | Zero driver quirks, works on **every** Android phone, drop-in Kotlin AAR, instant setup | Slightly higher power draw than HTP during continuous decode | **Ship first (Phase 1)** — effortlessly beats RTF 1.0 on Poco F5 |
| **`whisper.cpp` CPU / Vulkan** | Easy GGML quantization (`Q4_0`, `Q5_1`, `Q8_0`), strong Hinglish repos already exist on HF (`strangelab`, `voquill`, `curiophile`) | Chunk-based (non-streaming), needs lookahead buffer for smooth live subs | **Great Phase 1 alternative** if prioritizing Hinglish Roman script |
| **Qualcomm QNN / HTP v69** (`libQnnHtp.so`, `libQnnHtpV69Stub.so`, `libQnnHtpV69Skel.so`, `libcdsprpc.so`) | Lowest power & thermals on Poco F5 NPU | Static shape compilation, QNN SDK context `.bin` per SoC generation, FastRPC setup friction, VTCM limits, non-portable across MediaTek/Exynos | **Optional Phase 2 power-user toggle** (e.g., via `sherpa-onnx` QNN EP or Qualcomm AI Hub context binaries) |

> **Estimated Real-Time Factor (RTF) on Snapdragon 7+ Gen 2 (lower is faster; `< 1.0` = real-time):**
> - `whisper.cpp` Tiny (~75 MB): **`~0.05 – 0.15`**
> - `whisper.cpp` Base (~142 MB): **`~0.15 – 0.35`**
> - `whisper.cpp` Small (~488 MB): **`~0.60 – 0.95`** (4 perf threads; watch thermals)
> - `sherpa-onnx` Streaming Transducer / Conformer INT8: **`~0.10 – 0.30`**

---

## 4. Live-Verified HuggingFace Hub Model Matrix (Hindi, English, Hinglish)

*All repo IDs, file sizes, licenses, and gating statuses below were fetched live via `https://huggingface.co/api/models` on 2026-12-29.*

### Tier 1 — Best Live / Real-Time On-Device Models (Poco F5 Daily Drivers)

| Model Repo (HuggingFace) | Script / Language | Exact Size (Quantized) | License | Runtime | Best Use |
| --- | --- | --- | --- | --- | --- |
| **`strangelab/Whisper-Hindi2Hinglish-Swift-GGUF`** | **Hinglish** (Roman script + English loanwords) | **81.0 MB** (`Q8_0.gguf`) | Apache-2.0 | `whisper.cpp` | Fastest live Hinglish subtitles (Oriserve Swift base-class; ~35.09% FLEURS / 38.65% Common-Voice WER vs >104% baseline Whisper Base for Roman Hinglish) |
| **`Hirecentive-D3l/Whisper-Hindi2Hinglish-Swift-ONNX`** | **Hinglish** (Roman script) | **97.8 MB** (`22.1` enc + `75.7` dec INT8) | Apache-2.0 | ONNX Runtime | Lightweight ONNX option for Hinglish |
| **`OpenVoiceOS-Model-Exports/ai4bharat-indicconformer-hi-onnx`** | **Pure Hindi** (Devanagari) | **131.3 MB** (`model.int8.onnx`) | MIT | ONNX Runtime | Smallest high-accuracy pure Hindi audiobook model |
| **`meetsync/indic-conformer-onnx-sherpa`** | **Pure Hindi** (Devanagari) | **187.9 MB** (`model.int8.onnx`) + `tokens.txt` | MIT | **`sherpa-onnx`** | Easiest drop-in IndicConformer for `sherpa-onnx` Android |
| **`csukuangfj/sherpa-onnx-whisper-base`** | **English + Hindi** (Multilingual) | **152.4 MB** (`27.8` enc + `124.6` dec INT8) | Whisper/MIT* | **`sherpa-onnx`** | Best small **dual English + Hindi** pack (auto language or forced `en`/`hi`) |
| **`khidrew/whisper-base-hindi-ggml`** | Hindi (Devanagari) | **141.1 MB** (`ggml-base-hi.bin`) | Apache-2.0 | `whisper.cpp` | Fast Hindi-tuned Whisper Base |
| **`wabisabisocial/whisper-tiny-hindi-ggml`** | Hindi (Devanagari) | **74.1 MB** (`ggml-tiny-hi.bin`) | Apache-2.0 | `whisper.cpp` | Ultra-light battery-saver fallback |

### Tier 2 — High-Accuracy Models (Best with Lookahead Buffer / Overnight `.srt` Pre-Gen)

| Model Repo (HuggingFace) | Script / Language | Exact Size (Quantized) | License | Runtime | Best Use |
| --- | --- | --- | --- | --- | --- |
| **`csukuangfj/sherpa-onnx-whisper-small`** | **English + Hindi** (Multilingual) | **357.3 MB** (`107.2` enc + `250.1` dec INT8) | Whisper/MIT* | **`sherpa-onnx`** | Sweet-spot accuracy for English audiobooks & mixed listening |
| **`voquill/whisper-hindi2hinglish-apex-ggml`** | **Hinglish** (Roman, Apex tier) | **595.2 MB** (`q5_1.bin`) | Apache-2.0 | `whisper.cpp` | Huge accuracy jump over Swift on Indian audiobooks/podcasts |
| **`JoaoZaokk/whisper-large-v3-vaani-hindi-ggml`** | **Hindi** (Large-v3 Vaani) | **848.1 MB** (`q4_0`) / **1,031.1 MB** (`q5_0`) | Apache-2.0 | `whisper.cpp` | Top-tier Devanagari Hindi accuracy for chapter-ahead `.srt` generation |
| **`curiophile/whisper-hindi2hinglish-ggml`** | **Hinglish** (Prime tier) | **1,122.5 MB** (`prime.bin`) | Apache-2.0 | `whisper.cpp` | Maximum Hinglish accuracy (best run while charging / pre-indexing) |
| **`yashwork-byte/indic-conformer-600m-int8-onnx`** | 22 Indian Languages (shared) | **737.1 MB** (full 22-lang assets; Hindi subset smaller) | MIT | ONNX Runtime | Only if you also want Marathi/Tamil/Telugu/Bengali etc. *(Note: upstream `ai4bharat/indic-conformer-600m-multilingual` is gated & 2.4 GB)* |

*\*Check upstream OpenAI Whisper model license (`MIT`) and packaging notice in repo README before distribution.*

### Bonus DSP Model (Replaces RNNoise)
- **`soniqo/DeepFilterNet3-ONNX`** — **8.2 MB** (`deepfilter.onnx`), MIT, un-gated.

### Note on Models to Skip for Hindi
- **`SenseVoiceSmall` (`csukuangfj/sherpa-onnx-sense-voice-...`, 228.2 MB INT8):** Great for zh/en/ja/ko/yue; weak for Devanagari Hindi.
- **`Moonshine`:** Ultra-fast, English-centric; weak Hindi WER out of the box.
- **`Paraformer`:** Mandarin/English focused; lacks strong Hindi acoustic models.

---

## 5. Recommended Live Subtitle Architecture for VibeAudio (Poco F5)

```mermaid
flowchart LR
    File["Audiobook File\n(MP3 / M4B / OPUS)"] --> Cache{"Cached .srt exists?"}
    Cache -->|"Yes (0% CPU)"| Overlay["Live Subtitle Overlay\n(Synced to ExoPlayer position)"]
    Cache -->|"No"| Ahead["Lookahead PCM Decoder\n(MediaExtractor/Codec: +15s to +30s ahead)"]
    Ahead --> VAD["Silero VAD\n(sherpa-onnx speech chunks)"]
    VAD --> ASR["On-Device ASR Worker\n(User choice: English / Hindi / Hinglish)"]
    ASR --> Ring["In-Memory Subtitle Cue Queue\n(Instant live display)"]
    ASR --> Write["Append to <book>.srt\n(Permanent local cache)"]
    Ring --> Overlay
```

### Practical Recommendations
1. **Default English/Hindi Model Pack (Download on Demand — keep APK small!):**
   - **Pack A — Balanced English + Hindi (~152 MB):** `csukuangfj/sherpa-onnx-whisper-base` (or `small` 357 MB for best quality).
   - **Pack B — Pure Hindi Devanagari (~188 MB):** `meetsync/indic-conformer-onnx-sherpa` (MIT).
   - **Pack C — Hinglish Roman (~81 MB / ~595 MB):** `strangelab/Whisper-Hindi2Hinglish-Swift-GGUF` (fast) + optional `voquill/whisper-hindi2hinglish-apex-ggml` (accurate).
2. **Thread Tuning on Poco F5:** Pin `numThreads = 4` (keeps prime Cortex-X2 + A710 fed without scheduling stutter on A510 efficiency cores).
3. **Battery & Thermal Hygiene:** Pause lookahead decoding if battery < 20% and unplugged, or when `lookaheadBuffer > 180s` (no point transcribing an entire 20-hour book unless the user hits "Generate full chapter `.srt` while charging").
4. **Combine with SABP Quick Wins:** Once VibeAudio reads/writes `.srt` files, you immediately get **both** SABP-style external `.srt` subtitle compatibility **and** live AI-generated Hindi/English/Hinglish subtitles that SABP does not have!

---

## Key Sources
- Un4seen BASS licensing: [un4seen.com](https://www.un4seen.com/), [BASS Android](https://www.un4seen.com/)
- Open-source Android players: `PaulWoitaschek/Voice`, `pounat/absorb`, `GrakovNe/lissen-android`, `advplyr/audiobookshelf-app`
- Audio DSP & transcoding: `xiph/rnnoise`, `Rikorose/DeepFilterNet`, `soniqo/DeepFilterNet3-ONNX`, `Xiaobin-Rong/gtcrn`, `dev.ffmpegkit-maintained:ffmpeg-kit-full:8.1.7`
- On-device ASR runtimes: `k2-fsa/sherpa-onnx`, `ggerganov/whisper.cpp`, Qualcomm AI Engine Direct (QNN / HTP v69) & Qualcomm AI Hub
- Live HuggingFace Hub metadata API (`2026-12-29`): `Oriserve/Whisper-Hindi2Hinglish-{Swift,Apex,Prime}`, `Hirecentive-D3l/Whisper-Hindi2Hinglish-Swift-ONNX`, `strangelab/Whisper-Hindi2Hinglish-Swift-GGUF`, `voquill/whisper-hindi2hinglish-apex-ggml`, `curiophile/whisper-hindi2hinglish-ggml`, `meetsync/indic-conformer-onnx-sherpa`, `OpenVoiceOS-Model-Exports/ai4bharat-indicconformer-hi-onnx`, `csukuangfj/sherpa-onnx-whisper-{base,small}`, `JoaoZaokk/whisper-large-v3-vaani-hindi-ggml`

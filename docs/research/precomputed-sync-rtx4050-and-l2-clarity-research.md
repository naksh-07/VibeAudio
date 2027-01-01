# Precomputed Word/Pause Sync (RTX 4050 6 GB), EPUB3 Overlays & Non-Native English Clarity Research

> **Date:** 2027-01-01 · **Baseline:** VibeAudio `v4.2.15` (`versionCode 20017`, commit `3e494f4`)
>
> **Catalog Snapshot:** Live `https://vibeaudio-db.pages.dev/catalog.json` → **`176` audiobooks**, **`4,834` chapters** (`~27.5` chapters/book; no total duration field in index).
>
> **Goal:** Answer three engineering questions for PC workstation execution: (1) storage & build time for pre-building word-level + pause metadata for all catalog books on an **RTX 4050 Laptop GPU (6 GB VRAM)**, (2) industry best practices for **0 ms unified Play / Live CC / Read Ebook** sync, and (3) whether live neural denoising or DSP tuning delivers the best clarity for **non-native (L2) English listeners**.

---

## 1. Executive Summary (Bottom Line)

1. **Storage is tiny:** Pre-built **word-level + pause metadata** for **all 176 books (~4,834 chapters)** takes **~70–180 MB total** as compressed **`.sync.json.gz` sidecars** (~0.5–1.0 MB/book), or **~140–320 MB total overhead** if packed as **word-level EPUB3 `.smil` XML** inside EPUBs *(assuming an estimated ~8–10 hrs/book)*.
2. **Don't run live ASR for 0 ms sync:** Industry leaders (Audible Whispersync, Storyteller) pre-align once on PC/server and ship tiny sync payloads. VibeAudio **already implements** both `exact_smil` (`Exact SMIL`) and `exact_aligned` (`.sync.json` / `Exact Sync`) tiers in [`packages/core/src/ebook-sync.ts`](../../packages/core/src/ebook-sync.ts) and [`apps/web/src/features/ImmersionReaderView.tsx`](../../apps/web/src/features/ImmersionReaderView.tsx).
3. **Host `.sync.json.gz` sidecars alongside the catalog** (instead of bloating `.epub`s) as a single source of truth powering **Normal Play**, **0 ms Live CC**, and **0 ms Immersion Reader** — falling back to on-device `sherpa-onnx` auto-pilot CC only when a sidecar is missing.
4. **For L2 English clarity, DSP beats heavy denoising on studio books:** **`0.85×` pitch-preserved slowdown + `250–500 Hz` cut + `2–4 kHz` boost + moderate DRC (`Voice Boost`)** fixes fast connected speech and consonant masking far more than neural denoising. VibeAudio's current `GTCRN`/`DPDFNet` path outputs **16 kHz audio** ([`NeuralDenoiserProcessor.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/ai/NeuralDenoiserProcessor.kt)), which caps sibilants above 8 kHz — keep denoiser **Off** on clean studio recordings and reserve it for old/noisy audio.

---

## 2. Storage Math: Word-Level + Pauses Metadata

> **Estimate Disclaimer:** `catalog.json` does not expose total duration per book. Book and catalog totals below use a conservative estimate of **~8–10 hours/book** (**~1,400–1,800 total hours** across `176` books). Narration baseline: **~9,000–10,000 words/hour** (~45–54 KB raw text/hour).

| Format | Per Hour (Uncompressed) | Per Hour (Gzip / ZIP) | Avg Book (~8–10 hrs, Compressed) | All 176 Books (~1,400–1,800 hrs, Compressed) | Notes |
|---|---:|---:|---:|---:|---|
| **JSON word-level** (`{"word","start","end"}`) | 350–600 KB | ~50–100 KB *(80–90% shrink)* | **~0.5–1.0 MB** | **~70–180 MB** | Best runtime format; compact tuple arrays `[w, s, e]` + pause gaps shrink even further |
| **SRT word-by-word** | 250–450 KB | ~40–70 KB | ~0.35–0.7 MB | ~55–125 MB | Simple, but poor structure for pause metadata & sentence mapping |
| **EPUB3 `.smil` XML** (word-level) | 800 KB–1.5 MB | ~80–180 KB | **~0.8–1.8 MB** | **~140–320 MB** | Raw XML ~1.1–2.7 GB total; sentence-level `.smil` is ~5–10× smaller |

*(Actual `.epub` book text files add roughly ~0.3–1.0 MB/book ≈ ~60–180 MB across 176 books, separate from sync metadata.)*

---

## 3. RTX 4050 Laptop GPU (6 GB VRAM) Pipeline Speed

| Engine | VRAM Footprint (6 GB Limit) | Expected RTF | Speed vs. Real-Time | ~1,500 hrs Total *(Est.)* |
|---|---|---:|---:|---:|
| **`faster-whisper` (`large-v3` / `turbo`, `int8_float16`)** | **2.5–3.5 GB** (fits easily) | `0.03 – 0.08` | **~12–30× real-time** | **~50–125 hrs** *(~3 nights @ ~20×)* |
| **`WhisperX` (`large-v3` INT8 + `wav2vec2` align, `batch_size <= 8`)** | **4.2–5.2 GB** (skip `pyannote`) | `0.08 – 0.15` | **~7–12× real-time** | **~125–215 hrs** *(overnight batches)* |

- **Practical rollout:** Do not batch all 176 books at once. Process the active reading shelf first (e.g., *Sword of Destiny*, *The Last Wish*, *Harry Potter*, *Murakami*) — a 10-hour book finishes in roughly **~45–90 min** with word-level alignment.

---

## 4. Industry Comparison & Aligner Selection

### How Other Platforms Achieve 0 ms Sync
- **Amazon Audible Whispersync for Voice:** Server-side pre-aligned companion sync files; zero ASR on the mobile device.
- **Storyteller (`storyteller-platform.dev`):** Leading open-source self-hosted Whispersync alternative. Runs Whisper/`whisper.cpp` + forced alignment and injects sentence-level **EPUB3 Media Overlays (`.smil`)**.
- **`syncabook` + `afaligner`:** Older Python DTW alignment workflow.
- **VibeAudio existing support:** [`packages/core/src/ebook-sync.ts`](../../packages/core/src/ebook-sync.ts) defines 4 sync tiers: `exact_smil` (`Exact SMIL`), `exact_aligned` (`Exact Sync` via `.sync.json`), `live_fuzzy` (`Live Match`), and `estimated`.

### Aligner Trade-Offs (English & Hindi)
- **English (when EPUB text is available):** **`stable-ts` (alignment mode)** offers the best balance of drift resistance against narrator stumbles, dramatic pauses, and intros/credits. Use **`WhisperX`** when transcribing without authoritative text.
- **Meta `MMS-FA` (CTC):** Great acoustic edges on clean exact speech and 1,000+ languages, **but fails catastrophically** if the narrator skips or alters a sentence.
- **Hindi Word-Level Alignment Benchmarks** *(Agrawal & Chetupalli; VerbaAlign-Hindi)*:
  - Human inter-annotator baseline: **~27.0 ms**
  - `VerbaAlign-Hindi` (CTC): **~25.11 ms MAE**
  - `Whisper Large-v3` / Scicom: **~37.81 ms MAE**
  - `WhisperX` + Vakyansh / wav2vec2: **~44.56 ms MAE**
  - `IndicMFA` / Meta `MMS-FA`: **~53.14–56.22 ms MAE**
  - *Note:* AI4Bharat `IndicConformer` leads WER across 22 Indian languages, though WhisperX-style forced-alignment wrappers remain less mature.

### Recommended VibeAudio Sync Architecture
1. Generate **`<bookId>.<lang>.sync.json.gz`** sidecars containing chapter sentence/word timestamps + pause markers (`gap >= 300ms`).
2. Serve sidecars alongside `catalog.json` (Cloudflare Pages / R2 / GitHub Release asset).
3. Client checks for a matching `.sync.json.gz` **first** → instant **0 ms** CC + Reader word highlight + pause-aware playback; falls back seamlessly to on-device `sherpa-onnx` whole-chapter auto-pilot CC when absent.
4. Optionally export EPUB3 `.smil` for interoperability with third-party readers (Storyteller, KOReader).

---

## 5. Non-Native (L2) English Clarity: DSP vs. Neural Denoising

### Why Heavy Denoising Isn't the Primary Fix
For L2 listeners, the core comprehension bottleneck is **fast connected speech, elision (*"What do you want?" → "Whaddaya want?"*), and low-frequency masking** — not studio tape hiss. Most modern studio audiobooks already have clean SNR; aggressive neural denoising can soften crisp consonants (`/s/, /t/, /f/, /k/`).

### Impact-Ranked Clarity Stack
1. **`0.85×` pitch-preserved slowdown** *(sweet spot: `0.80–0.85×`)* — stretches inter-word gaps and consonant transitions without breaking prosody. Avoid `< 0.75×` (hurts working-memory chunking).
2. **Speech-Clarity EQ** — gentle **`250–500 Hz` cut** (reduces male-voice mud/boominess) + **`2–4 kHz` boost** (lifts consonant cues and grammatical endings).
3. **Moderate Dynamic Range Compression (DRC)** — raises quiet/whispered syllables above ambient noise floor (already built as `Voice Boost`).
4. **Targeted Neural Denoising (only for old/noisy/low-SNR recordings):**

| Model | Size / Rate | Reported Metrics | VibeAudio Status |
|---|---|---|---|
| **GTCRN** | ~0.5 MB (~48K params), **16 kHz** | STOI `~0.940`, PESQ `~2.87` | **Shipped** (`"light"` in [`NeuralDenoiserProcessor.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/ai/NeuralDenoiserProcessor.kt)) |
| **DPDFNet** | ~8.4 MB baseline, **16 kHz** *(configurable 8/16/48 kHz)* | DPRNN blocks + anti-over-attenuation loss | **Shipped** (`"studio"` in [`NeuralDenoiserProcessor.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/ai/NeuralDenoiserProcessor.kt)) |
| **DeepFilterNet3** | Full-band **48 kHz** | STOI `~0.944`, WB-PESQ `~3.17` | Not shipped *(best sibilant retention, higher Android CPU cost)* |

> **Important Codebase Caveat:** [`NeuralDenoiserProcessor.kt`](../../apps/android/app/src/main/java/com/vibeaudio/app/ai/NeuralDenoiserProcessor.kt) notes that `GTCRN` and `DPDFNet` currently return **16 kHz audio**, capping crisp high-frequency speech detail above 8 kHz. Keep denoiser **Off** on clean studio audiobooks.

---

## 6. PC Workstation Next Steps (Handoff Checklist)

1. **Install & smoke-verify `v4.2.15` (`20017`)** on Poco F5 (`/sdcard/Download/VibeAudio-v4.2.15-20017.apk`) and **re-import *Sword of Destiny* EPUB** once so the 48-section `toc.ncx` split activates.
2. **Build RTX 4050 Pilot Sync Script (`tools/pc-sync-builder/`):**
   - Use `stable-ts` (alignment mode) for EN books with EPUBs and `WhisperX` (or `VerbaAlign-Hindi` evaluation) for HI/no-EPUB books.
   - Output compact `.sync.json.gz` (matching `ebook-sync.ts` schema + word timings + pause gaps `>= 300ms`) and optional EPUB3 `.smil`.
   - Start with *Sword of Destiny* + *The Last Wish* as pilot verification books.
3. **Wire auto-loading of remote `.sync.json.gz` sidecars** in the web app (`catalog.json` optional `syncUrl` field or deterministic path lookup) ahead of on-device `sherpa-onnx` fallback.
4. **Add 1-tap `"Clear English (0.85×)"` preset** in Audio Studio (`0.85×` pitch-preserved speed + `250–500 Hz` cut + `2–4 kHz` boost + `Voice Boost` DRC, Neural Denoiser **Off**).

---

## 7. Reference Domains Consulted
- **Storyteller & EPUB3 Overlays:** `storyteller-platform.dev`, `github.com`
- **RTX 4050 / `faster-whisper` / `WhisperX`:** `aiposthub.com`, `whipscribe.com`, `spheron.network`
- **Aligners (`stable-ts`, `MMS-FA`, `WhisperX`):** `pypi.org`, `towardsai.com`, `forasoft.com`, `whipscribe.com`, `github.com`
- **Hindi Alignment MAE (Agrawal & Chetupalli, VerbaAlign-Hindi):** `huggingface.co`, `arxiv.org`
- **Speech Enhancement (`DeepFilterNet3`, `DPDFNet`, `GTCRN`):** `arxiv.org`, `github.com`
- **Word-Timestamp Format Sizes:** `valmera.io`, `scribestamp.com`, `whisperai.com`, `github.com`
- **L2 Comprehension (`0.85×`, EQ, DRC):** `nih.gov`, `researchgate.net`, `speaknow.co.in`

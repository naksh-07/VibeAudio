import type { ModelPackDescriptor } from '@vibeaudio/core';

/**
 * Live-verified HuggingFace Hub model packs sized for Poco F5 (Snapdragon 7+ Gen 2, CPU INT8 4 threads).
 * Kept strictly on-demand (never bundled inside base APK). Downloads wire natively in Phase 2 (`sherpa-onnx`).
 */
export const MODEL_PACK_CATALOG: ModelPackDescriptor[] = [
  {
    id: 'deepfilternet3',
    name: 'DeepFilterNet3 Denoiser',
    repoId: 'soniqo/DeepFilterNet3-ONNX',
    script: 'denoise',
    runtime: 'onnxruntime',
    sizeMb: 8.2,
    quant: 'ONNX',
    license: 'MIT',
    recommended: true,
    description: 'Full-band neural speech enhancement for noisy or vintage recordings (beats RNNoise).'
  },
  {
    id: 'hinglish-swift',
    name: 'Hinglish Swift (Roman)',
    repoId: 'strangelab/Whisper-Hindi2Hinglish-Swift-GGUF',
    script: 'hinglish',
    runtime: 'whisper.cpp',
    sizeMb: 81.0,
    quant: 'Q8_0',
    license: 'Apache-2.0',
    recommended: true,
    description: 'Fastest live Roman-script Hinglish subtitles for Indian audiobooks & podcasts.'
  },
  {
    id: 'whisper-base-en-hi',
    name: 'Whisper Base (EN + HI)',
    repoId: 'csukuangfj/sherpa-onnx-whisper-base',
    script: 'en-hi',
    runtime: 'sherpa-onnx',
    sizeMb: 152.4,
    quant: 'INT8',
    license: 'MIT*',
    recommended: true,
    description: 'Balanced dual English & Hindi model pack for everyday lookahead subtitles.'
  },
  {
    id: 'indic-conformer-hi',
    name: 'IndicConformer Hindi (Devanagari)',
    repoId: 'meetsync/indic-conformer-onnx-sherpa',
    script: 'hi',
    runtime: 'sherpa-onnx',
    sizeMb: 187.9,
    quant: 'INT8',
    license: 'MIT',
    recommended: true,
    description: 'Highest accuracy compact Devanagari Hindi model, drop-in for sherpa-onnx.'
  },
  {
    id: 'whisper-small-en-hi',
    name: 'Whisper Small (EN + HI)',
    repoId: 'csukuangfj/sherpa-onnx-whisper-small',
    script: 'en-hi',
    runtime: 'sherpa-onnx',
    sizeMb: 357.3,
    quant: 'INT8',
    license: 'MIT*',
    description: 'Sweet-spot accuracy for English audiobooks and mixed bilingual listening.'
  },
  {
    id: 'hinglish-apex',
    name: 'Hinglish Apex (High Accuracy)',
    repoId: 'voquill/whisper-hindi2hinglish-apex-ggml',
    script: 'hinglish',
    runtime: 'whisper.cpp',
    sizeMb: 595.2,
    quant: 'Q5_1',
    license: 'Apache-2.0',
    description: 'Major WER improvement over Swift for challenging Indian accents & code-switching.'
  },
  {
    id: 'vaani-large-v3-hi',
    name: 'Large-v3 Vaani Hindi',
    repoId: 'JoaoZaokk/whisper-large-v3-vaani-hindi-ggml',
    script: 'hi',
    runtime: 'whisper.cpp',
    sizeMb: 848.1,
    quant: 'Q4_0',
    license: 'Apache-2.0',
    chargingOnly: true,
    description: 'Overnight heavy Devanagari Hindi .srt pre-generator (run while charging).'
  }
];

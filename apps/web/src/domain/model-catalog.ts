import type { ModelPackDescriptor } from '@vibeaudio/core';

/**
 * Live-verified HuggingFace Hub & official k2-fsa sherpa-onnx release model packs sized for
 * Poco F5 (Snapdragon 7+ Gen 2, arm64-v8a CPU INT8, 4 threads).
 * Zero weights are bundled inside the base APK — all packs download strictly on-demand.
 */
export const MODEL_PACK_CATALOG: ModelPackDescriptor[] = [
  {
    id: 'gtcrn-denoise',
    name: 'GTCRN Speech Denoiser',
    repoId: 'k2-fsa/sherpa-onnx',
    script: 'denoise',
    runtime: 'sherpa-onnx',
    sizeMb: 0.5,
    quant: 'ONNX',
    license: 'Apache-2.0',
    recommended: true,
    description: 'Ultra-light neural voice denoiser built for sherpa-onnx. Cleans hum, traffic, and vintage recordings.'
  },
  {
    id: 'silero-vad',
    name: 'Silero VAD (Speech Segments)',
    repoId: 'k2-fsa/sherpa-onnx',
    script: 'denoise',
    runtime: 'sherpa-onnx',
    sizeMb: 0.6,
    quant: 'ONNX',
    license: 'MIT',
    recommended: true,
    description: 'Tiny voice activity detector for clean sentence-boundary .srt timestamps.'
  },
  {
    id: 'whisper-base-en-hi',
    name: 'Whisper Base (EN + HI)',
    repoId: 'csukuangfj/sherpa-onnx-whisper-base',
    script: 'en-hi',
    runtime: 'sherpa-onnx',
    sizeMb: 153.2,
    quant: 'INT8',
    license: 'MIT',
    recommended: true,
    description: 'Fast balanced dual English & Hindi model pack for everyday lookahead subtitles.'
  },
  {
    id: 'indic-conformer-hi',
    name: 'IndicConformer Hindi (Devanagari)',
    repoId: 'meetsync/indic-conformer-onnx-sherpa',
    script: 'hi',
    runtime: 'sherpa-onnx',
    sizeMb: 188.0,
    quant: 'INT8',
    license: 'MIT',
    recommended: true,
    description: 'High-accuracy compact Devanagari Hindi model, drop-in for sherpa-onnx.'
  },
  {
    id: 'whisper-small-en-hi',
    name: 'Whisper Small (EN + HI)',
    repoId: 'csukuangfj/sherpa-onnx-whisper-small',
    script: 'en-hi',
    runtime: 'sherpa-onnx',
    sizeMb: 358.1,
    quant: 'INT8',
    license: 'MIT',
    chargingOnly: true,
    description: 'Sweet-spot accuracy for English audiobooks and mixed bilingual listening.'
  }
];

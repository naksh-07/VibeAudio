package com.vibeaudio.app.ai

/**
 * Live-verified on-demand HuggingFace Hub / official k2-fsa sherpa-onnx release manifests.
 * Zero weights are bundled inside the APK — every pack downloads into app-private `filesDir/models/<id>/`.
 */
data class PackFileSpec(
    val fileName: String,
    val url: String
)

data class NativeModelPackSpec(
    val id: String,
    val name: String,
    val script: String, // "en-hi" | "hi" | "denoise" | "vad"
    val runtime: String, // "sherpa-onnx"
    val sizeMb: Double,
    val chargingOnly: Boolean = false,
    val files: List<PackFileSpec>
)

object ModelPackCatalog {
    val ALL: List<NativeModelPackSpec> = listOf(
        NativeModelPackSpec(
            id = "silero-vad",
            name = "Silero VAD (Speech Segments)",
            script = "vad",
            runtime = "sherpa-onnx",
            sizeMb = 0.6,
            files = listOf(
                PackFileSpec(
                    "silero_vad.onnx",
                    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx"
                )
            )
        ),
        NativeModelPackSpec(
            id = "gtcrn-denoise",
            name = "GTCRN Speech Denoiser",
            script = "denoise",
            runtime = "sherpa-onnx",
            sizeMb = 0.5,
            files = listOf(
                PackFileSpec(
                    "gtcrn_simple.onnx",
                    "https://github.com/k2-fsa/sherpa-onnx/releases/download/speech-enhancement-models/gtcrn_simple.onnx"
                )
            )
        ),
        NativeModelPackSpec(
            id = "whisper-base-en-hi",
            name = "Whisper Base (EN + HI)",
            script = "en-hi",
            runtime = "sherpa-onnx",
            sizeMb = 153.2,
            files = listOf(
                PackFileSpec(
                    "base-encoder.int8.onnx",
                    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main/base-encoder.int8.onnx"
                ),
                PackFileSpec(
                    "base-decoder.int8.onnx",
                    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main/base-decoder.int8.onnx"
                ),
                PackFileSpec(
                    "base-tokens.txt",
                    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main/base-tokens.txt"
                )
            )
        ),
        NativeModelPackSpec(
            id = "indic-conformer-hi",
            name = "IndicConformer Hindi (Devanagari)",
            script = "hi",
            runtime = "sherpa-onnx",
            sizeMb = 188.0,
            files = listOf(
                PackFileSpec(
                    "model.int8.onnx",
                    "https://huggingface.co/meetsync/indic-conformer-onnx-sherpa/resolve/main/model.int8.onnx"
                ),
                PackFileSpec(
                    "tokens.txt",
                    "https://huggingface.co/meetsync/indic-conformer-onnx-sherpa/resolve/main/tokens.txt"
                )
            )
        ),
        NativeModelPackSpec(
            id = "whisper-small-en-hi",
            name = "Whisper Small (EN + HI)",
            script = "en-hi",
            runtime = "sherpa-onnx",
            sizeMb = 358.1,
            chargingOnly = true,
            files = listOf(
                PackFileSpec(
                    "small-encoder.int8.onnx",
                    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/main/small-encoder.int8.onnx"
                ),
                PackFileSpec(
                    "small-decoder.int8.onnx",
                    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/main/small-decoder.int8.onnx"
                ),
                PackFileSpec(
                    "small-tokens.txt",
                    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/main/small-tokens.txt"
                )
            )
        )
    )

    fun find(id: String): NativeModelPackSpec? = ALL.firstOrNull { it.id == id }
}

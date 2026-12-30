package com.vibeaudio.app.ai

/**
 * Live-verified on-demand HuggingFace Hub / official k2-fsa sherpa-onnx release manifests.
 * Zero weights are bundled inside the APK — every pack downloads into app-private `filesDir/models/<id>/`.
 */
data class PackFileSpec(
    val fileName: String,
    val url: String,
    val sha256: String? = null
)

data class NativeModelPackSpec(
    val id: String,
    val name: String,
    val script: String, // "en-hi" | "hi" | "hinglish" | "denoise" | "vad"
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
                    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx",
                    sha256 = "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6"
                )
            )
        ),
        NativeModelPackSpec(
            id = "gtcrn-denoise",
            name = "GTCRN Speech Denoiser (Light)",
            script = "denoise",
            runtime = "sherpa-onnx",
            sizeMb = 0.5,
            files = listOf(
                PackFileSpec(
                    "gtcrn_simple.onnx",
                    "https://github.com/k2-fsa/sherpa-onnx/releases/download/speech-enhancement-models/gtcrn_simple.onnx",
                    sha256 = "e77603ac0c23dac3227dd2d7135b3a585cbee2679048aecfa886657d3ae1b534"
                )
            )
        ),
        NativeModelPackSpec(
            id = "dpdfnet-denoise",
            name = "DPDFNet Speech Enhancer (Studio)",
            script = "denoise",
            runtime = "sherpa-onnx",
            sizeMb = 8.4,
            files = listOf(
                PackFileSpec(
                    "dpdfnet_baseline.onnx",
                    "https://github.com/k2-fsa/sherpa-onnx/releases/download/speech-enhancement-models/dpdfnet_baseline.onnx",
                    sha256 = "debaf0e8893479fca91b8b4c1eae8db195aa8980ccc9012f5809fde2b738151a"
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
                    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main/base-encoder.int8.onnx",
                    sha256 = "0b8fb1304b6109976038efff5ace81720e00386f3ff6b54ee8c75291ca0a1e11"
                ),
                PackFileSpec(
                    "base-decoder.int8.onnx",
                    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main/base-decoder.int8.onnx",
                    sha256 = "9759d217388a01b3a4c7c15533201067b48ae819c4daafc8624e64b9409dc02d"
                ),
                PackFileSpec(
                    "base-tokens.txt",
                    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main/base-tokens.txt",
                    sha256 = "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126"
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
                    "https://huggingface.co/meetsync/indic-conformer-onnx-sherpa/resolve/main/model.int8.onnx",
                    sha256 = "b99a01834cd1a72cd9be682a0b9543df6b152ef7dfceba88d3dbf59fbb77075d"
                ),
                PackFileSpec(
                    "tokens.txt",
                    "https://huggingface.co/meetsync/indic-conformer-onnx-sherpa/resolve/main/tokens.txt",
                    sha256 = "743aeb755c4489bc734a6705578552b072ffb45055aeeb5db19ae7761a424882"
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
                    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/main/small-encoder.int8.onnx",
                    sha256 = "4cbe7b22fa9026b843b60a68640c747de05bafb1a11b57edc0e66c232d9f33a9"
                ),
                PackFileSpec(
                    "small-decoder.int8.onnx",
                    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/main/small-decoder.int8.onnx",
                    sha256 = "acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee"
                ),
                PackFileSpec(
                    "small-tokens.txt",
                    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/main/small-tokens.txt",
                    sha256 = "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126"
                )
            )
        ),
        NativeModelPackSpec(
            id = "whisper-hinglish-int8",
            name = "Whisper Hinglish (Roman HI+EN)",
            script = "hinglish",
            runtime = "sherpa-onnx",
            sizeMb = 1693.4,
            chargingOnly = true,
            files = listOf(
                PackFileSpec(
                    "encoder.int8.onnx",
                    "https://huggingface.co/deepankar17/whisper-hinglish-sherpa-onnx-int8/resolve/main/encoder.int8.onnx",
                    sha256 = "efe2b26b667cb62b165eac420f029fe2b0c63a4801f7ae548d9401755e307408"
                ),
                PackFileSpec(
                    "decoder.int8.onnx",
                    "https://huggingface.co/deepankar17/whisper-hinglish-sherpa-onnx-int8/resolve/main/decoder.int8.onnx",
                    sha256 = "b92bf6d132043d07ce147d44bebd75be0ec8f483eb665c2bfb0b52b58ef11a30"
                ),
                PackFileSpec(
                    "tokens.txt",
                    "https://huggingface.co/deepankar17/whisper-hinglish-sherpa-onnx-int8/resolve/main/tokens.txt",
                    sha256 = "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126"
                )
            )
        )
    )

    fun find(id: String): NativeModelPackSpec? = ALL.firstOrNull { it.id == id }
}

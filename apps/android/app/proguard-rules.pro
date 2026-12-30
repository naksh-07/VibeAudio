# Preserve line numbers & Kotlin metadata for readable crashes and R8 full-mode reflection
-keepattributes SourceFile,LineNumberTable,*Annotation*,Signature,InnerClasses,EnclosingMethod
-keep class kotlin.Metadata { *; }
-keepnames class kotlinx.coroutines.internal.MainDispatcherFactory
-keepnames class kotlinx.coroutines.CoroutineExceptionHandler
-keep class okhttp3.** { *; }
-dontwarn javax.annotation.**

# Capacitor core + VibeAudio native plugins
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod public *;
}
-keep class com.vibeaudio.app.** { *; }

# sherpa-onnx v2.0.4 JNI bindings & model config classes
-keep class com.k2fsa.sherpa.onnx.** { *; }
-keepclasseswithmembernames class * {
    native <methods>;
}

# FFmpegKit audio bridge
-keep class com.arthenica.** { *; }
-keep class com.antonkarpenko.** { *; }
-dontwarn com.arthenica.**
-dontwarn com.antonkarpenko.**

# Media3 / ExoPlayer reflection
-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**

# NanoHTTPD local Cast stream server
-keep class fi.iki.elonen.** { *; }
-dontwarn fi.iki.elonen.**

# jaudiotagger-android metadata parser
-keep class org.jaudiotagger.** { *; }
-dontwarn org.jaudiotagger.**
-dontwarn java.awt.**
-dontwarn javax.imageio.**
-dontwarn javax.xml.**

# OkHttp / WorkManager / Coroutines
-dontwarn okhttp3.**
-dontwarn okio.**
-keep class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

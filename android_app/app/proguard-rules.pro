# Keep Gson/JSON/Firebase/OkHttp/Compose models intact in minified release builds
-keep class in.govcareer.app.model.** { *; }
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-dontwarn okhttp3.**
-dontwarn okio.**

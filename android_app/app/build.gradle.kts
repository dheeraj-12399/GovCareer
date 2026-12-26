plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("com.google.gms.google-services")
}

android {
    namespace = "com.govcareer.app"
    compileSdk = 35

    defaultConfig {
        // Matches the existing installed base.apk package name (com.govcareer.app)!
        applicationId = "com.govcareer.app"
        minSdk = 24 // Android 7.0+ (matches base.apk)
        targetSdk = 35
        versionCode = 2
        versionName = "1.1.0"

        // Set your hosted HTTPS backend URL via -PGOVCAREER_API_BASE_URL=https://...
        val apiBaseUrl = (project.findProperty("GOVCAREER_API_BASE_URL") as String?)
            ?.trimEnd('/')
            ?.ifBlank { "https://govcareer.onrender.com" }
            ?: "https://govcareer.onrender.com"
        buildConfigField("String", "API_BASE_URL", "\"$apiBaseUrl\"")

        // Exact OAuth Web Client ID from Firebase project skillful-braid-cqvh5
        buildConfigField(
            "String",
            "GOOGLE_WEB_CLIENT_ID",
            "\"54457537717-knqtgbgqv4e14sc4tmrf9ummcq61hmp3.apps.googleusercontent.com\""
        )
    }

    signingConfigs {
        create("release") {
            val keystorePath = System.getenv("KEYSTORE_PATH")
            if (!keystorePath.isNullOrBlank() && file(keystorePath).exists()) {
                storeFile = file(keystorePath)
                storePassword = System.getenv("KEYSTORE_PASSWORD") ?: ""
                keyAlias = System.getenv("KEY_ALIAS") ?: ""
                keyPassword = System.getenv("KEY_PASSWORD") ?: ""
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            val ks = System.getenv("KEYSTORE_PATH")
            if (!ks.isNullOrBlank() && file(ks).exists()) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.11.00")
    implementation(composeBom)
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("androidx.work:work-runtime-ktx:2.10.0")

    // Native Google Sign-In via Android Credential Manager (modern, replaces legacy SignInClient)
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")

    // Networking (HTTPS only)
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.json:json:20240303")

    // Shared Firebase Auth & Cloud Messaging (same project skillful-braid-cqvh5 as website!)
    implementation(platform("com.google.firebase:firebase-bom:33.6.0"))
    implementation("com.google.firebase:firebase-auth-ktx")
    implementation("com.google.firebase:firebase-messaging-ktx")
}

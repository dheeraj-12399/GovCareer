# GovCareer Android App (`in.govcareer.app`)

Native **Kotlin + Jetpack Compose** companion application for the GovCareer platform. It connects to the **exact same Firebase Firestore database and FastAPI backend** as the website—no separate opportunity databases or hardcoded job listings.

## Architecture & Security Highlights
- **Package ID:** `in.govcareer.app`
- **Minimum Android Version:** Android 8.0 (API 26)
- **Target SDK:** Android 35
- **HTTPS-only:** Cleartext traffic disabled in `AndroidManifest.xml` and `network_security_config.xml`.
- **Deep Links:** Supports `https://govcareer.in/opportunity/{id}` (Android App Links) and `govcareer://opportunity/{id}`.
- **Offline Cache:** Previously synced opportunities are cached in private `SharedPreferences` for offline browsing.
- **Push Notifications:** `GovCareerMessagingService` handles Firebase Cloud Messaging notifications and deep links directly to the opportunity screen.
- **Safe In-App Updates (`AppUpdateManager.kt`):**
  1. Checks Firestore `app_releases` (approved only) and falls back to `GET /api/v1/app/latest-version`.
  2. Downloads APK strictly over HTTPS into app cache.
  3. Verifies exact SHA-256 checksum matches published release metadata.
  4. Verifies `packageName == "in.govcareer.app"` and **signing certificate continuity** against the currently installed app.
  5. Opens Android's standard confirmation prompt via `FileProvider` — **never installs silently**.

---

## 1. Prerequisites
- Android Studio Ladybug (or newer) with JDK 17
- Android SDK 35
- Your Firebase project's `google-services.json` placed at:
  `android_app/app/google-services.json`
- A dedicated **production release keystore** (keep it strictly outside Git and source control!)

## 2. Generate a Release Keystore (One-Time)
```bash
keytool -genkeypair -v \
  -keystore ~/keys/govcareer-release.jks \
  -alias govcareer_release \
  -keyalg RSA -keysize 4096 -validity 10000
```
Record the **SHA-256 signing certificate fingerprint** (needed for Super Admin App Release Management):
```bash
keytool -list -v -keystore ~/keys/govcareer-release.jks -alias govcareer_release | grep SHA256
```

## 3. Configure Production API URL
Add to `android_app/gradle.properties` (or pass via `-P` in CI):
```properties
GOVCAREER_API_BASE_URL=https://api.govcareer.in
```

## 4. Build & Sign the Release APK
1. Open `/android_app/` in Android Studio and sync Gradle, OR run from CLI:
   ```bash
   cd android_app
   ./gradlew assembleRelease
   ```
2. Sign and align the APK (if not configured via `signingConfigs` in CI):
   ```bash
   apksigner sign \
     --ks ~/keys/govcareer-release.jks \
     --ks-key-alias govcareer_release \
     --out govcareer-v1.0.0.apk \
     app/build/outputs/apk/release/app-release-unsigned.apk
   ```
3. Verify signature and compute the exact SHA-256 file checksum:
   ```bash
   apksigner verify --print-certs govcareer-v1.0.0.apk
   sha256sum govcareer-v1.0.0.apk
   ```

## 5. Publish via HTTPS Object Storage & Super Admin
1. Upload `govcareer-v1.0.0.apk` to your HTTPS object storage bucket (Cloudflare R2, AWS S3 + CloudFront, or Google Cloud Storage). **Do not commit APK binaries into the repository.**
2. Open the GovCareer website → **Super Admin → App Releases**.
3. Use the client-side `.apk` inspector to auto-read the exact SHA-256 hash, ZIP integrity, and byte size.
4. Paste the public HTTPS object storage URL and your signing certificate SHA-256 fingerprint.
5. Set release notes, minimum Android version, update type (`optional` or `critical`), and malware scan result.
6. Click **Approve & Publish**. The public `/download-app` page (including its QR code) and the in-app update checker update immediately without redeploying the website.

## 6. Verification Checklist Before Public Release
- Fresh install on Android 8.0+ (API 26+) and Android 14/15 device.
- Upgrade install over the previous version using the same release keystore (confirm signing continuity).
- Verify deep link opens the matching opportunity (`adb shell am start -a android.intent.action.VIEW -d "govcareer://opportunity/<ID>"`).
- Verify FCM push notification opens the right opportunity screen.
- Verify offline cache displays previously synced opportunities in airplane mode.
- Confirm the app blocks installation if a test APK has a mismatched SHA-256 hash or different signing certificate.
- Confirm `/download-app` displays the correct version, checksum, file size, and QR code.

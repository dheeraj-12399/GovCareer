# GovCareer Android App (`com.govcareer.app`) — Google Sign-In, FCM & Signed Release APK Setup

## Audit Findings from `c:\Users\tejar\Downloads\base.apk`
| Field | `base.apk` (Installed App) | Action Taken |
| --- | --- | --- |
| Package Name | `com.govcareer.app` | Aligned `android_app/` from `in.govcareer.app` → `com.govcareer.app` |
| Version | `1.0` (`versionCode = 1`) | Bumped to `1.1.0` (`versionCode = 2`) |
| Min SDK | `24` (Android 7.0) | Aligned `minSdk = 24` |
| Signing Cert | **Debug Keystore** (`CN=Android Debug`) | Use a production release keystore for public APK releases |
| Debug SHA-1 | `9A:5D:5D:52:35:C2:CE:AB:4A:45:B6:B7:40:06:19:E8:19:C8:2E:58` | Register in Firebase Console for debug testing |
| Debug SHA-256 | `99:5F:2C:50:DF:8D:B3:46:30:38:BE:94:D3:71:58:43:54:D8:06:D2:69:79:0E:E7:F0:32:1B:D7:CB:77:65:04` | Register in Firebase Console for App Links / Auth |
| Firebase Project | `skillful-braid-cqvh5` | Matched to website `firebase-applet-config.json` |
| Android App ID | `1:54457537717:android:3865eefd234ac4ad979afc` | Add downloaded `google-services.json` to `android_app/app/` |
| Web OAuth Client ID | `54457537717-knqtgbgqv4e14sc4tmrf9ummcq61hmp3.apps.googleusercontent.com` | Configured in `BuildConfig.GOOGLE_WEB_CLIENT_ID` |
| Backend URL | `https://your-govcareer-domain.com/` *(broken placeholder!)* | Replaced with `-PGOVCAREER_API_BASE_URL` build property |
| FCM Channel ID | `gov_jobs_verified` | Matched in `GovCareerMessagingService.kt` & backend FCM sender |

## 1. Firebase Console Checklist (One-Time)
1. Open [Firebase Console](https://console.firebase.google.com/) → project **`skillful-braid-cqvh5`**.
2. Go to **Project Settings → General → Your apps → `com.govcareer.app`**.
3. Add **both** your **Debug SHA-1 / SHA-256** (above) and your **Release Keystore SHA-1 / SHA-256**.
4. Download **`google-services.json`** and place it at:
   `android_app/app/google-services.json` *(never commit secrets to public Git!)*.
5. Go to **Authentication → Sign-in method** → verify **Google** is enabled.
6. Go to **Authentication → Settings → Authorized domains** → add your live hosted domain (e.g., `govcareer.onrender.com` or `govcareer.in`).
7. For **background Android FCM delivery**, go to **Project Settings → Service accounts → Generate new private key**, and set that JSON strictly as a **server environment variable** `FIREBASE_SERVICE_ACCOUNT_JSON` on your host (Render / Railway / VPS). **Never put it inside the frontend or APK.**

## 2. Generate a Production Release Keystore
```powershell
keytool -genkeypair -v `
  -keystore govcareer-release.jks `
  -alias govcareer_release `
  -keyalg RSA -keysize 4096 -validity 10000
```
Get its SHA-1 and SHA-256:
```powershell
keytool -list -v -keystore govcareer-release.jks -alias govcareer_release
```

## 3. Build the Signed Release APK
Open `android_app/` in **Android Studio**, OR build via GitHub Actions (`.github/workflows/android-release.yml`) with:
- `-PGOVCAREER_API_BASE_URL=https://YOUR-HOSTED-DOMAIN`
- GitHub Secrets: `GOOGLE_SERVICES_JSON_B64`, `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

## 4. Publish on the Website Download Page
1. Upload the signed `GovCareer-v1.1.0.apk` to HTTPS object storage (GitHub Releases, Cloudflare R2, or AWS S3).
2. Sign into the GovCareer website as Admin → **Admin Console → APK Releases**.
3. Click **Inspect Local .APK** (auto-verifies APK ZIP signature & fills exact SHA-256 + byte size).
4. Paste the HTTPS URL, release notes, and signing cert SHA-256, save draft, and click **Publish Live**.
5. `/download-app` and the Android app's in-app update banner update automatically!

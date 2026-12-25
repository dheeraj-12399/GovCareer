package in.govcareer.app.update

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.FileProvider
import in.govcareer.app.model.AppReleaseInfo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.security.MessageDigest

/**
 * Safe APK updater:
 * 1. Downloads strictly over HTTPS into app cache/updates/.
 * 2. Verifies SHA-256 file checksum matches published metadata.
 * 3. Verifies packageName == in.govcareer.app and signing certificate matches currently installed app.
 * 4. Launches standard Android package installer confirmation — NEVER installs silently.
 */
object AppUpdateManager {
    private val client = OkHttpClient()

    sealed class VerifyResult {
        data class Ready(val apkFile: File) : VerifyResult()
        data class Rejected(val reason: String) : VerifyResult()
    }

    suspend fun downloadAndVerifyApk(context: Context, release: AppReleaseInfo): VerifyResult =
        withContext(Dispatchers.IO) {
            if (!release.downloadUrl.startsWith("https://")) {
                return@withContext VerifyResult.Rejected("Download URL must use HTTPS.")
            }
            if (release.sha256Checksum.length != 64) {
                return@withContext VerifyResult.Rejected("Published SHA-256 checksum is invalid.")
            }

            val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
            val outFile = File(updatesDir, "govcareer-v${release.versionCode}.apk")

            try {
                val req = Request.Builder().url(release.downloadUrl).get().build()
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        return@withContext VerifyResult.Rejected("Download failed (HTTP ${resp.code}).")
                    }
                    val body = resp.body ?: return@withContext VerifyResult.Rejected("Empty download body.")
                    outFile.outputStream().use { out -> body.byteStream().copyTo(out) }
                }

                // Verify SHA-256 checksum
                val actualHash = sha256(outFile)
                if (!actualHash.equals(release.sha256Checksum, ignoreCase = true)) {
                    outFile.delete()
                    return@withContext VerifyResult.Rejected("Checksum mismatch! File deleted for safety.")
                }

                // Verify package name & signing certificate continuity against installed app
                val pm = context.packageManager
                val archiveFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    PackageManager.GET_SIGNING_CERTIFICATES
                } else {
                    @Suppress("DEPRECATION")
                    PackageManager.GET_SIGNATURES
                }
                val archiveInfo = pm.getPackageArchiveInfo(outFile.absolutePath, archiveFlags)
                    ?: run {
                        outFile.delete()
                        return@withContext VerifyResult.Rejected("Corrupted APK archive.")
                    }

                if (archiveInfo.packageName != "in.govcareer.app") {
                    outFile.delete()
                    return@withContext VerifyResult.Rejected("Package ID mismatch (${archiveInfo.packageName}).")
                }

                val installedCert = currentSigningCertSha256(context)
                val archiveCert = certSha256FromPackageInfo(archiveInfo)
                if (installedCert.isNotEmpty() && archiveCert != installedCert) {
                    outFile.delete()
                    return@withContext VerifyResult.Rejected("Signing certificate mismatch — update blocked to protect your device.")
                }

                VerifyResult.Ready(outFile)
            } catch (e: Exception) {
                outFile.delete()
                VerifyResult.Rejected(e.message ?: "Update verification error.")
            }
        }

    fun launchManualInstallPrompt(context: Context, apkFile: File) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apkFile)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    private fun sha256(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(8192)
            var read = input.read(buf)
            while (read > 0) {
                md.update(buf, 0, read)
                read = input.read(buf)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    private fun currentSigningCertSha256(context: Context): String {
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            @Suppress("DEPRECATION")
            PackageManager.GET_SIGNATURES
        }
        val pkg = context.packageManager.getPackageInfo(context.packageName, flags)
        return certSha256FromPackageInfo(pkg)
    }

    private fun certSha256FromPackageInfo(info: android.content.pm.PackageInfo): String {
        val sig = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.signingInfo?.apkContentsSigners?.firstOrNull()
        } else {
            @Suppress("DEPRECATION")
            info.signatures?.firstOrNull()
        } ?: return ""
        val md = MessageDigest.getInstance("SHA-256")
        return md.digest(sig.toByteArray()).joinToString("") { "%02x".format(it) }
    }
}

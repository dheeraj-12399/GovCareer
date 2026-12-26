package com.govcareer.app.fcm

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.govcareer.app.BuildConfig
import com.govcareer.app.MainActivity
import org.json.JSONObject
import java.net.URL
import javax.net.ssl.HttpsURLConnection

/**
 * Handles background & closed-app FCM push notifications on channel "gov_jobs_verified" (matching base.apk)
 * with deep-link routing directly into the matching job screen.
 */
class GovCareerMessagingService : FirebaseMessagingService() {

    override fun onMessageReceived(message: RemoteMessage) {
        val title = message.notification?.title ?: message.data["title"] ?: "GovCareer Job Alert"
        val body = message.notification?.body ?: message.data["body"] ?: "A verified opportunity has been posted or updated."
        val opportunityId = message.data["opportunityId"].orEmpty()

        val channelId = "gov_jobs_verified"
        val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                channelId,
                "Verified GovCareer Alerts",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "New jobs, Indian Army/Agniveer alerts, deadline reminders & updates."
                enableVibration(true)
            }
            mgr.createNotificationChannel(channel)
        }

        val intent = if (opportunityId.isNotBlank()) {
            Intent(Intent.ACTION_VIEW, Uri.parse("govcareer://opportunity/$opportunityId"), this, MainActivity::class.java)
        } else {
            Intent(this, MainActivity::class.java)
        }.apply {
            putExtra("opportunityId", opportunityId)
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }

        val pendingIntent = PendingIntent.getActivity(
            this,
            opportunityId.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notification = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        mgr.notify(System.currentTimeMillis().toInt(), notification)
    }

    override fun onNewToken(token: String) {
        val prefs = getSharedPreferences("govcareer_fcm", Context.MODE_PRIVATE)
        prefs.edit().putString("fcm_token", token).putBoolean("fcm_synced", false).apply()

        val user = FirebaseAuth.getInstance().currentUser ?: return
        val baseUrl = BuildConfig.API_BASE_URL.trimEnd('/')
        if (!baseUrl.startsWith("https://")) return

        user.getIdToken(false).addOnSuccessListener { result ->
            val idToken = result.token ?: return@addOnSuccessListener
            Thread {
                try {
                    val bodyJson = JSONObject()
                        .put("token", token)
                        .put("platform", "android")
                        .put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
                        .put("appVersion", BuildConfig.VERSION_NAME)
                        .toString()
                    val conn = URL("$baseUrl/api/fcm/register-token").openConnection() as HttpsURLConnection
                    conn.requestMethod = "POST"
                    conn.doOutput = true
                    conn.connectTimeout = 10_000
                    conn.readTimeout = 10_000
                    conn.setRequestProperty("Content-Type", "application/json")
                    conn.setRequestProperty("Authorization", "Bearer $idToken")
                    conn.outputStream.use { it.write(bodyJson.toByteArray(Charsets.UTF_8)) }
                    if (conn.responseCode in 200..202) {
                        prefs.edit().putBoolean("fcm_synced", true).apply()
                    }
                    conn.disconnect()
                } catch (_: Exception) {
                    // Retries cleanly on next app open
                }
            }.start()
        }
    }
}

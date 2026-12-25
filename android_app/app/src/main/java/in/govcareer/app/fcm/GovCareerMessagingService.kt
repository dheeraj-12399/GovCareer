package in.govcareer.app.fcm

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import in.govcareer.app.MainActivity

class GovCareerMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val title = message.notification?.title ?: message.data["title"] ?: "GovCareer Update"
        val body = message.notification?.body ?: message.data["body"] ?: "A verified opportunity has been updated."
        val opportunityId = message.data["opportunityId"].orEmpty()

        val channelId = "govcareer_alerts"
        val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                channelId,
                "Verified Opportunity Alerts",
                NotificationManager.IMPORTANCE_DEFAULT,
            )
            mgr.createNotificationChannel(channel)
        }

        val intent = if (opportunityId.isNotBlank()) {
            Intent(Intent.ACTION_VIEW, Uri.parse("govcareer://opportunity/$opportunityId"), this, MainActivity::class.java)
        } else {
            Intent(this, MainActivity::class.java)
        }.apply {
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
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        mgr.notify(System.currentTimeMillis().toInt(), notification)
    }

    override fun onNewToken(token: String) {
        // Persist token locally for retry on next sign-in (separate Android Firebase config via google-services.json)
        val prefs = getSharedPreferences("govcareer_fcm", Context.MODE_PRIVATE)
        prefs.edit().putString("fcm_token", token).putBoolean("fcm_synced", false).apply()

        val user = com.google.firebase.auth.FirebaseAuth.getInstance().currentUser ?: return
        val baseUrl = in.govcareer.app.BuildConfig.API_BASE_URL.trimEnd('/')
        if (!baseUrl.startsWith("https://")) return

        user.getIdToken(false).addOnSuccessListener { result ->
            val idToken = result.token ?: return@addOnSuccessListener
            Thread {
                try {
                    val bodyJson = org.json.JSONObject()
                        .put("token", token)
                        .put("platform", "android")
                        .toString()
                    val conn = java.net.URL("$baseUrl/api/fcm/register-token").openConnection() as javax.net.ssl.HttpsURLConnection
                    conn.requestMethod = "POST"
                    conn.doOutput = true
                    conn.connectTimeout = 8000
                    conn.readTimeout = 8000
                    conn.setRequestProperty("Content-Type", "application/json")
                    conn.setRequestProperty("Authorization", "Bearer $idToken")
                    conn.outputStream.use { it.write(bodyJson.toByteArray(Charsets.UTF_8)) }
                    if (conn.responseCode in 200..202) {
                        prefs.edit().putBoolean("fcm_synced", true).apply()
                    }
                    conn.disconnect()
                } catch (_: Exception) {
                    // Will retry cleanly on next app launch or token refresh
                }
            }.start()
        }
    }
}

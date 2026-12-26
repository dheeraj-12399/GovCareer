package com.govcareer.app.data

import android.content.Context
import android.os.Build
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.messaging.FirebaseMessaging
import com.govcareer.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class Opportunity(
    val id: String,
    val title: String,
    val organisation: String,
    val sector: String,
    val category: String,
    val subCategory: String = "",
    val noticeType: String = "new",
    val states: List<String> = emptyList(),
    val locationText: String = "",
    val qualifications: List<String> = emptyList(),
    val summary: String = "",
    val sourceUrl: String = "",
    val applicationUrl: String = "",
    val applicationEndDate: String = "",
    val vacanciesText: String = "",
    val salaryText: String = "",
    val status: String = "published",
    val isVerified: Boolean = false,
)

data class AppReleaseInfo(
    val available: Boolean,
    val id: String = "",
    val packageName: String = "com.govcareer.app",
    val versionName: String = "",
    val versionCode: Int = 0,
    val releaseDate: String = "",
    val minAndroidVersion: String = "Android 7.0 (API 24)",
    val fileSizeBytes: Long = 0L,
    val sha256Checksum: String = "",
    val signingCertSha256: String = "",
    val downloadUrl: String = "",
    val releaseNotes: String = "",
    val updateType: String = "optional",
    val updateAvailable: Boolean = false,
    val updateRequired: Boolean = false,
)

data class NotificationEntry(
    val id: String,
    val title: String,
    val message: String,
    val category: String,
    val opportunityId: String = "",
    val officialUrl: String = "",
    val isRead: Boolean = false,
    val createdAt: String = "",
)

data class TrackerEntry(
    val id: String,
    val opportunityId: String,
    val opportunityTitle: String,
    val organisation: String,
    val applicationUrl: String = "",
    val status: String = "interested",
    val nextDeadline: String = "",
)

/**
 * Single unified API client talking directly to the GovCareer backend (same database & accounts as the website!).
 * Sends Firebase ID Token as Bearer Authorization on authenticated endpoints.
 */
class GovCareerApiRepository(private val context: Context) {
    private val auth = FirebaseAuth.getInstance()
    private val prefs = context.getSharedPreferences("govcareer_cache", Context.MODE_PRIVATE)
    private val jsonType = "application/json; charset=utf-8".toMediaType()
    private val baseUrl = BuildConfig.API_BASE_URL.trimEnd('/')
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build()

    private suspend fun getIdTokenOrNull(): String? = try {
        auth.currentUser?.getIdToken(false)?.await()?.token
    } catch (_: Exception) {
        null
    }

    private suspend fun authorizedRequest(builder: Request.Builder): Request {
        getIdTokenOrNull()?.let { builder.header("Authorization", "Bearer $it") }
        return builder.build()
    }

    suspend fun fetchLiveOpportunities(query: String = "", category: String = "", defenceOnly: Boolean = false): List<Opportunity> =
        withContext(Dispatchers.IO) {
            try {
                val params = mutableListOf<String>()
                if (query.isNotBlank()) params.add("q=${java.net.URLEncoder.encode(query, "UTF-8")}")
                if (category.isNotBlank() && category != "All") {
                    params.add("cat=${java.net.URLEncoder.encode(category, "UTF-8")}")
                }
                if (defenceOnly) params.add("defence=true")
                val qs = if (params.isEmpty()) "" else "?${params.joinToString("&")}"
                val req = Request.Builder().url("$baseUrl/api/opportunities$qs").get().build()
                http.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@withContext loadCachedOpportunities()
                    val body = JSONObject(resp.body?.string() ?: "{}")
                    val items = body.optJSONArray("items") ?: JSONArray()
                    val parsed = (0 until items.length()).mapNotNull { i -> parseOpportunity(items.optJSONObject(i)) }
                    if (query.isBlank() && category.isBlank() && !defenceOnly) {
                        prefs.edit().putString("opps_json", items.toString()).apply()
                    }
                    parsed
                }
            } catch (_: Exception) {
                loadCachedOpportunities()
            }
        }

    suspend fun syncFcmTokenAndTopics(categories: List<String> = emptyList()) = withContext(Dispatchers.IO) {
        try {
            val token = FirebaseMessaging.getInstance().token.await()
            // Subscribe to core high-priority Indian job topics so closed-app alerts always arrive
            FirebaseMessaging.getInstance().subscribeToTopic("all_jobs").await()
            FirebaseMessaging.getInstance().subscribeToTopic("defence_agniveer").await()

            val idToken = getIdTokenOrNull() ?: return@withContext
            val payload = JSONObject()
                .put("token", token)
                .put("platform", "android")
                .put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}")
                .put("appVersion", BuildConfig.VERSION_NAME)
                .put("categories", JSONArray(categories))
            val req = Request.Builder()
                .url("$baseUrl/api/fcm/register-token")
                .header("Authorization", "Bearer $idToken")
                .post(payload.toString().toRequestBody(jsonType))
                .build()
            http.newCall(req).execute().close()
        } catch (_: Exception) {
            // Retries automatically on next app launch or token refresh
        }
    }

    suspend fun toggleSaveOpportunity(opp: Opportunity): Boolean = withContext(Dispatchers.IO) {
        val req = authorizedRequest(
            Request.Builder()
                .url("$baseUrl/api/saved/toggle")
                .post(
                    JSONObject()
                        .put("opportunityId", opp.id)
                        .put("opportunityTitle", opp.title)
                        .put("organisation", opp.organisation)
                        .put("applicationEndDate", opp.applicationEndDate)
                        .toString()
                        .toRequestBody(jsonType)
                )
        )
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) throw Exception("Sign in required to save jobs.")
            JSONObject(resp.body?.string() ?: "{}").optBoolean("saved", false)
        }
    }

    suspend fun fetchSavedIds(): Set<String> = withContext(Dispatchers.IO) {
        val idToken = getIdTokenOrNull() ?: return@withContext emptySet()
        try {
            val req = Request.Builder()
                .url("$baseUrl/api/saved")
                .header("Authorization", "Bearer $idToken")
                .get()
                .build()
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@withContext emptySet()
                val arr = JSONObject(resp.body?.string() ?: "{}").optJSONArray("items") ?: JSONArray()
                (0 until arr.length()).mapNotNull { arr.optJSONObject(it)?.optString("opportunityId") }.toSet()
            }
        } catch (_: Exception) {
            emptySet()
        }
    }

    suspend fun trackApplication(opp: Opportunity, status: String) = withContext(Dispatchers.IO) {
        val idToken = getIdTokenOrNull() ?: throw Exception("Sign in required to track applications.")
        val payload = JSONObject()
            .put("opportunityId", opp.id)
            .put("opportunityTitle", opp.title)
            .put("organisation", opp.organisation)
            .put("applicationUrl", opp.applicationUrl.ifBlank { opp.sourceUrl })
            .put("status", status)
            .put("nextDeadline", opp.applicationEndDate)
        val req = Request.Builder()
            .url("$baseUrl/api/applications")
            .header("Authorization", "Bearer $idToken")
            .post(payload.toString().toRequestBody(jsonType))
            .build()
        http.newCall(req).execute().close()
    }

    suspend fun fetchApplications(): List<TrackerEntry> = withContext(Dispatchers.IO) {
        val idToken = getIdTokenOrNull() ?: return@withContext emptyList()
        try {
            val req = Request.Builder()
                .url("$baseUrl/api/applications")
                .header("Authorization", "Bearer $idToken")
                .get()
                .build()
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@withContext emptyList()
                val arr = JSONObject(resp.body?.string() ?: "{}").optJSONArray("items") ?: JSONArray()
                (0 until arr.length()).mapNotNull { i ->
                    val o = arr.optJSONObject(i) ?: return@mapNotNull null
                    TrackerEntry(
                        id = o.optString("id"),
                        opportunityId = o.optString("opportunityId"),
                        opportunityTitle = o.optString("opportunityTitle"),
                        organisation = o.optString("organisation"),
                        applicationUrl = o.optString("applicationUrl"),
                        status = o.optString("status", "interested"),
                        nextDeadline = o.optString("nextDeadline"),
                    )
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    suspend fun fetchNotifications(): List<NotificationEntry> = withContext(Dispatchers.IO) {
        val idToken = getIdTokenOrNull() ?: return@withContext emptyList()
        try {
            val req = Request.Builder()
                .url("$baseUrl/api/notifications")
                .header("Authorization", "Bearer $idToken")
                .get()
                .build()
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@withContext emptyList()
                val arr = JSONObject(resp.body?.string() ?: "{}").optJSONArray("items") ?: JSONArray()
                (0 until arr.length()).mapNotNull { i ->
                    val o = arr.optJSONObject(i) ?: return@mapNotNull null
                    NotificationEntry(
                        id = o.optString("id"),
                        title = o.optString("title"),
                        message = o.optString("message"),
                        category = o.optString("category"),
                        opportunityId = o.optString("opportunityId"),
                        officialUrl = o.optString("officialUrl"),
                        isRead = o.optBoolean("isRead"),
                        createdAt = o.optString("createdAt"),
                    )
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    suspend fun deleteAccountOnBackend(): Boolean = withContext(Dispatchers.IO) {
        val idToken = getIdTokenOrNull() ?: return@withContext false
        val req = Request.Builder()
            .url("$baseUrl/api/auth/account")
            .header("Authorization", "Bearer $idToken")
            .delete()
            .build()
        http.newCall(req).execute().use { it.isSuccessful }
    }

    suspend fun checkForAppUpdate(): AppReleaseInfo = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder()
                .url("$baseUrl/api/app/releases/latest?versionCode=${BuildConfig.VERSION_CODE}")
                .get()
                .build()
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@withContext AppReleaseInfo(available = false)
                val b = JSONObject(resp.body?.string() ?: "{}")
                if (!b.optBoolean("available", false)) return@withContext AppReleaseInfo(available = false)
                AppReleaseInfo(
                    available = true,
                    id = b.optString("id"),
                    packageName = b.optString("packageName", "com.govcareer.app"),
                    versionName = b.optString("versionName"),
                    versionCode = b.optInt("versionCode"),
                    releaseDate = b.optString("releaseDate"),
                    minAndroidVersion = b.optString("minAndroidVersion"),
                    fileSizeBytes = b.optLong("fileSizeBytes"),
                    sha256Checksum = b.optString("sha256Checksum"),
                    signingCertSha256 = b.optString("signingCertSha256"),
                    downloadUrl = b.optString("apiDownloadUrl").ifBlank { b.optString("downloadUrl") }.let {
                        if (it.startsWith("/")) "$baseUrl$it" else it
                    },
                    releaseNotes = b.optString("releaseNotes"),
                    updateType = b.optString("updateType", "optional"),
                    updateAvailable = b.optBoolean("updateAvailable"),
                    updateRequired = b.optBoolean("updateRequired"),
                )
            }
        } catch (_: Exception) {
            AppReleaseInfo(available = false)
        }
    }

    private fun parseOpportunity(o: JSONObject?): Opportunity? {
        if (o == null) return null
        val title = o.optString("title")
        if (title.isBlank()) return null
        return Opportunity(
            id = o.optString("id"),
            title = title,
            organisation = o.optString("organisation"),
            sector = o.optString("sector", "government"),
            category = o.optString("category"),
            subCategory = o.optString("subCategory"),
            noticeType = o.optString("noticeType", "new"),
            states = o.optJSONArray("states")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: emptyList(),
            locationText = o.optString("locationText"),
            qualifications = o.optJSONArray("qualifications")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: emptyList(),
            summary = o.optString("summary"),
            sourceUrl = o.optString("sourceUrl"),
            applicationUrl = o.optString("applicationUrl"),
            applicationEndDate = o.optString("applicationEndDate"),
            vacanciesText = o.optString("vacanciesText"),
            salaryText = o.optString("salaryText"),
            status = o.optString("status", "published"),
            isVerified = o.optBoolean("isVerified"),
        )
    }

    private fun loadCachedOpportunities(): List<Opportunity> {
        val raw = prefs.getString("opps_json", null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { parseOpportunity(arr.optJSONObject(it)) }
        } catch (_: Exception) {
            emptyList()
        }
    }
}

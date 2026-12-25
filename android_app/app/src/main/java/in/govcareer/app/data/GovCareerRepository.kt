package in.govcareer.app.data

import android.content.Context
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import in.govcareer.app.BuildConfig
import in.govcareer.app.model.AppReleaseInfo
import in.govcareer.app.model.Opportunity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Unified repository reading the exact same backend database (Firestore + FastAPI)
 * as the GovCareer website — zero separate databases or hardcoded job listings.
 */
class GovCareerRepository(private val context: Context) {
    private val db = FirebaseFirestore.getInstance()
    private val auth = FirebaseAuth.getInstance()
    private val prefs = context.getSharedPreferences("govcareer_offline_cache", Context.MODE_PRIVATE)
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    suspend fun fetchLiveOpportunities(): List<Opportunity> = withContext(Dispatchers.IO) {
        try {
            val publicStatuses = listOf("published", "upcoming", "closing_soon", "postponed", "cancelled", "expired")
            val snap = db.collection("opportunities")
                .whereIn("status", publicStatuses)
                .limit(100)
                .get()
                .await()

            val list = snap.documents.mapNotNull { doc ->
                val title = doc.getString("title") ?: return@mapNotNull null
                Opportunity(
                    id = doc.getString("id") ?: doc.id,
                    title = title,
                    organisation = doc.getString("organisation") ?: "",
                    sector = doc.getString("sector") ?: "government",
                    category = doc.getString("category") ?: "",
                    states = (doc.get("states") as? List<*>)?.filterIsInstance<String>() ?: emptyList(),
                    qualifications = (doc.get("qualifications") as? List<*>)?.filterIsInstance<String>() ?: emptyList(),
                    skills = (doc.get("skills") as? List<*>)?.filterIsInstance<String>() ?: emptyList(),
                    summary = doc.getString("summary") ?: "",
                    sourceUrl = doc.getString("sourceUrl") ?: "",
                    applicationUrl = doc.getString("applicationUrl") ?: "",
                    applicationEndDate = doc.getString("applicationEndDate") ?: "",
                    status = doc.getString("status") ?: "published",
                    isVerified = doc.getBoolean("isVerified") ?: false,
                    version = (doc.getLong("version") ?: 1L).toInt(),
                    cancellationReason = doc.getString("cancellationReason") ?: "",
                    postponedNote = doc.getString("postponedNote") ?: "",
                )
            }
            cacheOpportunities(list)
            list
        } catch (_: Exception) {
            loadCachedOpportunities()
        }
    }

    suspend fun checkForAppUpdate(currentVersionCode: Int): AppReleaseInfo = withContext(Dispatchers.IO) {
        // 1. Try shared Firestore app_releases registry first
        try {
            val snap = db.collection("app_releases")
                .whereEqualTo("status", "approved")
                .orderBy("versionCode", Query.Direction.DESCENDING)
                .limit(1)
                .get()
                .await()
            val doc = snap.documents.firstOrNull()
            if (doc != null) {
                val remoteCode = (doc.getLong("versionCode") ?: 0L).toInt()
                val updateType = doc.getString("updateType") ?: "optional"
                val avail = remoteCode > currentVersionCode
                return@withContext AppReleaseInfo(
                    available = true,
                    id = doc.getString("id") ?: doc.id,
                    packageName = doc.getString("packageName") ?: "in.govcareer.app",
                    versionName = doc.getString("versionName") ?: "",
                    versionCode = remoteCode,
                    releaseDate = doc.getString("releaseDate") ?: "",
                    minAndroidVersion = doc.getString("minAndroidVersion") ?: "",
                    fileSizeBytes = doc.getLong("fileSizeBytes") ?: 0L,
                    sha256Checksum = doc.getString("sha256Checksum") ?: "",
                    signingCertSha256 = doc.getString("signingCertSha256") ?: "",
                    downloadUrl = doc.getString("objectStorageUrl") ?: "",
                    releaseNotes = doc.getString("releaseNotes") ?: "",
                    updateType = updateType,
                    updateAvailable = avail,
                    updateRequired = avail && updateType == "critical",
                )
            }
        } catch (_: Exception) {
            // Fall through to FastAPI HTTPS endpoint
        }

        // 2. Fallback to shared FastAPI /api/v1/app/latest-version endpoint
        try {
            val url = "${BuildConfig.API_BASE_URL.trimEnd('/')}/api/v1/app/latest-version?client_version_code=$currentVersionCode"
            if (!url.startsWith("https://")) return@withContext AppReleaseInfo(available = false)
            val req = Request.Builder().url(url).get().build()
            httpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@withContext AppReleaseInfo(available = false)
                val body = JSONObject(resp.body?.string() ?: "{}")
                if (!body.optBoolean("available", false)) return@withContext AppReleaseInfo(available = false)
                return@withContext AppReleaseInfo(
                    available = true,
                    id = body.optString("id"),
                    packageName = body.optString("packageName", "in.govcareer.app"),
                    versionName = body.optString("versionName"),
                    versionCode = body.optInt("versionCode"),
                    releaseDate = body.optString("releaseDate"),
                    minAndroidVersion = body.optString("minAndroidVersion"),
                    fileSizeBytes = body.optLong("fileSizeBytes"),
                    sha256Checksum = body.optString("sha256Checksum"),
                    signingCertSha256 = body.optString("signingCertSha256"),
                    downloadUrl = body.optString("downloadUrl"),
                    releaseNotes = body.optString("releaseNotes"),
                    updateType = body.optString("updateType", "optional"),
                    updateAvailable = body.optBoolean("updateAvailable"),
                    updateRequired = body.optBoolean("updateRequired"),
                )
            }
        } catch (_: Exception) {
            AppReleaseInfo(available = false)
        }
    }

    fun getCurrentUserEmail(): String? = auth.currentUser?.email

    fun signOut() = auth.signOut()

    private fun cacheOpportunities(items: List<Opportunity>) {
        val arr = JSONArray()
        items.take(50).forEach { o ->
            arr.put(JSONObject().apply {
                put("id", o.id)
                put("title", o.title)
                put("organisation", o.organisation)
                put("sector", o.sector)
                put("category", o.category)
                put("summary", o.summary)
                put("sourceUrl", o.sourceUrl)
                put("applicationUrl", o.applicationUrl)
                put("applicationEndDate", o.applicationEndDate)
                put("status", o.status)
                put("isVerified", o.isVerified)
            })
        }
        prefs.edit().putString("opportunities_json", arr.toString()).apply()
    }

    private fun loadCachedOpportunities(): List<Opportunity> {
        val raw = prefs.getString("opportunities_json", null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { i ->
                val obj = arr.getJSONObject(i)
                Opportunity(
                    id = obj.optString("id"),
                    title = obj.optString("title"),
                    organisation = obj.optString("organisation"),
                    sector = obj.optString("sector"),
                    category = obj.optString("category"),
                    summary = obj.optString("summary"),
                    sourceUrl = obj.optString("sourceUrl"),
                    applicationUrl = obj.optString("applicationUrl"),
                    applicationEndDate = obj.optString("applicationEndDate"),
                    status = obj.optString("status"),
                    isVerified = obj.optBoolean("isVerified"),
                )
            }
        } catch (_: Exception) {
            emptyList()
        }
    }
}

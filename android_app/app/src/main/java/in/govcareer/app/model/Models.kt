package in.govcareer.app.model

data class Opportunity(
    val id: String,
    val title: String,
    val organisation: String,
    val sector: String,
    val category: String,
    val states: List<String> = emptyList(),
    val qualifications: List<String> = emptyList(),
    val skills: List<String> = emptyList(),
    val summary: String = "",
    val sourceUrl: String = "",
    val applicationUrl: String = "",
    val applicationEndDate: String = "",
    val status: String = "published",
    val isVerified: Boolean = false,
    val version: Int = 1,
    val cancellationReason: String = "",
    val postponedNote: String = "",
)

data class UserProfile(
    val uid: String = "",
    val email: String = "",
    val fullName: String = "",
    val state: String = "All India",
    val qualifications: List<String> = emptyList(),
    val skills: List<String> = emptyList(),
    val experienceYears: Double = 0.0,
    val preferredCategories: List<String> = emptyList(),
    val notificationCategories: List<String> = emptyList(),
    val pushEnabled: Boolean = true,
)

data class ApplicationTrackItem(
    val opportunityId: String,
    val opportunityTitle: String,
    val organisation: String,
    val status: String,
    val nextDeadline: String = "",
    val notes: String = "",
)

data class AppReleaseInfo(
    val available: Boolean,
    val id: String = "",
    val packageName: String = "in.govcareer.app",
    val versionName: String = "",
    val versionCode: Int = 0,
    val releaseDate: String = "",
    val minAndroidVersion: String = "",
    val fileSizeBytes: Long = 0,
    val sha256Checksum: String = "",
    val signingCertSha256: String = "",
    val downloadUrl: String = "",
    val releaseNotes: String = "",
    val updateType: String = "optional",
    val updateAvailable: Boolean = false,
    val updateRequired: Boolean = false,
)

data class EligibilityResult(
    val status: String, // eligible | needs_verification | not_eligible
    val summary: String,
    val checks: List<String>,
)

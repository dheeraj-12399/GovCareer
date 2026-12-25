package in.govcareer.app.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import in.govcareer.app.BuildConfig
import in.govcareer.app.data.EligibilityEngine
import in.govcareer.app.model.*
import in.govcareer.app.theme.*
import in.govcareer.app.update.AppUpdateManager
import kotlinx.coroutines.launch

@Composable
fun DisclaimerBanner() {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        color = Color(0xFFF1F5F9),
        shape = RoundedCornerShape(12.dp),
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(Icons.Default.Info, contentDescription = null, tint = Slate600, modifier = Modifier.size(18.dp))
            Text(
                text = "GovCareer is an independent career information platform, not an official government website or recruitment authority. Always confirm eligibility on the original notification.",
                style = MaterialTheme.typography.bodySmall,
                color = Slate600,
                lineHeight = 16.sp,
            )
        }
    }
}

@Composable
fun UpdateAvailableBanner(
    release: AppReleaseInfo,
    onOpenUpdate: () -> Unit,
) {
    val bg = if (release.updateRequired) Color(0xFFFFF1F2) else Color(0xFFEFF6FF)
    val fg = if (release.updateRequired) Rose700 else Sky700
    val border = if (release.updateRequired) Color(0xFFFECDD3) else Color(0xFFBAE6FD)
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onOpenUpdate() },
        color = bg,
        shape = RoundedCornerShape(12.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, border),
    ) {
        Row(
            modifier = Modifier.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Icon(
                if (release.updateRequired) Icons.Default.Warning else Icons.Default.SystemUpdate,
                contentDescription = null,
                tint = fg,
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = if (release.updateRequired) "Critical Update Required — v${release.versionName}"
                    else "New Verified Update — v${release.versionName}",
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 14.sp,
                    color = Navy950,
                )
                Text(
                    text = "Tap to verify checksum, signature, and install manually.",
                    fontSize = 12.sp,
                    color = fg,
                )
            }
            Icon(Icons.Default.ChevronRight, contentDescription = null, tint = fg)
        }
    }
}

@Composable
fun HomeScreen(
    opportunities: List<Opportunity>,
    isLoading: Boolean,
    savedIds: Set<String>,
    availableUpdate: AppReleaseInfo?,
    onRefresh: () -> Unit,
    onSelectCategory: (String) -> Unit,
    onOpenOpportunity: (Opportunity) -> Unit,
    onToggleSave: (String) -> Unit,
    onOpenUpdate: () -> Unit,
) {
    val quickCategories = listOf(
        "Government",
        "Private",
        "GATE & Exams",
        "Internships",
        "Apprenticeships",
        "Research",
    )

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(Slate50),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text("GovCareer", fontSize = 24.sp, fontWeight = FontWeight.Bold, color = Navy950)
                    Text(
                        "Every Opportunity. Every Career. One Platform.",
                        fontSize = 12.sp,
                        color = Slate600,
                    )
                }
                IconButton(onClick = onRefresh) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh opportunities", tint = Navy950)
                }
            }
        }

        if (availableUpdate != null && availableUpdate.updateAvailable) {
            item { UpdateAvailableBanner(availableUpdate, onOpenUpdate) }
        }

        item { DisclaimerBanner() }

        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Explore Tracks", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Navy950)
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    quickCategories.forEach { cat ->
                        FilterChip(
                            selected = false,
                            onClick = { onSelectCategory(cat) },
                            label = { Text(cat, fontSize = 12.sp) },
                        )
                    }
                }
            }
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Latest Verified Feed", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Navy950)
                Text("${opportunities.size} live", fontSize = 12.sp, color = Slate600)
            }
        }

        if (isLoading && opportunities.isEmpty()) {
            item {
                Box(modifier = Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = Navy950)
                }
            }
        } else if (opportunities.isEmpty()) {
            item {
                EmptyStateCard(
                    title = "No live opportunities loaded yet",
                    body = "Pull or tap refresh to sync verified listings from the shared GovCareer backend. Offline cache will appear automatically after your first sync.",
                )
            }
        } else {
            items(opportunities.take(25), key = { it.id }) { opp ->
                OpportunityCard(
                    opp = opp,
                    isSaved = savedIds.contains(opp.id),
                    onClick = { onOpenOpportunity(opp) },
                    onToggleSave = { onToggleSave(opp.id) },
                )
            }
        }
    }
}

@Composable
fun ExploreScreen(
    opportunities: List<Opportunity>,
    initialCategory: String,
    savedIds: Set<String>,
    onOpenOpportunity: (Opportunity) -> Unit,
    onToggleSave: (String) -> Unit,
) {
    var query by remember { mutableStateOf("") }
    var selectedFilter by remember(initialCategory) { mutableStateOf(initialCategory.ifBlank { "All" }) }
    val filters = listOf("All", "Government", "Private", "GATE & Exams", "Internships", "Apprenticeships", "Research")

    val filtered = remember(opportunities, query, selectedFilter) {
        opportunities.filter { opp ->
            val q = query.trim().lowercase()
            val matchesQuery = q.isEmpty() ||
                opp.title.lowercase().contains(q) ||
                opp.organisation.lowercase().contains(q) ||
                opp.category.lowercase().contains(q) ||
                opp.qualifications.any { it.lowercase().contains(q) } ||
                opp.skills.any { it.lowercase().contains(q) }

            val matchesFilter = when (selectedFilter) {
                "All" -> true
                "Government" -> opp.sector.equals("government", true) || opp.sector.equals("psu", true)
                "Private" -> opp.sector.equals("private", true)
                "GATE & Exams" -> opp.category.contains("gate", true) || opp.category.contains("exam", true) || opp.sector.equals("exam", true)
                "Internships" -> opp.category.contains("intern", true)
                "Apprenticeships" -> opp.category.contains("apprentice", true)
                "Research" -> opp.category.contains("research", true) || opp.category.contains("jrf", true) || opp.category.contains("phd", true)
                else -> true
            }
            matchesQuery && matchesFilter
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Slate50)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Search & Filter", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Navy950)
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            modifier = Modifier.fillMaxWidth(),
            placeholder = { Text("Search roles, GATE, PSU, organisations...") },
            leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
            trailingIcon = {
                if (query.isNotEmpty()) {
                    IconButton(onClick = { query = "" }) {
                        Icon(Icons.Default.Clear, contentDescription = "Clear search")
                    }
                }
            },
            singleLine = true,
            shape = RoundedCornerShape(12.dp),
        )

        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            filters.forEach { label ->
                FilterChip(
                    selected = selectedFilter == label,
                    onClick = { selectedFilter = label },
                    label = { Text(label, fontSize = 12.sp) },
                )
            }
        }

        Text("${filtered.size} matching opportunities", fontSize = 12.sp, color = Slate600)

        LazyColumn(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            contentPadding = PaddingValues(bottom = 24.dp),
        ) {
            if (filtered.isEmpty()) {
                item {
                    EmptyStateCard(
                        title = "No matching opportunities",
                        body = "Try clearing filters or searching a broader term like Engineering, SSC, Banking, or Internship.",
                    )
                }
            } else {
                items(filtered, key = { it.id }) { opp ->
                    OpportunityCard(
                        opp = opp,
                        isSaved = savedIds.contains(opp.id),
                        onClick = { onOpenOpportunity(opp) },
                        onToggleSave = { onToggleSave(opp.id) },
                    )
                }
            }
        }
    }
}

@Composable
fun OpportunityCard(
    opp: Opportunity,
    isSaved: Boolean,
    onClick: () -> Unit,
    onToggleSave: () -> Unit,
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onClick() },
        color = Color.White,
        shape = RoundedCornerShape(14.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, Slate200),
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.Top,
            ) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = opp.organisation.ifBlank { opp.sector.uppercase() },
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = Indigo800,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = opp.title,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Navy950,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                IconButton(onClick = onToggleSave, modifier = Modifier.size(32.dp)) {
                    Icon(
                        if (isSaved) Icons.Default.Bookmark else Icons.Default.BookmarkBorder,
                        contentDescription = if (isSaved) "Remove bookmark" else "Save opportunity",
                        tint = if (isSaved) Indigo800 else Slate600,
                    )
                }
            }

            if (opp.summary.isNotBlank()) {
                Text(
                    text = opp.summary,
                    fontSize = 13.sp,
                    color = Slate600,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = listOfNotNull(
                        opp.category.takeIf { it.isNotBlank() },
                        opp.applicationEndDate.takeIf { it.isNotBlank() }?.let { "Due: $it" },
                    ).joinToString(" • ").ifBlank { opp.sector.replaceFirstChar { it.uppercase() } },
                    fontSize = 12.sp,
                    color = Slate600,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                StatusTextBadge(status = opp.status, isVerified = opp.isVerified)
            }
        }
    }
}

@Composable
private fun StatusTextBadge(status: String, isVerified: Boolean) {
    val (label, color) = when (status.lowercase()) {
        "cancelled" -> "Cancelled" to Rose700
        "postponed" -> "Postponed" to Amber700
        "expired" -> "Expired" to Slate600
        "closing_soon" -> "Closing Soon" to Amber700
        else -> if (isVerified) "Verified" to Emerald700 else "Published" to Sky700
    }
    Text(
        text = label,
        fontSize = 11.sp,
        fontWeight = FontWeight.SemiBold,
        color = color,
    )
}

@Composable
fun OpportunityDetailScreen(
    opp: Opportunity,
    profile: UserProfile,
    isSaved: Boolean,
    trackedItem: ApplicationTrackItem?,
    onBack: () -> Unit,
    onToggleSave: () -> Unit,
    onTrackStatus: (String) -> Unit,
) {
    val context = LocalContext.current
    val eligibility = remember(profile, opp) { EligibilityEngine.evaluate(profile, opp) }
    val statusColor = when (eligibility.status) {
        "eligible" -> Emerald700
        "not_eligible" -> Rose700
        else -> Amber700
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Slate50),
    ) {
        Surface(color = Color.White, shadowElevation = 1.dp) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                }
                Text("Opportunity Details", fontWeight = FontWeight.SemiBold, fontSize = 17.sp, modifier = Modifier.weight(1f))
                IconButton(onClick = {
                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(
                            Intent.EXTRA_TEXT,
                            "${opp.title} — ${opp.organisation}\nhttps://govcareer.in/opportunity/${opp.id}"
                        )
                    }
                    context.startActivity(Intent.createChooser(shareIntent, "Share opportunity"))
                }) {
                    Icon(Icons.Default.Share, contentDescription = "Share link")
                }
                IconButton(onClick = onToggleSave) {
                    Icon(
                        if (isSaved) Icons.Default.Bookmark else Icons.Default.BookmarkBorder,
                        contentDescription = "Save",
                        tint = if (isSaved) Indigo800 else Navy950,
                    )
                }
            }
        }

        LazyColumn(
            modifier = Modifier.weight(1f),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    color = Color.White,
                    shape = RoundedCornerShape(14.dp),
                    border = androidx.compose.foundation.BorderStroke(1.dp, Slate200),
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        StatusTextBadge(opp.status, opp.isVerified)
                        Text(opp.title, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Navy950)
                        Text(opp.organisation, fontSize = 14.sp, color = Indigo800, fontWeight = FontWeight.Medium)
                        if (opp.applicationEndDate.isNotBlank()) {
                            Text("Last Date: ${opp.applicationEndDate}", fontSize = 13.sp, color = Slate600)
                        }
                        if (opp.states.isNotEmpty()) {
                            Text("Location: ${opp.states.joinToString(", ")}", fontSize = 13.sp, color = Slate600)
                        }
                        if (opp.qualifications.isNotEmpty()) {
                            Text("Qualifications: ${opp.qualifications.joinToString(" / ")}", fontSize = 13.sp, color = Slate600)
                        }
                        if (opp.summary.isNotBlank()) {
                            HorizontalDivider(color = Slate200, modifier = Modifier.padding(vertical = 4.dp))
                            Text(opp.summary, fontSize = 14.sp, color = Navy950, lineHeight = 20.sp)
                        }
                        if (opp.cancellationReason.isNotBlank()) {
                            Text("Cancellation Note: ${opp.cancellationReason}", fontSize = 13.sp, color = Rose700, fontWeight = FontWeight.Medium)
                        }
                        if (opp.postponedNote.isNotBlank()) {
                            Text("Postponement Note: ${opp.postponedNote}", fontSize = 13.sp, color = Amber700, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }

            item {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    color = Color.White,
                    shape = RoundedCornerShape(14.dp),
                    border = androidx.compose.foundation.BorderStroke(1.dp, Slate200),
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Eligibility Check", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Navy950)
                        Text(
                            text = eligibility.status.replace("_", " ").replaceFirstChar { it.uppercase() },
                            color = statusColor,
                            fontWeight = FontWeight.Bold,
                            fontSize = 14.sp,
                        )
                        Text(eligibility.summary, fontSize = 13.sp, color = Slate600)
                        eligibility.checks.forEach { line ->
                            Text("• $line", fontSize = 13.sp, color = Navy950)
                        }
                    }
                }
            }

            item {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    color = Color.White,
                    shape = RoundedCornerShape(14.dp),
                    border = androidx.compose.foundation.BorderStroke(1.dp, Slate200),
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Application Tracker", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Navy950)
                        Text(
                            "Current stage: ${trackedItem?.status ?: "Not tracked"}",
                            fontSize = 13.sp,
                            color = Slate600,
                        )
                        Row(
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            listOf("Saved", "Applied", "Admit Card", "Shortlisted").forEach { stage ->
                                FilterChip(
                                    selected = trackedItem?.status == stage,
                                    onClick = { onTrackStatus(stage) },
                                    label = { Text(stage, fontSize = 12.sp) },
                                )
                            }
                        }
                    }
                }
            }

            item {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (opp.applicationUrl.startsWith("https://")) {
                        Button(
                            onClick = { openExternalHttps(context, opp.applicationUrl) },
                            modifier = Modifier.fillMaxWidth().height(50.dp),
                            shape = RoundedCornerShape(12.dp),
                            enabled = opp.status != "cancelled" && opp.status != "expired",
                        ) {
                            Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(
                                when (opp.status) {
                                    "cancelled" -> "Recruitment Cancelled"
                                    "expired" -> "Application Closed"
                                    else -> "Apply on Official Portal"
                                }
                            )
                        }
                    }
                    if (opp.sourceUrl.startsWith("https://")) {
                        OutlinedButton(
                            onClick = { openExternalHttps(context, opp.sourceUrl) },
                            modifier = Modifier.fillMaxWidth().height(48.dp),
                            shape = RoundedCornerShape(12.dp),
                        ) {
                            Text("View Official Source Notification")
                        }
                    }
                }
            }

            item { DisclaimerBanner() }
        }
    }
}

@Composable
fun SavedTrackerScreen(
    opportunities: List<Opportunity>,
    savedIds: Set<String>,
    trackerItems: Map<String, ApplicationTrackItem>,
    onOpenOpportunity: (Opportunity) -> Unit,
    onToggleSave: (String) -> Unit,
) {
    var tabIndex by remember { mutableIntStateOf(0) }
    val savedList = remember(opportunities, savedIds) { opportunities.filter { savedIds.contains(it.id) } }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Slate50),
    ) {
        Text(
            "Saved & Tracker",
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
            color = Navy950,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
        )
        TabRow(selectedTabIndex = tabIndex, containerColor = Color.White) {
            Tab(selected = tabIndex == 0, onClick = { tabIndex = 0 }, text = { Text("Saved (${savedList.size})") })
            Tab(selected = tabIndex == 1, onClick = { tabIndex = 1 }, text = { Text("Tracked (${trackerItems.size})") })
        }

        LazyColumn(
            modifier = Modifier.weight(1f),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (tabIndex == 0) {
                if (savedList.isEmpty()) {
                    item {
                        EmptyStateCard(
                            title = "No saved opportunities",
                            body = "Bookmark listings on Home or Explore to access them offline and receive deadline reminders.",
                        )
                    }
                } else {
                    items(savedList, key = { it.id }) { opp ->
                        OpportunityCard(opp, true, { onOpenOpportunity(opp) }, { onToggleSave(opp.id) })
                    }
                }
            } else {
                val tracked = trackerItems.values.toList()
                if (tracked.isEmpty()) {
                    item {
                        EmptyStateCard(
                            title = "No tracked applications",
                            body = "Open any opportunity and choose Applied, Admit Card, or Shortlisted to keep your progress organized.",
                        )
                    }
                } else {
                    items(tracked, key = { it.opportunityId }) { item ->
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    opportunities.find { it.id == item.opportunityId }?.let(onOpenOpportunity)
                                },
                            color = Color.White,
                            shape = RoundedCornerShape(14.dp),
                            border = androidx.compose.foundation.BorderStroke(1.dp, Slate200),
                        ) {
                            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(item.opportunityTitle, fontWeight = FontWeight.SemiBold, color = Navy950)
                                Text(item.organisation, fontSize = 13.sp, color = Indigo800)
                                Text(
                                    "Stage: ${item.status}${if (item.nextDeadline.isNotBlank()) " • Due ${item.nextDeadline}" else ""}",
                                    fontSize = 12.sp,
                                    color = Slate600,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun ProfileAndSettingsScreen(
    profile: UserProfile,
    signedInEmail: String?,
    availableUpdate: AppReleaseInfo?,
    onUpdateProfile: (UserProfile) -> Unit,
    onSignOut: () -> Unit,
    onOpenUpdateScreen: () -> Unit,
) {
    var stateInput by remember(profile.state) { mutableStateOf(profile.state) }
    var qualsInput by remember(profile.qualifications) { mutableStateOf(profile.qualifications.joinToString(", ")) }
    var skillsInput by remember(profile.skills) { mutableStateOf(profile.skills.joinToString(", ")) }
    var pushEnabled by remember(profile.pushEnabled) { mutableStateOf(profile.pushEnabled) }
    var savedToast by remember { mutableStateOf(false) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(Slate50),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item {
            Text("Profile & Settings", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Navy950)
        }

        if (availableUpdate != null && availableUpdate.updateAvailable) {
            item { UpdateAvailableBanner(availableUpdate, onOpenUpdateScreen) }
        }

        item {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                color = Color.White,
                shape = RoundedCornerShape(14.dp),
                border = androidx.compose.foundation.BorderStroke(1.dp, Slate200),
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Account", fontWeight = FontWeight.SemiBold, fontSize = 15.sp, color = Navy950)
                    Text(
                        signedInEmail ?: "Guest mode (offline & browse). Add your Firebase google-services.json to enable Google Sign-In and cross-device sync.",
                        fontSize = 13.sp,
                        color = Slate600,
                    )
                    if (signedInEmail != null) {
                        OutlinedButton(onClick = onSignOut) { Text("Sign Out") }
                    }
                }
            }
        }

        item {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                color = Color.White,
                shape = RoundedCornerShape(14.dp),
                border = androidx.compose.foundation.BorderStroke(1.dp, Slate200),
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Eligibility Profile", fontWeight = FontWeight.SemiBold, fontSize = 15.sp, color = Navy950)
                    OutlinedTextField(
                        value = stateInput,
                        onValueChange = { stateInput = it },
                        label = { Text("Home State / UT") },
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                    )
                    OutlinedTextField(
                        value = qualsInput,
                        onValueChange = { qualsInput = it },
                        label = { Text("Qualifications (comma separated)") },
                        placeholder = { Text("B.Tech, Graduate, 12th Pass") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = skillsInput,
                        onValueChange = { skillsInput = it },
                        label = { Text("Skills (comma separated)") },
                        placeholder = { Text("Python, Civil Engineering, Accounting") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Button(
                        onClick = {
                            onUpdateProfile(
                                profile.copy(
                                    state = stateInput.ifBlank { "All India" },
                                    qualifications = qualsInput.split(",").map { it.trim() }.filter { it.isNotEmpty() },
                                    skills = skillsInput.split(",").map { it.trim() }.filter { it.isNotEmpty() },
                                    pushEnabled = pushEnabled,
                                )
                            )
                            savedToast = true
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(if (savedToast) "Profile Saved" else "Save Eligibility Profile")
                    }
                }
            }
        }

        item {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                color = Color.White,
                shape = RoundedCornerShape(14.dp),
                border = androidx.compose.foundation.BorderStroke(1.dp, Slate200),
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Push Notifications", fontWeight = FontWeight.SemiBold, fontSize = 15.sp, color = Navy950)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Verified Opportunity Alerts", fontSize = 14.sp, color = Navy950)
                            Text("Delivered via Firebase Cloud Messaging when matching vacancies are approved.", fontSize = 12.sp, color = Slate600)
                        }
                        Switch(checked = pushEnabled, onCheckedChange = {
                            pushEnabled = it
                            onUpdateProfile(profile.copy(pushEnabled = it))
                        })
                    }
                }
            }
        }

        item {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                color = Color.White,
                shape = RoundedCornerShape(14.dp),
                border = androidx.compose.foundation.BorderStroke(1.dp, Slate200),
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("App Version & Updates", fontWeight = FontWeight.SemiBold, fontSize = 15.sp, color = Navy950)
                    Text("Installed: v${BuildConfig.VERSION_NAME} (code ${BuildConfig.VERSION_CODE})", fontSize = 13.sp, color = Slate600)
                    Text("Package: ${BuildConfig.APPLICATION_ID}", fontSize = 12.sp, color = Slate600, fontFamily = FontFamily.Monospace)
                    OutlinedButton(onClick = onOpenUpdateScreen, modifier = Modifier.fillMaxWidth()) {
                        Text("Check for Verified Update")
                    }
                }
            }
        }

        item {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                color = Color.White,
                shape = RoundedCornerShape(14.dp),
                border = androidx.compose.foundation.BorderStroke(1.dp, Slate200),
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Privacy & Support", fontWeight = FontWeight.SemiBold, fontSize = 15.sp, color = Navy950)
                    Text(
                        "GovCareer never sells user profiles and never silently installs updates. Opportunity links open official HTTPS recruitment websites directly.",
                        fontSize = 13.sp,
                        color = Slate600,
                    )
                    Text("Official Website: https://govcareer.in", fontSize = 12.sp, color = Indigo800)
                }
            }
        }
    }
}

@Composable
fun AppUpdateScreen(
    release: AppReleaseInfo?,
    onBack: () -> Unit,
    onCheckAgain: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var statusMessage by remember { mutableStateOf<String?>(null) }
    var isWorking by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Slate50),
    ) {
        Surface(color = Color.White, shadowElevation = 1.dp) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                }
                Text("Verified App Update", fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
            }
        }

        LazyColumn(
            modifier = Modifier.weight(1f),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item {
                if (release == null || !release.available) {
                    EmptyStateCard(
                        title = "No approved APK published yet",
                        body = "You are running v${BuildConfig.VERSION_NAME} (code ${BuildConfig.VERSION_CODE}). Once the Super Admin approves and signs a new HTTPS release, it will appear here automatically.",
                    )
                } else {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        color = Color.White,
                        shape = RoundedCornerShape(14.dp),
                        border = androidx.compose.foundation.BorderStroke(1.dp, Slate200),
                    ) {
                        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                text = if (release.updateAvailable) "Update Available: v${release.versionName}" else "You are up to date (v${release.versionName})",
                                fontSize = 18.sp,
                                fontWeight = FontWeight.Bold,
                                color = if (release.updateRequired) Rose700 else Navy950,
                            )
                            Text("Version Code: ${release.versionCode} • Release Type: ${release.updateType.uppercase()}", fontSize = 13.sp, color = Slate600)
                            if (release.fileSizeBytes > 0) {
                                Text("File Size: %.1f MB".format(release.fileSizeBytes / 1048576.0), fontSize = 13.sp, color = Slate600)
                            }
                            if (release.minAndroidVersion.isNotBlank()) {
                                Text("Requires: Android ${release.minAndroidVersion}+", fontSize = 13.sp, color = Slate600)
                            }
                            if (release.releaseNotes.isNotBlank()) {
                                HorizontalDivider(color = Slate200, modifier = Modifier.padding(vertical = 4.dp))
                                Text("Release Notes", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = Navy950)
                                Text(release.releaseNotes, fontSize = 13.sp, color = Navy950)
                            }
                            if (release.sha256Checksum.isNotBlank()) {
                                HorizontalDivider(color = Slate200, modifier = Modifier.padding(vertical = 4.dp))
                                Text("SHA-256 Checksum", fontWeight = FontWeight.SemiBold, fontSize = 12.sp, color = Slate600)
                                Text(
                                    release.sha256Checksum,
                                    fontSize = 11.sp,
                                    fontFamily = FontFamily.Monospace,
                                    color = Navy950,
                                )
                            }
                            Text(
                                "Security check: The app downloads over HTTPS only, verifies the SHA-256 hash, confirms package ID in.govcareer.app and matching signing certificate, then opens Android's standard confirmation prompt. Updates are never installed silently.",
                                fontSize = 12.sp,
                                color = Slate600,
                            )
                            if (statusMessage != null) {
                                Surface(
                                    color = Color(0xFFF1F5F9),
                                    shape = RoundedCornerShape(8.dp),
                                ) {
                                    Text(statusMessage!!, fontSize = 13.sp, color = Navy950, modifier = Modifier.padding(10.dp))
                                }
                            }
                            if (release.updateAvailable && release.downloadUrl.startsWith("https://")) {
                                Button(
                                    enabled = !isWorking,
                                    onClick = {
                                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
                                            statusMessage = "Please allow 'Install unknown apps' for GovCareer in Android Settings, then tap again."
                                            val settingsIntent = Intent(
                                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                                Uri.parse("package:${context.packageName}")
                                            )
                                            context.startActivity(settingsIntent)
                                            return@Button
                                        }
                                        isWorking = true
                                        statusMessage = "Downloading over HTTPS and verifying checksum & signing certificate..."
                                        scope.launch {
                                            when (val result = AppUpdateManager.downloadAndVerifyApk(context, release)) {
                                                is AppUpdateManager.VerifyResult.Ready -> {
                                                    statusMessage = "Verification passed. Opening Android installer prompt..."
                                                    AppUpdateManager.launchManualInstallPrompt(context, result.apkFile)
                                                }
                                                is AppUpdateManager.VerifyResult.Rejected -> {
                                                    statusMessage = "Blocked: ${result.reason}"
                                                }
                                            }
                                            isWorking = false
                                        }
                                    },
                                    modifier = Modifier.fillMaxWidth().height(50.dp),
                                ) {
                                    if (isWorking) {
                                        CircularProgressIndicator(modifier = Modifier.size(18.dp), color = Color.White, strokeWidth = 2.dp)
                                        Spacer(Modifier.width(8.dp))
                                    }
                                    Text("Verify & Install Update")
                                }
                            }
                        }
                    }
                }
            }

            item {
                OutlinedButton(onClick = onCheckAgain, modifier = Modifier.fillMaxWidth()) {
                    Text("Refresh Release Check")
                }
            }
        }
    }
}

@Composable
private fun EmptyStateCard(title: String, body: String) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        color = Color.White,
        shape = RoundedCornerShape(14.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, Slate200),
    ) {
        Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(title, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, color = Navy950)
            Text(body, fontSize = 13.sp, color = Slate600, lineHeight = 18.sp)
        }
    }
}

private fun openExternalHttps(context: Context, rawUrl: String) {
    val parsed = Uri.parse(rawUrl)
    if (parsed.scheme.equals("https", ignoreCase = true)) {
        context.startActivity(Intent(Intent.ACTION_VIEW, parsed))
    }
}

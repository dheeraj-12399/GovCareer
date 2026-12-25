package in.govcareer.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import in.govcareer.app.data.GovCareerRepository
import in.govcareer.app.model.AppReleaseInfo
import in.govcareer.app.model.ApplicationTrackItem
import in.govcareer.app.model.Opportunity
import in.govcareer.app.model.UserProfile
import in.govcareer.app.theme.GovCareerTheme
import in.govcareer.app.ui.*
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private var pendingDeepLinkOpportunityId by mutableStateOf<String?>(null)

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ ->
            // App continues gracefully whether permission is granted or declined
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        pendingDeepLinkOpportunityId = extractOpportunityId(intent)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        setContent {
            GovCareerTheme {
                GovCareerAppRoot(
                    deepLinkOpportunityId = pendingDeepLinkOpportunityId,
                    onConsumeDeepLink = { pendingDeepLinkOpportunityId = null },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        pendingDeepLinkOpportunityId = extractOpportunityId(intent)
    }

    private fun extractOpportunityId(intent: Intent?): String? {
        intent?.getStringExtra("opportunityId")?.takeIf { it.isNotBlank() }?.let { return it }
        val data: Uri = intent?.data ?: return null
        return when {
            data.scheme == "govcareer" && data.host == "opportunity" -> data.lastPathSegment
            data.scheme == "https" && data.host == "govcareer.in" && data.pathSegments.firstOrNull() == "opportunity" ->
                data.pathSegments.getOrNull(1)
            else -> null
        }
    }
}

private enum class AppTab(val label: String) {
    HOME("Home"),
    EXPLORE("Explore"),
    SAVED("Saved"),
    PROFILE("Profile"),
}

@Composable
private fun GovCareerAppRoot(
    deepLinkOpportunityId: String?,
    onConsumeDeepLink: () -> Unit,
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val repository = remember(context) { GovCareerRepository(context) }
    val scope = rememberCoroutineScope()

    var currentTab by remember { mutableStateOf(AppTab.HOME) }
    var exploreCategory by remember { mutableStateOf("All") }
    var opportunities by remember { mutableStateOf<List<Opportunity>>(emptyList()) }
    var isLoading by remember { mutableStateOf(true) }
    var showSplash by remember { mutableStateOf(true) }
    val appPrefs = remember(context) {
        context.getSharedPreferences("govcareer_app_prefs", android.content.Context.MODE_PRIVATE)
    }
    var onboardingDone by remember { mutableStateOf(appPrefs.getBoolean("onboarding_done", false)) }
    var selectedOpportunity by remember { mutableStateOf<Opportunity?>(null) }
    var showUpdateScreen by remember { mutableStateOf(false) }
    var availableUpdate by remember { mutableStateOf<AppReleaseInfo?>(null) }

    var savedIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var trackerItems by remember { mutableStateOf<Map<String, ApplicationTrackItem>>(emptyMap()) }
    var profile by remember { mutableStateOf(UserProfile(uid = "", email = repository.getCurrentUserEmail().orEmpty())) }

    fun refreshData() {
        scope.launch {
            isLoading = true
            opportunities = repository.fetchLiveOpportunities()
            availableUpdate = repository.checkForAppUpdate(BuildConfig.VERSION_CODE)
            isLoading = false
        }
    }

    LaunchedEffect(Unit) {
        in.govcareer.app.data.OpportunitySyncWorker.schedule(context)
        refreshData()
        kotlinx.coroutines.delay(900)
        showSplash = false
    }

    LaunchedEffect(deepLinkOpportunityId, opportunities) {
        if (!deepLinkOpportunityId.isNullOrBlank() && opportunities.isNotEmpty()) {
            opportunities.find { it.id == deepLinkOpportunityId }?.let {
                selectedOpportunity = it
                onConsumeDeepLink()
            }
        }
    }

    if (showSplash) {
        SplashBrandScreen()
        return
    }

    if (!onboardingDone) {
        OnboardingScreen(onContinue = {
            appPrefs.edit().putBoolean("onboarding_done", true).apply()
            onboardingDone = true
        })
        return
    }

    if (showUpdateScreen) {
        AppUpdateScreen(
            release = availableUpdate,
            onBack = { showUpdateScreen = false },
            onCheckAgain = {
                scope.launch { availableUpdate = repository.checkForAppUpdate(BuildConfig.VERSION_CODE) }
            },
        )
        return
    }

    val openOpp = selectedOpportunity
    if (openOpp != null) {
        OpportunityDetailScreen(
            opp = openOpp,
            profile = profile,
            isSaved = savedIds.contains(openOpp.id),
            trackedItem = trackerItems[openOpp.id],
            onBack = { selectedOpportunity = null },
            onToggleSave = {
                savedIds = if (savedIds.contains(openOpp.id)) savedIds - openOpp.id else savedIds + openOpp.id
            },
            onTrackStatus = { stage ->
                trackerItems = trackerItems + (
                    openOpp.id to ApplicationTrackItem(
                        opportunityId = openOpp.id,
                        opportunityTitle = openOpp.title,
                        organisation = openOpp.organisation,
                        status = stage,
                        nextDeadline = openOpp.applicationEndDate,
                    )
                )
            },
        )
        return
    }

    Scaffold(
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = currentTab == AppTab.HOME,
                    onClick = { currentTab = AppTab.HOME },
                    icon = { Icon(Icons.Default.Home, contentDescription = null) },
                    label = { Text(AppTab.HOME.label) },
                )
                NavigationBarItem(
                    selected = currentTab == AppTab.EXPLORE,
                    onClick = { currentTab = AppTab.EXPLORE },
                    icon = { Icon(Icons.Default.Search, contentDescription = null) },
                    label = { Text(AppTab.EXPLORE.label) },
                )
                NavigationBarItem(
                    selected = currentTab == AppTab.SAVED,
                    onClick = { currentTab = AppTab.SAVED },
                    icon = { Icon(Icons.Default.Bookmark, contentDescription = null) },
                    label = { Text(AppTab.SAVED.label) },
                )
                NavigationBarItem(
                    selected = currentTab == AppTab.PROFILE,
                    onClick = { currentTab = AppTab.PROFILE },
                    icon = { Icon(Icons.Default.Person, contentDescription = null) },
                    label = { Text(AppTab.PROFILE.label) },
                )
            }
        }
    ) { padding ->
        Box(modifier = Modifier.padding(padding)) {
            when (currentTab) {
                AppTab.HOME -> HomeScreen(
                    opportunities = opportunities,
                    isLoading = isLoading,
                    savedIds = savedIds,
                    availableUpdate = availableUpdate,
                    onRefresh = ::refreshData,
                    onSelectCategory = { cat ->
                        exploreCategory = cat
                        currentTab = AppTab.EXPLORE
                    },
                    onOpenOpportunity = { selectedOpportunity = it },
                    onToggleSave = { id ->
                        savedIds = if (savedIds.contains(id)) savedIds - id else savedIds + id
                    },
                    onOpenUpdate = { showUpdateScreen = true },
                )
                AppTab.EXPLORE -> ExploreScreen(
                    opportunities = opportunities,
                    initialCategory = exploreCategory,
                    savedIds = savedIds,
                    onOpenOpportunity = { selectedOpportunity = it },
                    onToggleSave = { id ->
                        savedIds = if (savedIds.contains(id)) savedIds - id else savedIds + id
                    },
                )
                AppTab.SAVED -> SavedTrackerScreen(
                    opportunities = opportunities,
                    savedIds = savedIds,
                    trackerItems = trackerItems,
                    onOpenOpportunity = { selectedOpportunity = it },
                    onToggleSave = { id ->
                        savedIds = if (savedIds.contains(id)) savedIds - id else savedIds + id
                    },
                )
                AppTab.PROFILE -> ProfileAndSettingsScreen(
                    profile = profile,
                    signedInEmail = repository.getCurrentUserEmail(),
                    availableUpdate = availableUpdate,
                    onUpdateProfile = { profile = it },
                    onSignOut = {
                        repository.signOut()
                        profile = profile.copy(email = "")
                    },
                    onOpenUpdateScreen = { showUpdateScreen = true },
                )
            }
        }
    }
}

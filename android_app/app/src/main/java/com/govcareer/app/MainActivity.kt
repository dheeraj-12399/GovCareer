package com.govcareer.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import com.govcareer.app.data.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

private val Navy = Color(0xFF0F172A)
private val Indigo = Color(0xFF312E81)
private val SlateBg = Color(0xFFF8FAFC)
private val Muted = Color(0xFF64748B)
private val Emerald = Color(0xFF047857)
private val Amber = Color(0xFFB45309)

class MainActivity : ComponentActivity() {
    private var pendingOppId by mutableStateOf<String?>(null)

    private val notifPermLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        pendingOppId = extractOpportunityId(intent)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = Indigo, secondary = Navy, background = SlateBg)) {
                GovCareerAppRoot(
                    deepLinkOpportunityId = pendingOppId,
                    onConsumeDeepLink = { pendingOppId = null },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        pendingOppId = extractOpportunityId(intent)
    }

    private fun extractOpportunityId(intent: Intent?): String? {
        intent?.getStringExtra("opportunityId")?.takeIf { it.isNotBlank() }?.let { return it }
        val data: Uri = intent?.data ?: return null
        return when {
            data.scheme == "govcareer" && data.host == "opportunity" -> data.lastPathSegment
            data.scheme == "https" && data.pathSegments.firstOrNull() == "opportunity" -> data.pathSegments.getOrNull(1)
            else -> null
        }
    }
}

private enum class Tab(val label: String) { HOME("Jobs"), SAVED("Saved"), ALERTS("Alerts"), PROFILE("Profile") }

@Composable
private fun GovCareerAppRoot(
    deepLinkOpportunityId: String?,
    onConsumeDeepLink: () -> Unit,
) {
    val context = LocalContext.current
    val repo = remember(context) { GovCareerApiRepository(context) }
    val auth = remember { FirebaseAuth.getInstance() }
    val scope = rememberCoroutineScope()

    var tab by remember { mutableStateOf(Tab.HOME) }
    var search by remember { mutableStateOf("") }
    var filterMode by remember { mutableStateOf("All") } // All | Defence | Govt | Private
    var opps by remember { mutableStateOf<List<Opportunity>>(emptyList()) }
    var savedIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var apps by remember { mutableStateOf<List<TrackerEntry>>(emptyList()) }
    var notifications by remember { mutableStateOf<List<NotificationEntry>>(emptyList()) }
    var selectedOpp by remember { mutableStateOf<Opportunity?>(null) }
    var updateInfo by remember { mutableStateOf<AppReleaseInfo?>(null) }
    var currentUser by remember { mutableStateOf(auth.currentUser) }
    var statusMsg by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(true) }

    fun loadAll() {
        scope.launch {
            loading = true
            opps = repo.fetchLiveOpportunities(
                query = search,
                defenceOnly = filterMode == "Defence",
            ).let { list ->
                when (filterMode) {
                    "Govt" -> list.filter { it.sector != "private" }
                    "Private" -> list.filter { it.sector == "private" }
                    else -> list
                }
            }
            if (auth.currentUser != null) {
                savedIds = repo.fetchSavedIds()
                apps = repo.fetchApplications()
                notifications = repo.fetchNotifications()
                repo.syncFcmTokenAndTopics()
            }
            updateInfo = repo.checkForAppUpdate()
            loading = false
        }
    }

    LaunchedEffect(filterMode) { loadAll() }
    LaunchedEffect(deepLinkOpportunityId, opps) {
        if (!deepLinkOpportunityId.isNullOrBlank() && opps.isNotEmpty()) {
            opps.find { it.id == deepLinkOpportunityId }?.let {
                selectedOpp = it
                onConsumeDeepLink()
            }
        }
    }

    // Native Google Sign-In via Android Credential Manager (same Firebase account as website!)
    fun performGoogleSignIn() {
        scope.launch {
            statusMsg = ""
            try {
                val cm = CredentialManager.create(context)
                val option = GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(false)
                    .setServerClientId(BuildConfig.GOOGLE_WEB_CLIENT_ID)
                    .build()
                val req = GetCredentialRequest.Builder().addCredentialOption(option).build()
                val res = cm.getCredential(context, req)
                val googleCred = GoogleIdTokenCredential.createFrom(res.credential.data)
                val firebaseCred = GoogleAuthProvider.getCredential(googleCred.idToken, null)
                auth.signInWithCredential(firebaseCred).await()
                currentUser = auth.currentUser
                repo.syncFcmTokenAndTopics()
                statusMsg = "Signed in as ${auth.currentUser?.email}"
                loadAll()
            } catch (_: GetCredentialCancellationException) {
                statusMsg = "Google sign-in cancelled."
            } catch (e: Exception) {
                statusMsg = "Sign-in failed: ${e.message ?: "Verify SHA-1/SHA-256 in Firebase Console"}"
            }
        }
    }

    // Job Detail Screen
    selectedOpp?.let { opp ->
        Column(Modifier.fillMaxSize().background(SlateBg).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { selectedOpp = null }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
                Text("Job Details", fontWeight = FontWeight.Bold, fontSize = 18.sp, color = Navy)
            }
            Surface(shape = RoundedCornerShape(16.dp), color = Color.White, tonalElevation = 1.dp) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(opp.subCategory.ifBlank { opp.category }, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Indigo)
                    Text(opp.title, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Navy)
                    Text(opp.organisation, fontSize = 14.sp, color = Muted)
                    if (opp.applicationEndDate.isNotBlank()) {
                        Text("Last Date: ${opp.applicationEndDate}", fontSize = 13.sp, color = Amber, fontWeight = FontWeight.SemiBold)
                    }
                    if (opp.vacanciesText.isNotBlank()) Text("Vacancies: ${opp.vacanciesText}", fontSize = 13.sp, color = Emerald)
                    if (opp.summary.isNotBlank()) Text(opp.summary, fontSize = 13.sp, color = Color(0xFF334155))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = {
                                val target = opp.applicationUrl.ifBlank { opp.sourceUrl }
                                if (target.startsWith("http")) {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(target)))
                                }
                            },
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(Icons.AutoMirrored.Filled.OpenInNew, null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Apply Official")
                        }
                        OutlinedButton(onClick = {
                            scope.launch {
                                try {
                                    val saved = repo.toggleSaveOpportunity(opp)
                                    savedIds = if (saved) savedIds + opp.id else savedIds - opp.id
                                    statusMsg = if (saved) "Saved job!" else "Removed from saved."
                                } catch (e: Exception) { statusMsg = e.message.orEmpty() }
                            }
                        }) { Text(if (savedIds.contains(opp.id)) "Saved" else "Save") }
                    }
                    TextButton(onClick = {
                        scope.launch {
                            try {
                                repo.trackApplication(opp, "applied_externally")
                                apps = repo.fetchApplications()
                                statusMsg = "Tracked as Applied Externally."
                            } catch (e: Exception) { statusMsg = e.message.orEmpty() }
                        }
                    }) { Text("Mark as Applied on Official Site") }
                }
            }
        }
        return
    }

    Scaffold(
        bottomBar = {
            NavigationBar {
                NavigationBarItem(selected = tab == Tab.HOME, onClick = { tab = Tab.HOME }, icon = { Icon(Icons.Default.Work, null) }, label = { Text("Jobs") })
                NavigationBarItem(selected = tab == Tab.SAVED, onClick = { tab = Tab.SAVED }, icon = { Icon(Icons.Default.Bookmark, null) }, label = { Text("Saved") })
                NavigationBarItem(selected = tab == Tab.ALERTS, onClick = { tab = Tab.ALERTS }, icon = { Icon(Icons.Default.Notifications, null) }, label = { Text("Alerts") })
                NavigationBarItem(selected = tab == Tab.PROFILE, onClick = { tab = Tab.PROFILE }, icon = { Icon(Icons.Default.Person, null) }, label = { Text("Profile") })
            }
        }
    ) { pad ->
        Column(Modifier.fillMaxSize().background(SlateBg).padding(pad)) {
            if (statusMsg.isNotBlank()) {
                Surface(color = Color(0xFFEEF2FF), modifier = Modifier.fillMaxWidth()) {
                    Text(statusMsg, modifier = Modifier.padding(10.dp), fontSize = 12.sp, color = Indigo)
                }
            }
            when (tab) {
                Tab.HOME -> {
                    Column(Modifier.fillMaxSize().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("GovCareer Live", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Navy)
                            IconButton(onClick = { loadAll() }) { Icon(Icons.Default.Refresh, "Refresh") }
                        }
                        if (updateInfo?.updateAvailable == true) {
                            Surface(color = Color(0xFFE0F2FE), shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth().clickable {
                                val u = updateInfo?.downloadUrl.orEmpty()
                                if (u.startsWith("https://")) context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)))
                            }) {
                                Text("Update v${updateInfo?.versionName} available — tap to download", modifier = Modifier.padding(10.dp), fontSize = 12.sp, color = Navy, fontWeight = FontWeight.SemiBold)
                            }
                        }
                        OutlinedTextField(
                            value = search,
                            onValueChange = { search = it },
                            placeholder = { Text("Search Army, Agniveer, SSC, IT…") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            trailingIcon = { IconButton(onClick = { loadAll() }) { Icon(Icons.Default.Search, "Search") } },
                        )
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            listOf("All", "Defence", "Govt", "Private").forEach { f ->
                                FilterChip(selected = filterMode == f, onClick = { filterMode = f }, label = { Text(if (f == "Defence") "Army / Agniveer" else f) })
                            }
                        }
                        if (loading) {
                            Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                        } else {
                            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                items(opps) { opp ->
                                    Surface(shape = RoundedCornerShape(14.dp), color = Color.White, tonalElevation = 1.dp, modifier = Modifier.fillMaxWidth().clickable { selectedOpp = opp }) {
                                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                            Text(opp.subCategory.ifBlank { opp.category }, fontSize = 11.sp, color = Indigo, fontWeight = FontWeight.SemiBold)
                                            Text(opp.title, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Navy, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                            Text("${opp.organisation}${if (opp.applicationEndDate.isNotBlank()) " · Due ${opp.applicationEndDate}" else ""}", fontSize = 12.sp, color = Muted)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                Tab.SAVED -> {
                    LazyColumn(Modifier.fillMaxSize().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        item { Text("Saved & Applied (${apps.size})", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Navy) }
                        if (currentUser == null) {
                            item { Text("Sign in with Google on the Profile tab to sync your saved jobs and applications.", fontSize = 13.sp, color = Muted) }
                        } else {
                            items(apps) { item ->
                                Surface(shape = RoundedCornerShape(12.dp), color = Color.White, modifier = Modifier.fillMaxWidth()) {
                                    Column(Modifier.padding(12.dp)) {
                                        Text(item.opportunityTitle, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = Navy)
                                        Text("${item.organisation} · ${item.status.replace('_', ' ')}", fontSize = 12.sp, color = Muted)
                                    }
                                }
                            }
                        }
                    }
                }
                Tab.ALERTS -> {
                    LazyColumn(Modifier.fillMaxSize().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        item { Text("Live Alerts & History", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Navy) }
                        if (currentUser == null) {
                            item { Text("Sign in with Google to sync notification preferences and alert history.", fontSize = 13.sp, color = Muted) }
                        } else {
                            items(notifications) { n ->
                                Surface(shape = RoundedCornerShape(12.dp), color = Color.White, modifier = Modifier.fillMaxWidth().clickable {
                                    if (n.opportunityId.isNotBlank()) {
                                        opps.find { it.id == n.opportunityId }?.let { selectedOpp = it }
                                    }
                                }) {
                                    Column(Modifier.padding(12.dp)) {
                                        Text(n.category, fontSize = 11.sp, color = Indigo, fontWeight = FontWeight.SemiBold)
                                        Text(n.title, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = Navy)
                                        Text(n.message, fontSize = 12.sp, color = Muted)
                                    }
                                }
                            }
                        }
                    }
                }
                Tab.PROFILE -> {
                    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("Account & Settings", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Navy)
                        if (currentUser == null) {
                            Button(onClick = { performGoogleSignIn() }, modifier = Modifier.fillMaxWidth()) {
                                Text("Continue with Google")
                            }
                            Text("Uses the exact same Firebase/Google account as the GovCareer website.", fontSize = 12.sp, color = Muted)
                        } else {
                            Surface(shape = RoundedCornerShape(14.dp), color = Color.White, modifier = Modifier.fillMaxWidth()) {
                                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text(currentUser?.displayName ?: "GovCareer User", fontWeight = FontWeight.Bold, fontSize = 16.sp, color = Navy)
                                    Text(currentUser?.email.orEmpty(), fontSize = 13.sp, color = Muted)
                                    Text("App v${BuildConfig.VERSION_NAME} (com.govcareer.app)", fontSize = 11.sp, color = Indigo)
                                }
                            }
                            OutlinedButton(onClick = {
                                auth.signOut()
                                currentUser = null
                                savedIds = emptySet()
                                apps = emptyList()
                                notifications = emptyList()
                                statusMsg = "Signed out."
                            }, modifier = Modifier.fillMaxWidth()) { Text("Sign Out") }
                            TextButton(onClick = {
                                scope.launch {
                                    repo.deleteAccountOnBackend()
                                    try { auth.currentUser?.delete()?.await() } catch (_: Exception) {}
                                    currentUser = null
                                    statusMsg = "Account deleted."
                                }
                            }) { Text("Delete My Account", color = Color(0xFFBE123C)) }
                        }
                    }
                }
            }
        }
    }
}

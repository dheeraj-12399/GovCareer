package in.govcareer.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Work
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import in.govcareer.app.theme.Indigo800
import in.govcareer.app.theme.Navy950
import in.govcareer.app.theme.Slate50
import in.govcareer.app.theme.Slate600

@Composable
fun SplashBrandScreen() {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Navy950),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                text = "GovCareer",
                color = Color.White,
                fontSize = 34.sp,
                fontWeight = FontWeight.Bold,
            )
            Text(
                text = "Every Opportunity. Every Career. One Platform.",
                color = Color(0xFF94A3B8),
                fontSize = 13.sp,
                textAlign = TextAlign.Center,
            )
            Spacer(modifier = Modifier.height(16.dp))
            CircularProgressIndicator(
                color = Color(0xFF38BDF8),
                strokeWidth = 2.5.dp,
                modifier = Modifier.size(28.dp),
            )
        }
    }
}

@Composable
fun OnboardingScreen(onContinue: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Slate50)
            .padding(24.dp),
        verticalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(18.dp), modifier = Modifier.padding(top = 36.dp)) {
            Text("Welcome to GovCareer", fontSize = 28.sp, fontWeight = FontWeight.Bold, color = Navy950)
            Text(
                "One unified platform syncing directly with the GovCareer website database — covering Government, PSU, Private, GATE, Internships, Apprenticeships, and Research.",
                fontSize = 14.sp,
                color = Slate600,
                lineHeight = 20.sp,
            )

            OnboardingRow(
                icon = Icons.Default.Work,
                title = "Live Verified Vacancies",
                desc = "New jobs, deadline extensions, and cancellations sync directly without app updates.",
            )
            OnboardingRow(
                icon = Icons.Default.CheckCircle,
                title = "Eligibility & Tracker",
                desc = "Check qualifications against official criteria and track every application stage.",
            )
            OnboardingRow(
                icon = Icons.Default.Notifications,
                title = "Targeted Alerts & Offline Access",
                desc = "Receive Firebase push notifications and read previously synced listings offline.",
            )
        }

        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                text = "GovCareer is an independent career information platform, not an official government website.",
                fontSize = 11.sp,
                color = Slate600,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth(),
            )
            Button(
                onClick = onContinue,
                modifier = Modifier.fillMaxWidth().height(52.dp),
                shape = RoundedCornerShape(14.dp),
            ) {
                Text("Get Started", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
            }
        }
    }
}

@Composable
private fun OnboardingRow(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    title: String,
    desc: String,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        color = Color.White,
        shape = RoundedCornerShape(14.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFE2E8F0)),
    ) {
        Row(modifier = Modifier.padding(14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
            Icon(icon, contentDescription = null, tint = Indigo800, modifier = Modifier.size(22.dp))
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = Navy950)
                Text(desc, fontSize = 12.sp, color = Slate600, lineHeight = 17.sp)
            }
        }
    }
}

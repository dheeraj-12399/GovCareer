package in.govcareer.app.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val Navy950 = Color(0xFF090F1D)
val Indigo800 = Color(0xFF3730A3)
val Sky700 = Color(0xFF0369A1)
val Slate50 = Color(0xFFF8FAFC)
val Slate200 = Color(0xFFE2E8F0)
val Slate600 = Color(0xFF475569)
val Emerald700 = Color(0xFF047857)
val Rose700 = Color(0xFFBE123C)
val Amber700 = Color(0xFFB45309)

private val GovCareerLightColors = lightColorScheme(
    primary = Navy950,
    onPrimary = Color.White,
    secondary = Indigo800,
    onSecondary = Color.White,
    tertiary = Sky700,
    background = Slate50,
    onBackground = Navy950,
    surface = Color.White,
    onSurface = Navy950,
    surfaceVariant = Color(0xFFF1F5F9),
    onSurfaceVariant = Slate600,
    outline = Slate200,
    error = Rose700,
)

@Composable
fun GovCareerTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = GovCareerLightColors,
        content = content,
    )
}

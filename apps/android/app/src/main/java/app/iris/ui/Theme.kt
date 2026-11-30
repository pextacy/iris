package app.iris.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * Calm, high-contrast dark theme. Dark by default: readable in a dark street, kind to OLED batteries.
 * Body text is #E9EEF5 on #0D1117 (contrast > 15:1); accents stay above 7:1 on the background.
 */
private val IrisDark = darkColorScheme(
    primary = Color(0xFF8FD3FF),
    onPrimary = Color(0xFF00131F),
    primaryContainer = Color(0xFF123247),
    onPrimaryContainer = Color(0xFFD4EEFF),
    secondary = Color(0xFFB9C7D6),
    onSecondary = Color(0xFF0D1117),
    secondaryContainer = Color(0xFF243140),
    onSecondaryContainer = Color(0xFFE2EAF2),
    tertiary = Color(0xFFFFD480),
    onTertiary = Color(0xFF241900),
    background = Color(0xFF0D1117),
    onBackground = Color(0xFFE9EEF5),
    surface = Color(0xFF0D1117),
    onSurface = Color(0xFFE9EEF5),
    surfaceVariant = Color(0xFF1C232D),
    onSurfaceVariant = Color(0xFFC3CDD8),
    surfaceContainer = Color(0xFF161B22),
    surfaceContainerHigh = Color(0xFF1C232D),
    surfaceContainerHighest = Color(0xFF242C37),
    surfaceContainerLow = Color(0xFF12171E),
    outline = Color(0xFF7D8896),
    outlineVariant = Color(0xFF39424E),
    error = Color(0xFFFF8A80),
    onError = Color(0xFF2B0000),
    errorContainer = Color(0xFF5C1512),
    onErrorContainer = Color(0xFFFFDAD5),
)

/** Status colours shared by composer and board (meaning never relies on colour alone: always pair with text). */
@Immutable
data class IrisStatusColors(
    val safe: Color = Color(0xFF7EE2A8),
    val help: Color = Color(0xFFFFD480),
    val trapped: Color = Color(0xFFFF8A80),
    val injured: Color = Color(0xFFFFAB91),
    val unknown: Color = Color(0xFFB9C7D6),
    val onDevice: Color = Color(0xFF7EE2A8),
    val cloud: Color = Color(0xFF8FD3FF),
    val offline: Color = Color(0xFFFFD480),
)

val LocalIrisStatusColors = staticCompositionLocalOf { IrisStatusColors() }

private val IrisTypography = Typography().let { base ->
    base.copy(
        bodyLarge = base.bodyLarge.copy(fontSize = 18.sp, lineHeight = 26.sp),
        bodyMedium = base.bodyMedium.copy(fontSize = 16.sp, lineHeight = 23.sp),
        titleLarge = base.titleLarge.copy(fontWeight = FontWeight.SemiBold),
        labelLarge = base.labelLarge.copy(fontSize = 16.sp, fontWeight = FontWeight.SemiBold),
    )
}

/** Monospace style for status codes so people can read them back over the phone. */
val CodeTextStyle = TextStyle(
    fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace,
    fontSize = 17.sp,
    letterSpacing = 0.5.sp,
)

@Composable
fun IrisTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = IrisDark, typography = IrisTypography, content = content)
}

package ru.okiok.mobile.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val LightColors = lightColorScheme(
    primary = Blue500,
    onPrimary = Color.White,
    primaryContainer = Blue100,
    onPrimaryContainer = Blue600,
    secondary = Coral500,
    onSecondary = Color.White,
    secondaryContainer = Coral100,
    background = Bg,
    onBackground = Ink900,
    surface = CardBg,
    onSurface = Ink900,
    surfaceVariant = Color(0xFFF0F3F8),
    onSurfaceVariant = Ink700,
    outline = Line,
    error = Danger,
    onError = Color.White,
)

@Composable
fun OkiOkTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = LightColors,
        typography = AppTypography,
        content = content,
    )
}

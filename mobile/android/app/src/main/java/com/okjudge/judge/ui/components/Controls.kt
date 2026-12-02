package com.okjudge.judge.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.okjudge.judge.i18n.LocalLang
import com.okjudge.judge.ui.theme.JudgeShapes
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette

/** The ink pill CTA ("Get the verdict"). */
@Composable
fun PrimaryButton(text: String, enabled: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, working: Boolean = false) {
    val bg = if (enabled) Palette.ink else Palette.ink.copy(alpha = 0.35f)
    Box(
        modifier
            .defaultMinSize(minHeight = 54.dp)
            .then(if (enabled) Modifier.warmShadow(6.dp, JudgeShapes.chip) else Modifier)
            .clip(JudgeShapes.chip)
            .background(bg)
            .semantics { role = Role.Button }
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (working) CircularProgressIndicator(Modifier.size(16.dp), color = Palette.paper, strokeWidth = 2.dp)
            Text(text, style = JudgeType.button, textAlign = TextAlign.Center)
        }
    }
}

/** The small outlined pill buttons of the card (share, copy link). */
@Composable
fun GhostButton(text: String, icon: ImageVector?, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    Row(
        modifier
            .alpha(if (enabled) 1f else 0.4f)
            .defaultMinSize(minHeight = 44.dp)
            .clip(JudgeShapes.chip)
            .border(BorderStroke(1.dp, Palette.line2), JudgeShapes.chip)
            .background(Palette.paper)
            .semantics {
                role = Role.Button
                if (!enabled) disabled()
            }
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp, Alignment.CenterHorizontally),
    ) {
        if (icon != null) Image(icon, contentDescription = null, modifier = Modifier.size(15.dp))
        Text(text, style = JudgeType.chip.copy(color = Palette.ink))
    }
}

/** A terracotta text action ("Judge another"). */
@Composable
fun TextAction(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, color: Color = Palette.terraInk, enabled: Boolean = true, flush: Boolean = false) {
    Box(
        modifier
            .defaultMinSize(minHeight = 44.dp)
            .clip(JudgeShapes.chip)
            .semantics { role = Role.Button }
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = if (flush) 0.dp else 10.dp, vertical = 9.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, style = JudgeType.chip.copy(color = if (enabled) color else color.copy(alpha = 0.4f)))
    }
}

/** Uppercase micro kicker ("THE CRUX"). */
@Composable
fun Kicker(text: String, modifier: Modifier = Modifier, color: Color = Palette.muted, textAlign: TextAlign? = null) {
    Text(text.uppercaseForUi(), style = JudgeType.micro.copy(color = color), modifier = modifier, textAlign = textAlign)
}

@Composable
fun TintedIcon(icon: ImageVector, size: Int, modifier: Modifier = Modifier, tint: Color? = null) {
    val filter = remember(tint) { tint?.let { ColorFilter.tint(it) } }
    Image(icon, contentDescription = null, modifier = modifier.size(size.dp), colorFilter = filter)
}

/** A paper card with the warm shadow. */
@Composable
fun PaperCard(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(
        modifier
            .fillMaxWidth()
            .warmShadow(CardElevation, JudgeShapes.verdict)
            .clip(JudgeShapes.verdict)
            .background(Palette.paper)
            .border(BorderStroke(1.dp, Palette.line), JudgeShapes.verdict),
    ) { content() }
}

/**
 * Uppercases with the UI language's rules, as CSS `text-transform` does under
 * `<html lang>`: Turkish maps "i" to "İ", which `uppercase()` (Locale.ROOT) does not.
 */
@Composable
fun String.uppercaseForUi(): String = uppercase(LocalLang.current.locale)

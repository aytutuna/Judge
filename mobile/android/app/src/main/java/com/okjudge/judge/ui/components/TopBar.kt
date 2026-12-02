package com.okjudge.judge.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette

/**
 * The back button row; nothing at all without [onBack]. `backLabel` names
 * where back goes, for screen readers; `backText` writes it next to the
 * arrow as well.
 */
@Composable
fun TopBar(
    onBack: (() -> Unit)?,
    modifier: Modifier = Modifier,
    backLabel: String? = null,
    backText: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    title: String? = null,
) {
    if (onBack == null) return
    val s = LocalStrings.current
    if (title != null) {
        TitledBar(onBack, title, modifier, backLabel ?: s.appCancel, trailing)
        return
    }
    Row(
        modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // The back side takes whatever the trailing actions leave, so they always sit at the end.
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (backText != null) {
                Row(
                    Modifier
                        .heightIn(min = 44.dp)
                        .clip(CircleShape)
                        .semantics(mergeDescendants = true) { role = Role.Button }
                        .clickable(onClick = onBack)
                        .padding(start = 8.dp, end = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    TintedIcon(rememberIcon(Palette.ink) { JudgeIcons.back(it) }, 18)
                    Text(
                        backText,
                        style = JudgeType.slotTitle.copy(fontSize = 15.sp),
                        modifier = Modifier.weight(1f, fill = false),
                    )
                }
            } else {
                Box(
                    Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .semantics {
                            role = Role.Button
                            contentDescription = backLabel ?: s.appCancel
                        }
                        .clickable(onClick = onBack),
                    contentAlignment = Alignment.Center,
                ) {
                    TintedIcon(rememberIcon(Palette.ink) { JudgeIcons.back(it) }, 20)
                }
            }
        }
        if (trailing != null) {
            Box(Modifier.padding(start = 8.dp), contentAlignment = Alignment.CenterEnd) { trailing() }
        }
    }
}

/** A round bordered button of the bar, as the iPhone draws its plates. */
@Composable
fun PlateButton(description: String, onClick: () -> Unit, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val dark = Palette.paper.luminance() < 0.5f
    Box(
        modifier
            .size(44.dp)
            .clip(CircleShape)
            .background(if (dark) Palette.ink.copy(alpha = 0.12f).compositeOver(Palette.paper) else Palette.paper)
            .then(if (dark) Modifier else Modifier.border(1.dp, Palette.line2, CircleShape))
            .semantics {
                role = Role.Button
                contentDescription = description
            }
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
        content = { content() },
    )
}

/** The iPhone navigation bar: a round bordered back button, the title centred. */
@Composable
private fun TitledBar(onBack: () -> Unit, title: String, modifier: Modifier, backLabel: String, trailing: (@Composable () -> Unit)?) {
    Box(modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 16.dp)) {
        PlateButton(backLabel, onBack, Modifier.align(Alignment.CenterStart)) {
            TintedIcon(rememberIcon(Palette.ink) { JudgeIcons.back(it) }, 20)
        }
        if (title.isNotEmpty()) {
            Text(
                title,
                style = JudgeType.bodyStrong,
                modifier = Modifier.align(Alignment.Center).padding(horizontal = 56.dp).semantics { heading() },
            )
        }
        if (trailing != null) Box(Modifier.align(Alignment.CenterEnd)) { trailing() }
    }
}

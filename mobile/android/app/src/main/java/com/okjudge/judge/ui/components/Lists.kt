package com.okjudge.judge.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette

/** Page inset of the grouped lists on the iPhone; text inside a card sits CardInset further in. */
val ListInset: Dp = 16.dp
val CardInset: Dp = 20.dp

class ListScope {
    internal class Entry(val modifier: Modifier, val onClick: (() -> Unit)?, val enabled: Boolean, val pad: Dp, val content: @Composable ColumnScope.() -> Unit)

    internal val rows = mutableListOf<Entry>()

    /** [pad] is smaller for rows of switches, whose 48dp touch box already gives them height. */
    fun row(pad: Dp = 14.dp, content: @Composable ColumnScope.() -> Unit) {
        rows += Entry(Modifier, null, true, pad, content)
    }

    /** A whole row that is one touch target, with its own content (a label and a chevron). */
    fun tap(onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, content: @Composable ColumnScope.() -> Unit) {
        rows += Entry(modifier, onClick, enabled, 14.dp, content)
    }

    /** A text action that is the whole row's touch target, as the iPhone's row buttons. */
    fun action(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, danger: Boolean = false, enabled: Boolean = true, color: Color? = null, busy: Boolean = false) {
        rows += Entry(modifier, onClick, enabled, 14.dp) {
            val color = color ?: if (danger) Palette.danger else Palette.terraInk
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(text, style = JudgeType.body.copy(color = if (enabled) color else color.copy(alpha = 0.4f)), modifier = Modifier.weight(1f))
                if (busy) CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 2.dp, color = Palette.muted)
            }
        }
    }
}

/**
 * A list section as the iPhone draws it: a micro caps header (with an optional muted lead
 * under it), rows on the page with hairlines between them, and an optional muted footer.
 */
@Composable
fun ListSection(
    modifier: Modifier = Modifier,
    header: String? = null,
    lead: String? = null,
    headerModifier: Modifier = Modifier,
    footer: String? = null,
    footerModifier: Modifier = Modifier,
    footerColor: Color = Color.Unspecified,
    content: ListScope.() -> Unit,
) {
    val rows = ListScope().apply(content).rows
    Column(modifier.fillMaxWidth()) {
        if (header != null) {
            Kicker(header, headerModifier.padding(start = CardInset, end = CardInset, bottom = if (lead != null) 6.dp else 10.dp).semantics { heading() })
        }
        if (lead != null) Text(lead, style = JudgeType.footnote, modifier = Modifier.padding(start = CardInset, end = CardInset, bottom = 10.dp))
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(Palette.paper).padding(horizontal = CardInset)) {
            rows.forEachIndexed { i, row ->
                if (i > 0) HorizontalDivider(color = Palette.line)
                val click = row.onClick
                Box(
                    row.modifier
                        .fillMaxWidth()
                        .heightIn(min = 52.dp)
                        .then(if (click != null) Modifier.semantics { role = Role.Button }.clickable(enabled = row.enabled, onClick = click) else Modifier)
                        .padding(vertical = row.pad),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    Column(Modifier.fillMaxWidth()) { row.content(this) }
                }
            }
        }
        if (footer != null) Text(footer, style = JudgeType.footnote.copy(color = footerColor.takeOrElse { Palette.muted }), modifier = footerModifier.padding(start = CardInset, end = CardInset, top = 8.dp))
    }
}

/** The "..." menu of a row: a muted three-dot button that opens the menu items. */
@Composable
fun OverflowMenu(label: String, modifier: Modifier = Modifier, items: @Composable (close: () -> Unit) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        val dot = Palette.muted
        Box(
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .semantics {
                    role = Role.Button
                    contentDescription = label
                }
                .clickable { open = true },
            contentAlignment = Alignment.Center,
        ) {
            Canvas(Modifier.size(20.dp)) {
                val r = 1.8.dp.toPx()
                val y = size.height / 2
                listOf(3.dp.toPx(), size.width / 2, size.width - 3.dp.toPx()).forEach { x -> drawCircle(dot, r, Offset(x, y)) }
            }
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = Palette.paper) {
            items { open = false }
        }
    }
}

/** A row of ghost pills with an optional trailing slot pushed to the end. */
@Composable
fun PillRow(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    androidx.compose.foundation.layout.Row(
        modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) { content() }
}

/** A label with the iPhone's disclosure chevron at the end, optionally led by an icon. */
@Composable
fun NavLabel(text: String, modifier: Modifier = Modifier, color: Color = Palette.ink, icon: ImageVector? = null, external: Boolean = false) {
    androidx.compose.foundation.layout.Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) {
            TintedIcon(icon, 18)
            androidx.compose.foundation.layout.Spacer(Modifier.size(14.dp))
        }
        Text(text, style = JudgeType.body.copy(color = color), modifier = Modifier.weight(1f))
        if (external) {
            TintedIcon(rememberIcon(Palette.muted) { JudgeIcons.external(it) }, 14)
        } else {
            TintedIcon(rememberIcon(Palette.muted) { JudgeIcons.chevron(it) }, 14)
        }
    }
}

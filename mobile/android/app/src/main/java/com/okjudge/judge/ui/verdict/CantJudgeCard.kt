package com.okjudge.judge.ui.verdict

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.okjudge.judge.core.display.CantJudge
import com.okjudge.judge.core.display.HELPLINE_URL
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.ui.components.GhostButton
import com.okjudge.judge.ui.openLink
import com.okjudge.judge.ui.theme.JudgeShapes
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette

object CantJudgeTags {
    const val CARD = "cantJudge.card"
    const val HELP = "cantJudge.help"
}

/** What the judges could not rule on and why; the support card also points to a helpline. */
@Composable
fun CantJudgeCard(kind: CantJudge, modifier: Modifier = Modifier) {
    val s = LocalStrings.current
    val context = LocalContext.current
    val (headline, body) = when (kind) {
        CantJudge.NOT_ARGUMENT -> s.cantJudgeNotArgumentHeadline to s.cantJudgeNotArgumentBody
        CantJudge.REFUSED -> s.cantJudgeRefusedHeadline to s.cantJudgeRefusedBody
        CantJudge.SUPPORT -> s.cantJudgeSupportHeadline to s.cantJudgeSupportBody
    }
    Column(
        modifier
            .fillMaxWidth()
            .clip(JudgeShapes.field)
            .background(Palette.terraTint)
            .border(1.dp, Palette.terra.copy(alpha = 0.4f), JudgeShapes.field)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag(CantJudgeTags.CARD)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(headline, style = JudgeType.sectionTitle, modifier = Modifier.semantics { heading() })
        Text(body, style = JudgeType.body.copy(color = Palette.ink2))
        if (kind == CantJudge.SUPPORT) {
            GhostButton(s.cantJudgeSupportAction, null, { openLink(context, HELPLINE_URL) }, Modifier.testTag(CantJudgeTags.HELP))
        }
    }
}

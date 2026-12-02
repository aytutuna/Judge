package com.okjudge.judge.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/**
 * The web card's inline SVG icons, built from the same path data. Stroke
 * icons use `currentColor` on the web; here the colour is passed in.
 */
object JudgeIcons {
    private class P(val d: String, val fill: Color? = null, val stroke: Color? = null, val width: Float = 0f)

    private fun icon(name: String, view: Float, vararg paths: P): ImageVector =
        ImageVector.Builder(name, view.dp, view.dp, view, view).apply {
            for (p in paths) {
                addPath(
                    pathData = addPathNodes(p.d),
                    fill = p.fill?.let { SolidColor(it) },
                    stroke = p.stroke?.let { SolidColor(it) },
                    strokeLineWidth = p.width,
                    strokeLineCap = StrokeCap.Round,
                    strokeLineJoin = StrokeJoin.Round,
                )
            }
        }.build()

    fun check(color: Color, width: Float = 2.2f) =
        icon("check", 16f, P("M3.5 8.4 6.6 11.4 12.6 4.9", stroke = color, width = width))

    fun levelBeam(color: Color = Color.White) = icon(
        "level", 16f,
        P("M2.5 6.5h11", stroke = color, width = 2f),
        P("M8 6.5 5.6 12.5h4.8z", fill = color),
    )

    fun shield(color: Color) =
        icon("shield", 16f, P("M8 1.8 13 3.6v4c0 3-2.2 5.4-5 6.6-2.8-1.2-5-3.6-5-6.6v-4z", stroke = color, width = 1.5f))

    fun alert(color: Color) = icon(
        "alert", 16f,
        P("M8 2 14.5 13.5h-13z", stroke = color, width = 1.5f),
        P("M8 6.5v3.2", stroke = color, width = 1.5f),
        P("M7.1 11.6a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0 -1.8 0", fill = color),
    )

    fun share(color: Color) = icon(
        "share", 16f,
        P(
            "M8 10V2.5M5 5.2 8 2.2l3 3M4 8H3.5A1.5 1.5 0 0 0 2 9.5v3A1.5 1.5 0 0 0 3.5 14h9a1.5 1.5 0 0 0 1.5-1.5v-3A1.5 1.5 0 0 0 12.5 8H12",
            stroke = color, width = 1.5f,
        ),
    )

    fun link(color: Color) = icon(
        "link", 16f,
        P(
            "M5.85 10.45 10.15 5.55M6.7 3.45l1.56-1.56a3.25 3.25 0 0 1 4.55 4.55L11.25 8M9.3 12.55l-1.56 1.56a3.25 3.25 0 0 1-4.55-4.55L4.75 8",
            stroke = color, width = 1.6f,
        ),
    )

    fun factCheck(color: Color) = icon("factCheck", 10f, P("M2 5.3 4.1 7.3 8 2.9", stroke = color, width = 1.6f))

    fun close(color: Color) = icon("close", 16f, P("M4 4l8 8M12 4l-8 8", stroke = color, width = 1.6f))

    fun paperclip(color: Color) = icon(
        "paperclip", 16f,
        P("M12.5 7.5 7.8 12.2a2.8 2.8 0 0 1-4-4l5-5a1.9 1.9 0 0 1 2.7 2.7l-5 5a.9.9 0 0 1-1.3-1.3L9.3 5.5", stroke = color, width = 1.4f),
    )

    fun search(color: Color) = icon("search", 16f, P("M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM10.4 10.4 13.5 13.5", stroke = color, width = 1.6f))

    fun compose(color: Color) = icon(
        "compose", 16f,
        P("M7 3.5H3.5A1.5 1.5 0 0 0 2 5v7.5A1.5 1.5 0 0 0 3.5 14H11a1.5 1.5 0 0 0 1.5-1.5V9M13.4 2.1a1.3 1.3 0 0 1 1.8 1.8L8.5 10.6 6 11l.4-2.5Z", stroke = color, width = 1.4f),
    )

    fun checkCircle(color: Color, mark: Color) = icon(
        "checkCircle", 16f,
        P("M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1Z", fill = color),
        P("M4.9 8.3 7.1 10.4 11.2 5.9", stroke = mark, width = 1.6f),
    )

    fun alertCircle(color: Color, mark: Color) = icon(
        "alertCircle", 16f,
        P("M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1Z", fill = color),
        P("M8 4.6v4", stroke = mark, width = 1.7f),
        P("M7.1 11.1a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0 -1.8 0", fill = mark),
    )

    fun plus(color: Color) = icon("plus", 16f, P("M8 3v10M3 8h10", stroke = color, width = 1.6f))

    fun shuffle(color: Color) = icon(
        "shuffle", 16f,
        P("M2 4.5h2.2c3.2 0 4 7 7.2 7H14M2 11.5h2.2c1 0 1.8-.8 2.4-1.8M9 5.8c.6-.8 1.2-1.3 2.4-1.3H14M12.3 2.8 14 4.5l-1.7 1.7M12.3 9.8 14 11.5l-1.7 1.7", stroke = color, width = 1.5f),
    )

    fun menu(color: Color) = icon("menu", 16f, P("M2.5 4h11M2.5 8h11M2.5 12h11", stroke = color, width = 1.6f))

    fun gamepad(color: Color) = icon(
        "gamepad", 24f,
        P(
            "M7.5 7h9a4.5 4.5 0 0 1 4.4 5.4l-.6 3A2.8 2.8 0 0 1 15.5 16.7l-.7-1.2H9.2l-.7 1.2a2.8 2.8 0 0 1-4.8-1.3l-.6-3A4.5 4.5 0 0 1 7.5 7ZM8 10v3M6.5 11.5h3M15.5 10.5h.01M17.5 12.5h.01",
            stroke = color, width = 1.8f,
        ),
    )

    fun person(color: Color) = icon(
        "person", 24f,
        P("M12 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4 21c0-4.4 3.6-7 8-7s8 2.6 8 7Z", fill = color),
    )

    fun settings(color: Color) = icon(
        "settings", 24f,
        P("M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z", stroke = color, width = 1.8f),
        P(
            "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1Z",
            stroke = color, width = 1.8f,
        ),
    )

    fun trash(color: Color) = icon(
        "trash", 16f,
        P("M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5", stroke = color, width = 1.4f),
    )

    fun back(color: Color) = icon("back", 16f, P("M10 3 5 8l5 5", stroke = color, width = 1.8f))

    fun chevron(color: Color) = icon("chevron", 16f, P("M6 3l5 5-5 5", stroke = color, width = 1.8f))

    fun caret(color: Color) = icon("caret", 12f, P("M3 4.5 6 7.5l3-3", stroke = color, width = 1.6f))

    fun arrow(color: Color) = icon("arrow", 20f, P("M4 10h12M10.5 4.5 16 10l-5.5 5.5", stroke = color, width = 2f))

    /** Premium's four-point spark (PremiumSpark). */
    fun spark(color: Color) = icon("spark", 12f, P("M6 0.8 7.3 4.7 11.2 6 7.3 7.3 6 11.2 4.7 7.3 0.8 6 4.7 4.7z", fill = color))

    fun image(color: Color) = icon(
        "image", 20f,
        P("M5 3.5h10a2.5 2.5 0 0 1 2.5 2.5v8a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 14V6A2.5 2.5 0 0 1 5 3.5z", stroke = color, width = 1.5f),
        P("M5.6 8a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0", fill = color),
        P("m3.5 14.5 4.2-4 3 2.6 2.4-2 3.4 3.4", stroke = color, width = 1.5f),
    )

    /** Fact-check status glyphs (StatusGlyph in components/FactCheckList.tsx). */
    fun factStatus(status: String, color: Color): ImageVector? = when (status) {
        "supported" -> icon("supported", 12f, P("M2.5 6.3 5 8.6 9.6 3.6", stroke = color, width = 1.7f))
        "refuted" -> icon("refuted", 12f, P("M3.3 3.3l5.4 5.4M8.7 3.3 3.3 8.7", stroke = color, width = 1.7f))
        "mixed" -> icon("mixed", 12f, P("M2.8 6h6.4", stroke = color, width = 1.7f))
        "unverified" -> icon(
            "unverified", 12f,
            P("M4.4 4.4a1.7 1.7 0 1 1 2.4 1.5c-.5.3-.8.6-.8 1.2", stroke = color, width = 1.7f),
            P("M5.2 9.2a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0", fill = color),
        )
        else -> null
    }

    /** Appeal outcome glyphs (OutcomeGlyph in components/case/AppealOutcome.tsx). */
    fun appealOutcome(outcome: String, color: Color): ImageVector? = when (outcome) {
        "upheld" -> icon("upheld", 12f, P("M2.5 4.6h7M2.5 7.4h7", stroke = color, width = 1.7f))
        "overturned" -> icon("overturned", 12f, P("M2.5 4.5h6.5l-2-2M9.5 7.5H3l2 2", stroke = color, width = 1.7f))
        "changed" -> icon("changed", 12f, P("M2.5 6h7M6.5 3l3 3-3 3", stroke = color, width = 1.7f))
        else -> null
    }

    /** The decisive dispute's bolt (DecisiveGlyph). */
    fun bolt(color: Color) = icon("bolt", 12f, P("M6.6 1 2.5 7h3L5 11l4.5-6.2h-3z", fill = color))

    /** Thumb up; the down thumb is this one turned over. */
    fun thumb(color: Color, filled: Boolean) = icon(
        "thumb", 16f,
        P(
            "M2.5 7.2h2.3v6.3H2.5zM4.8 7.6 7.4 2.6c1 0 1.8.9 1.6 1.9L8.6 6.7h3.9a1.3 1.3 0 0 1 1.3 1.6l-1 4a1.3 1.3 0 0 1-1.3 1H4.8",
            fill = if (filled) color else null, stroke = color, width = 1.4f,
        ),
    )

    fun card(color: Color) = icon("card", 16f, P("M2.5 4h11a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM1.5 7h13", stroke = color, width = 1.4f))

    fun bars(color: Color) = icon("bars", 16f, P("M3.5 13V8.5M8 13V3.5M12.5 13V6.5", stroke = color, width = 1.8f))

    fun calendar(color: Color) = icon("calendar", 16f, P("M2.5 4h11a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM1.5 7.5h13M5 2v3M11 2v3", stroke = color, width = 1.4f))

    fun external(color: Color) = icon("external", 10f, P("M4 2h4v4M8 2 3 7", stroke = color, width = 1.4f))
}

/** An icon built once per colour, so a theme change rebuilds it. */
@Composable
fun rememberIcon(color: Color, build: (Color) -> ImageVector): ImageVector = remember(color) { build(color) }

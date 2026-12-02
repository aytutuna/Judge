package com.okjudge.judge.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.okjudge.judge.ui.theme.JudgeShapes
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette

/** A labelled text box in the look of the answer screen's name field. */
@Composable
fun LabeledField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String? = null,
    hint: String? = null,
    singleLine: Boolean = true,
    minHeight: Int = 0,
    enabled: Boolean = true,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    tag: String? = null,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, style = JudgeType.slotTitle)
        Box(
            Modifier
                .fillMaxWidth()
                .clip(JudgeShapes.field)
                .background(Palette.ivory)
                .border(1.dp, Palette.line2, JudgeShapes.field)
                .padding(horizontal = 14.dp, vertical = 12.dp),
        ) {
            BasicTextField(
                value = value,
                onValueChange = onChange,
                readOnly = !enabled,
                singleLine = singleLine,
                textStyle = JudgeType.body,
                cursorBrush = SolidColor(Palette.terraInk),
                keyboardOptions = keyboardOptions,
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = minHeight.dp)
                    .semantics { contentDescription = label }
                    .then(if (tag != null) Modifier.testTag(tag) else Modifier),
                decorationBox = { inner ->
                    if (value.isEmpty() && placeholder != null) Text(placeholder, style = JudgeType.body.copy(color = Palette.placeholder))
                    inner()
                },
            )
        }
        if (hint != null) Text(hint, style = JudgeType.footnote)
    }
}

/** A dialog in the look of the app's alerts, for content with a text box in it. */
@Composable
fun SheetDialog(onDismiss: () -> Unit, content: @Composable () -> Unit) {
    Dialog(onDismissRequest = onDismiss) {
        Surface(shape = RoundedCornerShape(28.dp), color = Palette.paper) {
            Box(Modifier.padding(24.dp)) { content() }
        }
    }
}

/** The iPhone form field: a micro caps label over a filled, borderless box, the hint under it. */
@Composable
fun FormField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String? = null,
    hint: String? = null,
    enabled: Boolean = true,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    tag: String? = null,
    singleLine: Boolean = true,
    minHeight: Int = 0,
    hintAtEnd: Boolean = false,
    dimmed: Boolean = false,
    trailing: (@Composable () -> Unit)? = null,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Kicker(label)
        androidx.compose.foundation.layout.Row(
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
        ) {
            Box(
                Modifier
                    .weight(1f)
                    .alpha(if (dimmed) 0.5f else 1f)
                    .clip(JudgeShapes.field)
                    .background(Palette.well)
                    .padding(12.dp),
            ) {
                BasicTextField(
                    value = value,
                    onValueChange = onChange,
                    readOnly = !enabled,
                    singleLine = singleLine,
                    textStyle = JudgeType.body,
                    cursorBrush = SolidColor(Palette.terraInk),
                    keyboardOptions = keyboardOptions,
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = minHeight.dp)
                        .semantics { contentDescription = label }
                        .then(if (tag != null) Modifier.testTag(tag) else Modifier),
                    decorationBox = { inner ->
                        // The iPhone's system placeholder is a light grey, lighter than this app's own.
                        if (value.isEmpty() && placeholder != null) Text(placeholder, style = JudgeType.body.copy(color = Palette.ink.copy(alpha = 0.3f)))
                        inner()
                    },
                )
            }
            trailing?.invoke()
        }
        if (hint != null) Text(hint, style = JudgeType.footnote, textAlign = if (hintAtEnd) androidx.compose.ui.text.style.TextAlign.End else null, modifier = Modifier.fillMaxWidth())
    }
}

/** A sheet's navigation bar: the title centred, Close at the end. */
@Composable
fun SheetHeader(title: String, closeText: String, onClose: () -> Unit, closeTag: String? = null) {
    Box(Modifier.fillMaxWidth().heightIn(min = 44.dp)) {
        Text(
            title,
            style = JudgeType.bodyStrong,
            modifier = Modifier.align(androidx.compose.ui.Alignment.Center).padding(horizontal = 64.dp).semantics { heading() },
        )
        TextAction(
            closeText, onClose,
            Modifier.align(androidx.compose.ui.Alignment.CenterEnd).then(if (closeTag != null) Modifier.testTag(closeTag) else Modifier),
            color = Palette.terraInk,
        )
    }
}

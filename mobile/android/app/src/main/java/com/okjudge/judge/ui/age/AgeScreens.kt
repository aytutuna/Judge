package com.okjudge.judge.ui.age

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.RadioButton
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import com.okjudge.judge.ui.signin.Field
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import com.okjudge.judge.ui.components.rememberIcon
import com.okjudge.judge.ui.components.TintedIcon
import com.okjudge.judge.ui.components.JudgeIcons
import androidx.compose.material3.IconButton
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DatePickerState
import androidx.compose.material3.DisplayMode
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import com.okjudge.judge.ui.theme.cappedScale
import com.okjudge.judge.ui.components.CardElevation
import com.okjudge.judge.ui.components.GhostButton
import com.okjudge.judge.ui.components.warmShadow
import android.content.res.Configuration
import com.okjudge.judge.core.auth.AgeCheck
import com.okjudge.judge.core.display.Errors
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.AgeHint
import com.okjudge.judge.core.model.ParentView
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.i18n.LocalLang
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.ui.components.PrimaryButton
import com.okjudge.judge.ui.components.TextAction
import com.okjudge.judge.ui.theme.JudgeShapes
import com.okjudge.judge.ui.settings.DeleteAccountDialog
import com.okjudge.judge.ui.settings.DeleteUi
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

object AgeTags {
    const val PICKER = "age.picker"
    const val CALENDAR = "age.calendar"
    const val CONTINUE = "age.continue"
    const val DATE = "age.date"
    const val CONFIRM = "age.confirm"
    const val CONFIRM_TEXT = "age.confirmText"
    const val CONFIRM_YES = "age.confirmYes"
    const val CHANGE = "age.change"
    const val BLOCKED = "age.blocked"
    const val APPROVAL = "age.approval"
    const val CHECK_AGAIN = "age.checkAgain"
    const val SIGN_OUT = "age.signOut"
    const val DELETE = "age.delete"
    const val ERROR = "age.error"
    const val COUNTRY = "age.country"
    const val COUNTRY_LIST = "age.countryList"
    const val QUEBEC_YES = "age.quebecYes"
    const val QUEBEC_NO = "age.quebecNo"
    const val REGION = "age.region"
    const val PARENT = "age.parent"
    const val PARENT_WAIT = "age.parentWait"
    const val PARENT_EMAIL = "age.parentEmail"
    const val PARENT_SEND = "age.parentSend"
    const val PARENT_RESEND = "age.parentResend"
    const val PARENT_CHANGE = "age.parentChange"
    const val PARENT_CANCEL = "age.parentCancel"
    const val PARENT_RELOAD = "age.parentReload"
    const val PARENT_DECLINED = "age.parentDeclined"
    const val PARENT_REVOKED = "age.parentRevoked"
}

/** Material's own picker texts and date format follow the system locale; this makes them follow the app's language. */
@Composable
private fun InAppLanguage(lang: AppLang, content: @Composable () -> Unit) {
    val base = LocalContext.current
    val config = remember(base, lang) { Configuration(base.resources.configuration).apply { setLocale(lang.locale) } }
    val context = remember(base, config) { base.createConfigurationContext(config) }
    CompositionLocalProvider(LocalContext provides context, LocalConfiguration provides config, content = content)
}

private fun LocalDate.utcMillis(): Long = atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()

private fun Long.utcDate(): LocalDate = Instant.ofEpochMilli(this).atOffset(ZoneOffset.UTC).toLocalDate()

/**
 * Over the whole app while the account has no date of birth: the picker, then
 * for an under-13 date one confirm step before anything is sent. The picked
 * date and the step live in saved state, so rotation and a killed process
 * keep them. The only ways past it are a date, signing out or deleting the account.
 */
@Composable
fun AgeDateScreen(
    busy: Boolean,
    failed: Boolean,
    /** The date, then the country (only asked of 13 to 15) and the Quebec answer (only 13 in Canada). */
    onSubmit: (LocalDate, String?, Boolean?) -> Unit,
    onSignOut: () -> Unit,
    onDelete: (String?) -> Unit,
    delete: DeleteUi = DeleteUi(),
    /** The person went back to the picker or is about to confirm: the last failure no longer applies. */
    onEdit: () -> Unit = {},
    /** The server's guess from the request's IP, the first value of the questions. */
    hint: AgeHint? = null,
    nowMillis: () -> Long = System::currentTimeMillis,
) {
    // The input pattern, the first weekday and Material's texts come from the app's language, not the phone's.
    InAppLanguage(LocalLang.current) {
        AgeDateBody(busy, failed, onSubmit, onSignOut, onDelete, delete, onEdit, hint, nowMillis)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AgeDateBody(
    busy: Boolean,
    failed: Boolean,
    onSubmit: (LocalDate, String?, Boolean?) -> Unit,
    onSignOut: () -> Unit,
    onDelete: (String?) -> Unit,
    delete: DeleteUi,
    onEdit: () -> Unit,
    hint: AgeHint?,
    nowMillis: () -> Long,
) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    val latest = remember { AgeCheck.latestDate(nowMillis()) }
    // Typing a birth year is quicker than paging back through months; the calendar stays one tap away on the toggle.
    // The state is built with the app's locale (Material would take the phone's), so its Saver is not usable:
    // the picked day, the shown month and the mode are kept by hand across recreation.
    var savedMillis by rememberSaveable { mutableStateOf<Long?>(null) }
    var savedMonth by rememberSaveable { mutableStateOf<Long?>(null) }
    var savedCalendar by rememberSaveable { mutableStateOf(false) }
    val picker = remember(lang) {
        DatePickerState(
            locale = lang.locale,
            initialSelectedDateMillis = savedMillis,
            initialDisplayedMonthMillis = savedMonth ?: savedMillis,
            yearRange = 1900..latest.year,
            initialDisplayMode = if (savedCalendar) DisplayMode.Picker else DisplayMode.Input,
            selectableDates = object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long) = utcTimeMillis <= latest.utcMillis()
                override fun isSelectableYear(year: Int) = year <= latest.year
            },
        )
    }
    LaunchedEffect(picker) {
        snapshotFlow { Triple(picker.selectedDateMillis, picker.displayedMonthMillis, picker.displayMode == DisplayMode.Picker) }
            .collect { (day, month, calendar) ->
                savedMillis = day
                savedMonth = month
                savedCalendar = calendar
            }
    }
    var confirming by rememberSaveable { mutableStateOf(false) }
    var country by rememberSaveable { mutableStateOf<String?>(null) }
    var quebec by rememberSaveable { mutableStateOf<Boolean?>(null) }
    // The guess fills in only what the person has not answered yet.
    LaunchedEffect(hint) {
        val guess = hint?.country ?: return@LaunchedEffect
        if (country == null) {
            country = guess
            if (guess == "CA") quebec = hint.quebec
        }
    }
    val date = picker.selectedDateMillis?.utcDate()
    val asksCountry = date != null && AgeCheck.asksCountry(date, nowMillis())
    val asksQuebec = date != null && AgeCheck.asksQuebec(date, country, nowMillis())
    val answered = (!asksCountry || country != null) && (!asksQuebec || quebec != null)
    fun send(picked: LocalDate) =
        onSubmit(picked, country.takeIf { asksCountry }, quebec.takeIf { asksQuebec })
    val asking = confirming && date != null
    val focus = remember { FocusRequester() }
    LaunchedEffect(asking) { if (asking) focus.requestFocus() }

    Cover(Modifier.testTag(if (asking) AgeTags.CONFIRM else AgeTags.DATE)) {
        if (asking && date != null) {
            Text(s.ageTitle, style = JudgeType.display1.cappedScale(), modifier = Modifier.semantics { heading() })
            val written = DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG).withLocale(lang.locale).format(date)
            CardColumn {
                Text(
                    s.ageConfirmDate(written),
                    style = JudgeType.lead,
                    modifier = Modifier
                        .focusRequester(focus)
                        .focusable()
                        .semantics { liveRegion = LiveRegionMode.Polite }
                        .testTag(AgeTags.CONFIRM_TEXT),
                )
                if (failed) ErrorNote(s.ageFailed)
                PrimaryButton(
                    text = s.ageConfirmYes,
                    enabled = !busy,
                    onClick = { send(date) },
                    modifier = Modifier.fillMaxWidth().testTag(AgeTags.CONFIRM_YES),
                )
                TextAction(
                    s.ageChange,
                    onClick = { onEdit(); confirming = false },
                    enabled = !busy,
                    modifier = Modifier.align(Alignment.CenterHorizontally).testTag(AgeTags.CHANGE),
                )
            }
        } else {
            AgeHeader(s.ageTitle, s.ageLead)
            CardColumn {
                // Material's own date field; the calendar beside it opens the system picker.
                Row(verticalAlignment = Alignment.Top) {
                    DatePicker(
                        state = picker,
                        title = null,
                        headline = null,
                        showModeToggle = false,
                        modifier = Modifier.weight(1f).semantics { contentDescription = s.ageTitle }.testTag(AgeTags.PICKER),
                        colors = DatePickerDefaults.colors(containerColor = Palette.paper),
                    )
                    IconButton(
                        onClick = {
                            picker.displayMode = if (picker.displayMode == DisplayMode.Picker) DisplayMode.Input else DisplayMode.Picker
                        },
                        modifier = Modifier.testTag(AgeTags.CALENDAR),
                    ) {
                        TintedIcon(rememberIcon(Palette.terraInk) { JudgeIcons.calendar(it) }, 20)
                    }
                }
                if (asksCountry) {
                    Text(s.ageWhere, style = JudgeType.slotTitle, modifier = Modifier.semantics { heading() })
                    Text(s.ageWhereWhy, style = JudgeType.body.copy(color = Palette.ink2))
                    CountryField(country, enabled = !busy, onPick = { country = it; if (it != "CA") quebec = null })
                }
                if (asksQuebec) {
                    Text(s.ageQuebec, style = JudgeType.slotTitle, modifier = Modifier.semantics { heading() })
                    Choice(s.ageYes, quebec == true, !busy, { quebec = true }, AgeTags.QUEBEC_YES)
                    Choice(s.ageNo, quebec == false, !busy, { quebec = false }, AgeTags.QUEBEC_NO)
                }
                if (failed) ErrorNote(s.ageFailed)
                PrimaryButton(
                    text = s.ageContinue,
                    enabled = date != null && answered && !busy,
                    onClick = {
                        val picked = date ?: return@PrimaryButton
                        if (AgeCheck.underThirteen(picked, nowMillis())) {
                            onEdit()
                            confirming = true
                        } else {
                            send(picked)
                        }
                    },
                    modifier = Modifier.fillMaxWidth().testTag(AgeTags.CONTINUE),
                )
            }
        }
        SignOutAndDelete(busy, onSignOut, delete, onDelete)
    }
}

/** The final block, for under-13s: no date field and no retry, only a way to sign out or delete. */
@Composable
fun AgeBlockedScreen(
    signedIn: Boolean,
    busy: Boolean,
    onSignOut: () -> Unit,
    onDelete: (String?) -> Unit,
    onContact: () -> Unit,
    delete: DeleteUi = DeleteUi(),
) {
    val s = LocalStrings.current
    val text = supportLink(s.ageBlockedContact(AgeCheck.SUPPORT_EMAIL), onContact)
    Cover(Modifier.testTag(AgeTags.BLOCKED)) {
        AgeHeader(s.ageBlockedTitle, s.ageBlocked, text)
        if (signedIn) {
            PrimaryButton(
                text = s.accountSignOut,
                enabled = !busy,
                onClick = onSignOut,
                modifier = Modifier.fillMaxWidth().testTag(AgeTags.SIGN_OUT),
            )
            DeleteAccount(busy, delete, onDelete, Modifier.align(Alignment.CenterHorizontally))
        }
    }
}

/** The sentence with the support address as a link, wherever the language put it. */
@Composable
private fun supportLink(contact: String, onContact: () -> Unit): AnnotatedString {
    val linkStyle = TextLinkStyles(SpanStyle(color = Palette.terraInk, textDecoration = TextDecoration.Underline))
    val at = contact.indexOf(AgeCheck.SUPPORT_EMAIL)
    return buildAnnotatedString {
        if (at < 0) {
            append(contact)
        } else {
            append(contact.substring(0, at))
            withLink(LinkAnnotation.Clickable(tag = "support", styles = linkStyle) { onContact() }) { append(AgeCheck.SUPPORT_EMAIL) }
            append(contact.substring(at + AgeCheck.SUPPORT_EMAIL.length))
        }
    }
}

/** Brazil under 18: no retry, the account opens by itself on the 18th birthday. */
@Composable
fun AgeRegionScreen(
    busy: Boolean,
    onSignOut: () -> Unit,
    onDelete: (String?) -> Unit,
    onContact: () -> Unit,
    delete: DeleteUi = DeleteUi(),
) {
    val s = LocalStrings.current
    Cover(Modifier.testTag(AgeTags.REGION)) {
        AgeHeader(s.ageRegionTitle, s.ageRegion, supportLink(s.ageRegionContact(AgeCheck.SUPPORT_EMAIL), onContact))
        PrimaryButton(
            text = s.accountSignOut,
            enabled = !busy,
            onClick = onSignOut,
            modifier = Modifier.fillMaxWidth().testTag(AgeTags.SIGN_OUT),
        )
        DeleteAccount(busy, delete, onDelete, Modifier.align(Alignment.CenterHorizontally))
    }
}

/**
 * A parent has to say yes. [status] is the account's `age.parent`; [view] is what the server holds
 * (null until it has answered). The email form shows for a first request, a revoked yes, and while
 * the person is changing the address.
 */
@Composable
fun AgeParentScreen(
    status: String,
    view: ParentView?,
    busy: Boolean,
    error: UiError?,
    onSend: (String) -> Unit,
    onResend: () -> Unit,
    onReload: () -> Unit,
    onSignOut: () -> Unit,
    onDelete: (String?) -> Unit,
    delete: DeleteUi = DeleteUi(),
) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    val deleteOn = Errors.formatDate(lang, view?.deleteAt)
    // Changing the address is over once the server's answer moves on.
    var changing by remember(view?.emailHint, view?.changesLeft, view?.resendsLeft) { mutableStateOf(false) }
    var email by rememberSaveable { mutableStateOf("") }
    val sent = view?.sent == true
    val declined = status == "declined"
    val revoked = status == "revoked"
    val tag = when {
        declined -> AgeTags.PARENT_DECLINED
        revoked -> AgeTags.PARENT_REVOKED
        sent -> AgeTags.PARENT_WAIT
        else -> AgeTags.PARENT
    }
    Cover(Modifier.testTag(tag)) {
        val title = when {
            declined -> s.ageParentDeclinedTitle
            revoked -> s.ageParentRevokedTitle
            sent -> s.ageParentWaitTitle
            else -> s.ageParentTitle
        }
        val waiting = sent && !changing && !declined && !revoked && view != null
        when {
            declined -> AgeHeader(title, deleteOn?.let { s.ageParentDeclined(it) } ?: "")
            view == null -> AgeHeader(title, s.ageParentLead)
            revoked -> AgeHeader(title, deleteOn?.let { s.ageParentRevoked(it) } ?: "")
            waiting -> Text(title, style = JudgeType.display1.cappedScale(), modifier = Modifier.semantics { heading() })
            else -> AgeHeader(title, s.ageParentLead)
        }
        if (waiting && view != null) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(s.ageParentSentTo(view.emailHint ?: ""), style = JudgeType.lead)
                if (view.expired) Text(s.ageParentExpired, style = JudgeType.lead)
                resendTime(lang, view)?.let { Text(s.ageParentResendAt(it), style = JudgeType.lead) }
                deleteOn?.let { Text(s.ageParentDelete(it), style = JudgeType.lead) }
            }
        }
        if (error != null) ErrorNote(Errors.message(error, s, lang))
        when {
            declined && view != null -> Unit
            view == null -> TextAction(s.appRetry, onClick = onReload, modifier = Modifier.testTag(AgeTags.PARENT_RELOAD))
            revoked || !sent || changing -> {
                Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Text(s.ageParentEmail, style = JudgeType.slotTitle)
                    Field(
                        value = email,
                        onChange = { email = it },
                        placeholder = "",
                        keyboard = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Go, autoCorrectEnabled = false),
                        onIme = { if (email.isNotBlank() && !busy) onSend(email) },
                        enabled = !busy,
                        modifier = Modifier.semantics { contentDescription = s.ageParentEmail }.testTag(AgeTags.PARENT_EMAIL),
                    )
                    if (!revoked) deleteOn?.let { Text(s.ageParentDelete(it), style = JudgeType.lead) }
                    PrimaryButton(
                        text = s.ageParentSend,
                        enabled = email.isNotBlank() && !busy,
                        onClick = { onSend(email) },
                        modifier = Modifier.fillMaxWidth().testTag(AgeTags.PARENT_SEND),
                    )
                    if (changing) {
                        GhostButton(s.ageParentCancel, null, { changing = false }, Modifier.testTag(AgeTags.PARENT_CANCEL), enabled = !busy)
                    }
                }
            }
            else -> {
                PrimaryButton(
                    text = s.ageParentResend,
                    enabled = view.resendsLeft > 0 && !busy,
                    onClick = onResend,
                    modifier = Modifier.fillMaxWidth().testTag(AgeTags.PARENT_RESEND),
                )
                GhostButton(
                    s.ageParentChange, null,
                    { email = ""; changing = true },
                    Modifier.testTag(AgeTags.PARENT_CHANGE),
                    enabled = view.changesLeft > 0 && !busy,
                )
            }
        }
        SignOutAndDelete(busy, onSignOut, delete, onDelete)
    }
}

/** When a resend is next accepted, as a time of day, or null when it is accepted now. */
private fun resendTime(lang: AppLang, view: ParentView, now: Instant = Instant.now()): String? {
    val at = view.resendAt?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return null
    if (!at.isAfter(now)) return null
    return android.icu.text.DateFormat.getInstanceForSkeleton("jm", lang.locale).format(java.util.Date.from(at))
}

/** A field-shaped button showing the chosen country; it opens the list. */
@Composable
private fun CountryField(code: String?, enabled: Boolean, onPick: (String) -> Unit) {
    val s = LocalStrings.current
    val locale = LocalLang.current.locale
    val options = remember(locale) { Countries.options(locale) }
    var open by rememberSaveable { mutableStateOf(false) }
    Box(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 52.dp)
            .clip(JudgeShapes.field)
            .background(Palette.paper)
            .border(1.dp, Palette.line2, JudgeShapes.field)
            .semantics {
                role = Role.DropdownList
                contentDescription = s.ageWhere
                code?.let { stateDescription = Countries.name(it, locale) }
            }
            .clickable(enabled = enabled) { open = true }
            .padding(horizontal = 16.dp, vertical = 14.dp)
            .testTag(AgeTags.COUNTRY),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(code?.let { Countries.name(it, locale) } ?: "", style = JudgeType.body)
    }
    if (open) {
        AlertDialog(
            onDismissRequest = { open = false },
            title = { Text(s.ageWhere) },
            text = {
                LazyColumn(Modifier.testTag(AgeTags.COUNTRY_LIST)) {
                    items(options, key = { it.first }) { (value, name) ->
                        Text(
                            name,
                            style = JudgeType.body,
                            modifier = Modifier
                                .fillMaxWidth()
                                .defaultMinSize(minHeight = 48.dp)
                                .clickable { onPick(value); open = false }
                                .padding(vertical = 12.dp),
                        )
                    }
                }
            },
            confirmButton = {},
        )
    }
}

/** One answer of a yes/no question. */
@Composable
private fun Choice(label: String, selected: Boolean, enabled: Boolean, onClick: () -> Unit, tag: String) {
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 48.dp)
            .selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onClick)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null, enabled = enabled)
        Text(label, style = JudgeType.body, modifier = Modifier.padding(start = 12.dp))
    }
}

/**
 * The store has not shown a parent's approval of a change yet (pending or declined): nothing past this
 * until Play says approved. Asking again is the only way forward besides signing out or deleting.
 */
@Composable
fun AgeApprovalScreen(
    busy: Boolean,
    onCheckAgain: () -> Unit,
    onSignOut: () -> Unit,
    onDelete: (String?) -> Unit,
    delete: DeleteUi = DeleteUi(),
) {
    val s = LocalStrings.current
    Cover(Modifier.testTag(AgeTags.APPROVAL)) {
        AgeHeader(s.ageApprovalTitle, s.ageApproval)
        PrimaryButton(
            text = s.appRetry,
            enabled = !busy,
            onClick = onCheckAgain,
            modifier = Modifier.fillMaxWidth().testTag(AgeTags.CHECK_AGAIN),
        )
        SignOutAndDelete(busy, onSignOut, delete, onDelete)
    }
}

/** "Delete account" with the same confirmation as in Settings. */
@Composable
private fun DeleteAccount(busy: Boolean, delete: DeleteUi, onDelete: (String?) -> Unit, modifier: Modifier = Modifier) {
    val s = LocalStrings.current
    var confirm by rememberSaveable { mutableStateOf(false) }
    if (delete.failed && !confirm) ErrorNote(s.accountDeleteFailed)
    TextAction(s.accountDelete, onClick = { confirm = true }, color = Palette.danger, enabled = !busy, modifier = modifier.testTag(AgeTags.DELETE))
    if (confirm) {
        DeleteAccountDialog(
            ui = delete,
            busy = busy,
            billing = false,
            onDelete = onDelete,
            onManageSubscription = null,
            onDismiss = { confirm = false },
        )
    }
}

@Composable
private fun ErrorNote(text: String) {
    Text(
        text,
        style = JudgeType.body.copy(color = Palette.ink),
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 12.dp)
            .clip(JudgeShapes.field)
            .background(Palette.terraTint)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag(AgeTags.ERROR)
            .padding(horizontal = 16.dp, vertical = 12.dp),
    )
}

/** The page title with its lead, as the iPhone's age header. */
@Composable
private fun AgeHeader(title: String, lead: String, text: AnnotatedString? = null) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, style = JudgeType.display1.cappedScale(), modifier = Modifier.semantics { heading() })
        if (lead.isNotEmpty() || text != null) {
            Text(
                buildAnnotatedString {
                    append(lead)
                    if (text != null) {
                        append(" ")
                        append(text)
                    }
                },
                style = JudgeType.lead,
            )
        }
    }
}

@Composable
private fun CardColumn(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .warmShadow(CardElevation, JudgeShapes.card)
            .clip(JudgeShapes.card)
            .background(Palette.paper)
            .border(1.dp, Palette.line, JudgeShapes.card)
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
        content = content,
    )
}

@Composable
private fun ColumnScope.SignOutAndDelete(busy: Boolean, onSignOut: () -> Unit, delete: DeleteUi, onDelete: (String?) -> Unit) {
    val s = LocalStrings.current
    Column(Modifier.align(Alignment.CenterHorizontally), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        TextAction(s.accountSignOut, onClick = onSignOut, enabled = !busy, modifier = Modifier.testTag(AgeTags.SIGN_OUT))
        DeleteAccount(busy, delete, onDelete)
    }
}

/** An ivory page over everything, taking every touch so nothing underneath reacts (no clickable: that would merge the whole page into one TalkBack item). */
@Composable
private fun Cover(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Box(
        modifier
            .fillMaxSize()
            .background(Palette.ivory)
            .pointerInput(Unit) { detectTapGestures { } }
            .safeDrawingPadding()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            Modifier.widthIn(max = 480.dp).fillMaxWidth().padding(top = 12.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(22.dp),
            content = content,
        )
    }
}

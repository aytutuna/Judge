package com.okjudge.judge.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.okjudge.judge.core.auth.Account
import com.okjudge.judge.core.data.Appearance
import com.okjudge.judge.core.display.Errors
import com.okjudge.judge.core.purchases.PurchaseController
import com.okjudge.judge.i18n.AppLang
import com.okjudge.judge.i18n.LangPref
import com.okjudge.judge.i18n.LocalLang
import com.okjudge.judge.i18n.LocalStrings
import com.okjudge.judge.ui.components.CardInset
import com.okjudge.judge.ui.components.JudgeIcons
import com.okjudge.judge.ui.components.ListInset
import com.okjudge.judge.ui.components.ListScope
import com.okjudge.judge.ui.components.ListSection
import com.okjudge.judge.ui.components.NavLabel
import com.okjudge.judge.ui.components.rememberIcon
import com.okjudge.judge.ui.components.TopBar
import com.okjudge.judge.ui.theme.JudgeType
import com.okjudge.judge.ui.theme.Palette

const val PUBLISHER_LINE = "© 2026 Alazy Inc."

object SettingsTags {
    const val PUBLISHER = "settings.publisher"
    const val SIGN_IN = "settings.signIn"
    const val SIGN_OUT = "settings.signOut"
    const val DELETE = "settings.delete"
    const val EXPORT = "settings.export"
    const val EXPORT_NOTE = "settings.exportNote"
    const val ACCOUNT = "settings.account"
    const val PRICING = "settings.pricing"
    const val UPGRADE = "settings.upgrade"
    const val BILLING = "settings.billing"
    const val USAGE = "settings.usage"
    const val NOTIFICATIONS = "settings.notifications"
    const val BLOCKED = "settings.blocked"
    const val RESTORE = "settings.restore"
    const val RESTORE_NOTE = "settings.restoreNote"
    const val LANGUAGE = "settings.language"
    const val USAGE_STATS = "settings.usageStats"
    const val HELP_IMPROVE = "settings.helpImprove"
    const val DARK_MODE = "settings.darkMode"

    /** A row of the language list: "settings.lang.system", "settings.lang.de". */
    fun langOption(pref: LangPref): String = "settings.lang.${pref.stored}"
}

/** "Restore purchases" in the account group; shown while the store is ready for this account. */
data class RestoreUi(val working: Boolean = false, val notice: PurchaseController.RestoreNotice? = null)

/** "Download my data" on the account page: [failed] shows the retry note. */
data class ExportUi(val busy: Boolean, val failed: Boolean, val onExport: () -> Unit)

/** Account, language, dark mode and privacy choices, links out to the website, then sign out. */
@Composable
fun SettingsScreen(
    langPref: LangPref,
    versionName: String,
    onLangPref: (LangPref) -> Unit,
    onOpenLink: (String) -> Unit,
    siteBaseUrl: String,
    modifier: Modifier = Modifier,
    account: Account.State = Account.State.SignedOut,
    accountBusy: Boolean = false,
    onSignIn: () -> Unit = {},
    onSignOut: () -> Unit = {},
    onOpenAccount: () -> Unit = {},
    onOpenPricing: (() -> Unit)? = null,
    /** Signed in without a plan: Upgrade; with one: Billing and Usage. Signed out keeps Pricing. */
    onOpenUpgrade: (() -> Unit)? = null,
    onOpenBilling: (() -> Unit)? = null,
    onOpenUsage: (() -> Unit)? = null,
    onOpenNotifications: (() -> Unit)? = null,
    onOpenBlocked: (() -> Unit)? = null,
    restore: RestoreUi? = null,
    onRestore: () -> Unit = {},
    /** Gets the stored choice: dark for the switch on, light for off. */
    onAppearance: (Appearance) -> Unit = {},
    helpImprove: Boolean = false,
    onHelpImprove: (Boolean) -> Unit = {},
    usageStats: Boolean = true,
    onUsageStats: (Boolean) -> Unit = {},
    /** 13 to 17: usage statistics stay off and the training switch is not offered. */
    teen: Boolean = false,
) {
    val s = LocalStrings.current
    val base = siteBaseUrl.trimEnd('/')
    var pickingLang by rememberSaveable { mutableStateOf(false) }
    var confirmSignOut by rememberSaveable { mutableStateOf(false) }
    val signedIn = account is Account.State.SignedIn
    val loading = account is Account.State.Loading
    val ink = Palette.ink
    val dark = Palette.dark
    // A session that ends while the dialog is open must not bring it back after the next sign-in.
    LaunchedEffect(signedIn) { if (!signedIn) confirmSignOut = false }
    if (pickingLang) {
        LanguageDialog(langPref, onPick = { pickingLang = false; onLangPref(it) }, onDismiss = { pickingLang = false })
    }
    if (confirmSignOut && signedIn) {
        AlertDialog(
            onDismissRequest = { confirmSignOut = false },
            text = { Text(s.appAccountSignOutConfirm, style = JudgeType.body) },
            confirmButton = {
                TextButton(onClick = { confirmSignOut = false; onSignOut() }) { Text(s.accountSignOut, color = Palette.ink) }
            },
            dismissButton = { TextButton(onClick = { confirmSignOut = false }) { Text(s.appCancel, color = Palette.ink) } },
            containerColor = Palette.paper,
        )
    }
    Column(modifier.fillMaxSize()) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = ListInset, top = 13.dp, end = ListInset, bottom = 8.dp),
            verticalArrangement = Arrangement.spacedBy(28.dp),
        ) {
            AccountGroup(account, accountBusy, onSignIn, onOpenAccount, onOpenPricing, onOpenUpgrade, onOpenBilling, onOpenUsage, restore, onRestore)

            ListSection(header = s.appSettingsLanguage) {
                tap({ pickingLang = true }, Modifier.testTag(SettingsTags.LANGUAGE)) {
                    NavLabel(langPref.fixed?.nativeName ?: s.appSettingsLanguageDevice)
                }
            }

            // Signed out, a tap asks for sign-in first, as on the iPhone.
            ListSection {
                tap(if (signedIn) (onOpenNotifications ?: {}) else if (loading) ({}) else onSignIn, Modifier.testTag(SettingsTags.NOTIFICATIONS)) { NavLabel(s.settingsNotifications) }
                tap(if (signedIn) (onOpenBlocked ?: {}) else if (loading) ({}) else onSignIn, Modifier.testTag(SettingsTags.BLOCKED)) { NavLabel(s.blockListTitle) }
            }

            ListSection(header = s.appSettingsAppearance) {
                // The switch shows the scheme in use, which is the phone's until the person picks one.
                switchRow(s.settingsDarkMode, dark, SettingsTags.DARK_MODE) { on ->
                    onAppearance(if (on) Appearance.DARK else Appearance.LIGHT)
                }
            }

            ListSection(header = s.footerPrivacy, footer = if (teen) null else s.appSettingsUsageStatsHint) {
                switchRow(s.appSettingsUsageStats, usageStats && !teen, SettingsTags.USAGE_STATS, enabled = !teen, onChange = onUsageStats)
                if (teen) row { Text(s.settingsUsageStatsTeen, style = JudgeType.footnote) }
                if (!teen) switchRow(s.consentSwitchTitle, helpImprove, SettingsTags.HELP_IMPROVE, detail = s.consentSwitchDetail, onChange = onHelpImprove)
                tap({ onOpenLink("$base/about") }) { NavLabel(s.appSettingsAbout, external = true) }
                tap({ onOpenLink("$base/about#how") }) { NavLabel(s.howTitle, external = true) }
                tap({ onOpenLink("$base/privacy") }) { NavLabel(s.footerPrivacy, external = true) }
                tap({ onOpenLink("$base/terms") }) { NavLabel(s.appLegalTerms, external = true) }
            }

            if (signedIn) {
                ListSection {
                    action(s.accountSignOut, { confirmSignOut = true }, Modifier.testTag(SettingsTags.SIGN_OUT), enabled = !accountBusy, color = ink)
                }
            }

            Column(horizontalAlignment = Alignment.Start, modifier = Modifier.fillMaxWidth().padding(start = CardInset, end = CardInset, bottom = 24.dp)) {
                Text(s.footerNote, style = JudgeType.footnote, textAlign = TextAlign.Start)
                Text(s.appSettingsVersion(versionName), style = JudgeType.footnote, modifier = Modifier.padding(top = 8.dp))
                Text(PUBLISHER_LINE, style = JudgeType.footnote, modifier = Modifier.padding(top = 8.dp).testTag(SettingsTags.PUBLISHER))
            }
        }
    }
}

private fun ListScope.switchRow(label: String, checked: Boolean, tag: String, enabled: Boolean = true, detail: String? = null, onChange: (Boolean) -> Unit) {
    row(pad = if (detail != null) 10.dp else 4.dp) {
        Row(
            Modifier
                .fillMaxWidth()
                .testTag(tag)
                .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onChange),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f).padding(end = 12.dp)) {
                Text(label, style = JudgeType.body)
                if (detail != null) Text(detail, style = JudgeType.footnote)
            }
            Switch(
                checked = checked,
                onCheckedChange = null,
                enabled = enabled,
                colors = SwitchDefaults.colors(checkedTrackColor = Palette.terraInk, checkedThumbColor = Palette.paper),
            )
        }
    }
}

@Composable
private fun AccountGroup(
    account: Account.State,
    busy: Boolean,
    onSignIn: () -> Unit,
    onOpenAccount: () -> Unit,
    onOpenPricing: (() -> Unit)?,
    onOpenUpgrade: (() -> Unit)?,
    onOpenBilling: (() -> Unit)?,
    onOpenUsage: (() -> Unit)?,
    restore: RestoreUi?,
    onRestore: () -> Unit,
) {
    val s = LocalStrings.current
    val lang = LocalLang.current
    val signedIn = account as? Account.State.SignedIn
    val ink = Palette.ink
    val loadFailed = signedIn?.loadFailed == true && signedIn.me?.user == null
    val restoreNote = if (signedIn != null && restore != null) {
        when (restore.notice) {
            PurchaseController.RestoreNotice.DONE -> s.appPurchaseRestoreDone
            PurchaseController.RestoreNotice.NONE -> s.appPurchaseRestoreNone
            PurchaseController.RestoreNotice.FAILED -> s.appPurchaseFailed
            null -> null
        }
    } else {
        null
    }
    val failedRestore = restore?.notice == PurchaseController.RestoreNotice.FAILED
    val footer = if (loadFailed) s.accountLoadFailed else restoreNote
    val subscribed = signedIn?.me?.entitlement?.subscription != null
    ListSection(
        header = s.accountTitle,
        footer = footer,
        footerColor = if (loadFailed || failedRestore) Palette.danger else Color.Unspecified,
        footerModifier = Modifier.testTag(SettingsTags.RESTORE_NOTE),
    ) {
        if (signedIn == null) {
            action(s.signinTitle, onSignIn, Modifier.testTag(SettingsTags.SIGN_IN))
        } else {
            val user = signedIn.me?.user
            val e = signedIn.me?.entitlement
            if (user != null) {
                tap(onOpenAccount, Modifier.testTag(SettingsTags.ACCOUNT)) { NavLabel(s.accountSignedInAs(user.email)) }
                if (e != null) {
                    row { Fact(s.accountCredits, e.credits.toString()) }
                    e.subscription?.let { sub ->
                        val date = Errors.formatDate(lang, sub.periodEnd) ?: sub.periodEnd
                        val period = if (sub.willRenew) s.accountSubscriptionRenews(date) else s.accountSubscriptionUntil(date)
                        row { Fact(s.accountSubscription, period + "\n" + s.accountFairUse(sub.used.toString(), sub.cap.toString())) }
                    }
                }
            } else if (!loadFailed) {
                row { Text(s.accountLoading, style = JudgeType.body.copy(color = Palette.muted)) }
            }
        }
        if (restore != null) {
            action(
                s.appPurchaseRestore,
                if (signedIn != null) onRestore else onSignIn,
                Modifier.testTag(SettingsTags.RESTORE),
                enabled = !busy && !restore.working,
                color = ink,
                busy = restore.working,
            )
        }
        if (signedIn == null) {
            if (onOpenPricing != null) tap(onOpenPricing, Modifier.testTag(SettingsTags.PRICING)) { PlanLink(s.navPricing, spark = true) }
        } else if (subscribed) {
            if (onOpenBilling != null) tap(onOpenBilling, Modifier.testTag(SettingsTags.BILLING)) { PlanLink(s.billingTitle, card = true) }
            if (onOpenUsage != null) tap(onOpenUsage, Modifier.testTag(SettingsTags.USAGE)) { PlanLink(s.usageTitle, bars = true) }
        } else if (onOpenUpgrade != null) {
            tap(onOpenUpgrade, Modifier.testTag(SettingsTags.UPGRADE)) { PlanLink(s.upgradeAction, spark = true) }
        }
    }
}

@Composable
private fun PlanLink(text: String, spark: Boolean = false, card: Boolean = false, bars: Boolean = false) {
    val icon = rememberIcon(Palette.terraInk) {
        when {
            spark -> JudgeIcons.spark(it)
            card -> JudgeIcons.card(it)
            else -> JudgeIcons.bars(it)
        }
    }
    NavLabel(text, icon = icon)
}

@Composable
private fun Fact(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        Text(label, style = JudgeType.body.copy(color = Palette.ink2), modifier = Modifier.padding(end = 12.dp))
        Text(value, style = JudgeType.bodyMedium.copy(color = Palette.ink), textAlign = TextAlign.End, modifier = Modifier.weight(1f))
    }
}

/** Settings > Account: the email and Delete account, behind its confirmation. */
@Composable
fun AccountScreen(
    account: Account.State,
    busy: Boolean,
    onDelete: (String?) -> Unit,
    onBack: () -> Unit,
    onManageSubscription: () -> Unit,
    modifier: Modifier = Modifier,
    export: ExportUi? = null,
    delete: DeleteUi = DeleteUi(),
) {
    val s = LocalStrings.current
    val ink = Palette.ink
    // A subscription that still renews keeps billing after the account is gone.
    val billing = (account as? Account.State.SignedIn)?.me?.entitlement?.subscription?.willRenew == true
    var confirmDelete by rememberSaveable { mutableStateOf(false) }
    val signedIn = account is Account.State.SignedIn
    LaunchedEffect(signedIn) { if (!signedIn) confirmDelete = false }
    Column(modifier.fillMaxSize()) {
        TopBar(onBack = onBack, backLabel = s.appTabSettings, title = s.accountTitle)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = ListInset, top = 13.dp, end = ListInset, bottom = 8.dp),
            verticalArrangement = Arrangement.spacedBy(28.dp),
        ) {
            ListSection {
                (account as? Account.State.SignedIn)?.me?.user?.let {
                    row { Text(s.accountSignedInAs(it.email), style = JudgeType.body) }
                }
                action(s.accountDelete, { confirmDelete = true }, Modifier.testTag(SettingsTags.DELETE), danger = true, enabled = !busy)
            }
            if (export != null) {
                ListSection(
                    footer = if (export.failed && !export.busy) s.accountExportFailed else null,
                    footerColor = Palette.danger,
                    footerModifier = Modifier.testTag(SettingsTags.EXPORT_NOTE),
                ) {
                    action(
                        if (export.busy) s.accountExportBusy else s.accountExport,
                        export.onExport,
                        Modifier.testTag(SettingsTags.EXPORT),
                        enabled = !export.busy,
                        color = ink,
                    )
                }
            }
        }
    }
    if (confirmDelete && signedIn) {
        DeleteAccountDialog(
            ui = delete,
            busy = busy,
            billing = billing,
            onDelete = onDelete,
            onManageSubscription = if (billing) onManageSubscription else null,
            onDismiss = { confirmDelete = false },
        )
    }
}

/** "Same as the phone" and every language the app speaks, each in its own words. */
@Composable
private fun LanguageDialog(current: LangPref, onPick: (LangPref) -> Unit, onDismiss: () -> Unit) {
    val s = LocalStrings.current
    val options = listOf(LangPref.SYSTEM) + AppLang.enabled.map { LangPref(it) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(s.appSettingsLanguage, style = JudgeType.sectionTitle) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                options.forEach { pref ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .testTag(SettingsTags.langOption(pref))
                            .selectable(selected = pref == current, role = Role.RadioButton) { onPick(pref) }
                            .padding(vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(pref.fixed?.nativeName ?: s.appSettingsLanguageDevice, style = JudgeType.body, modifier = Modifier.weight(1f))
                        Radio(pref == current)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(s.appCancel, color = Palette.ink) } },
        containerColor = Palette.paper,
    )
}

@Composable
private fun Radio(selected: Boolean) {
    Box(
        Modifier.size(20.dp).clip(CircleShape).border(1.5.dp, if (selected) Palette.ink else Palette.line2, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        if (selected) Box(Modifier.size(10.dp).clip(CircleShape).background(Palette.ink))
    }
}

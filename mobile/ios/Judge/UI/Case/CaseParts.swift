import Observation
import SwiftUI
import UIKit

/// The owner's one link for the case (components/case/InviteLink.tsx): Share
/// and "Make a new link". The link opens the answer page, in the app when it is
/// installed.
struct InviteLinkView: View {
    @Environment(AppModel.self) private var app
    let url: String?
    let lang: AppLang
    let canReset: Bool
    let resetting: Bool
    let resetDone: Bool
    let onReset: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let url, let link = URL(string: url) {
                ShareLink(item: link, message: Text(L10n.caseInviteShareText(lang))) {
                    Label(L10n.caseInviteShare(lang), systemImage: "square.and.arrow.up")
                }
                .buttonStyle(InviteButtonStyle())
                .simultaneousGesture(TapGesture().onEnded { app.analytics.track("share_tapped") })
            }
            if url != nil, canReset {
                Button(L10n.caseInviteReset(lang), action: onReset)
                    .buttonStyle(LinkButtonStyle())
                    .disabled(resetting)
            }
            if resetDone {
                Text(L10n.caseInviteResetDone(lang))
                    .brandText(.slotText)
                    .foregroundStyle(Brand.sageInk)
                    .accessibilityAddTraits(.updatesFrequently)
            }
        }
    }
}

/// The system share sheet, for a link that is shared right after it is made
/// (ShareLink needs a tap).
struct ActivityView: UIViewControllerRepresentable {
    let items: [Any]
    /// Called when the sheet is dismissed, shared or not.
    var onFinish: @MainActor () -> Void = {}

    /// The handler UIKit keeps is Sendable; this only ever runs on the main actor.
    private struct Handoff: @unchecked Sendable {
        let run: @MainActor () -> Void
    }

    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: items, applicationActivities: nil)
        let handoff = Handoff(run: onFinish)
        controller.completionWithItemsHandler = { _, _, _, _ in
            MainActor.assumeIsolated { handoff.run() }
        }
        return controller
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

/// Share, filled ink.
private struct InviteButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .brandText(TypeStyle(face: .inter, weight: 600, size: 14, lineHeight: 1.2, textStyle: .subheadline, maxScale: 1.6))
            .foregroundStyle(Brand.paper)
            .lineLimit(2)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Brand.ink))
            .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

/// The owner's side of a case that went out as a link first: the box, the
/// context control and the send button.
struct CaseSideForm: View {
    @Environment(\.sides) private var sides
    @Bindable var model: CaseModel
    let evidenceOn: Bool
    let lang: AppLang
    @FocusState private var focused: Bool

    private static let small = TypeStyle(face: .inter, weight: 600, size: 13, lineHeight: 1.2, textStyle: .footnote, maxScale: 1.8)

    var body: some View {
        let length = model.sideText.utf16.count
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 8) {
                ZStack(alignment: .topLeading) {
                    TextEditor(text: $model.sideText)
                        .focused($focused)
                        .brandText(TypeStyle(face: .inter, weight: 400, size: 15, lineHeight: 1.5))
                        .foregroundStyle(Brand.ink)
                        .scrollContentBackground(.hidden)
                        .frame(minHeight: 160)
                        .padding(.horizontal, -5)
                        .padding(.vertical, -8)
                        .disabled(model.sideSending)
                        .accessibilityLabel(L10n.caseWriteTitle(lang))
                    if model.sideText.isEmpty {
                        Text(L10n.caseWritePlaceholder(lang))
                            .brandText(TypeStyle(face: .inter, weight: 400, size: 15, lineHeight: 1.5))
                            .foregroundStyle(Brand.placeholder)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
                }
                HStack(alignment: .center, spacing: 12) {
                    if evidenceOn, !model.sideEvidence.full {
                        EvidenceAddButton(evidence: model.sideEvidence, disabled: model.sideSending) {
                            Label(L10n.appHomeAddContext(lang), systemImage: "paperclip")
                                .brandText(Self.small)
                                .foregroundStyle(Brand.ink2)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                    Spacer(minLength: 0)
                    Text(HomeModel.counterText(length, lang: lang))
                        .brandText(.footnote)
                        .monospacedDigit()
                        .foregroundStyle(length > HomeModel.warnLength ? Brand.terraInk : Brand.muted)
                        .lineLimit(1)
                        .fixedSize()
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            .neonEdge(sides.mine.strong, focused: focused, radius: Radius.block)
            .accessibilityElement(children: .contain)
            if evidenceOn {
                EvidenceRows(evidence: model.sideEvidence, lang: lang, disabled: model.sideSending)
                EvidenceNotes(evidence: model.sideEvidence, lang: lang)
            }
            if let error = model.sideError {
                ErrorBanner(message: ErrorText.message(error, lang: lang))
            }
            Button {
                focused = false
                Task { await model.submitSide() }
            } label: {
                Text(L10n.caseWriteSubmit(lang))
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(!model.sideCanSubmit)
        }
        .onChange(of: model.sideText) { _, value in
            let capped = HomeModel.capped(value)
            if capped != value { model.sideText = capped }
        }
    }
}

/// What the appeal form edits and sends: a case page's, or the writer's
/// on a one-sided verdict (useAppealDraft).
@MainActor
protocol AppealDraft: AnyObject, Observable, Sendable {
    var appealText: String { get set }
    var appealEvidence: EvidenceModel { get }
    var appealSending: Bool { get }
    var appealError: APIError? { get }
    var appealCanSubmit: Bool { get }
    func submitAppeal() async
}

extension CaseModel: AppealDraft {}

/// The appeal area (components/case/AppealForm.tsx AppealSection): the
/// "add context" form, its upsell, or why not. Cases and the writer's
/// one-sided verdicts share it. The form and its upsells live in
/// `AppealSheet`; the judging, busy, used and limit lines sit under the
/// verdict. `cost` is the note above the context box and `evidenceOn`
/// offers the screenshot picker.
struct AppealSection<Draft: AppealDraft>: View {
    @Environment(AppModel.self) private var app
    @Bindable var model: Draft
    let area: CaseLogic.AppealArea
    var cost = ""
    let evidenceOn: Bool
    let lang: AppLang
    let onPricing: () -> Void

    var body: some View {
        switch area {
        case .none:
            EmptyView()
        case .judging:
            HStack(spacing: 10) {
                ProgressView().tint(Brand.muted)
                Text(L10n.appealJudging(lang))
                    .brandText(.body)
                    .foregroundStyle(Brand.ink2)
            }
            .accessibilityElement(children: .combine)
        case .busy:
            note(L10n.appealBusy(lang))
        case .used:
            note(L10n.appAppealUsed(lang))
        case .limit:
            note(L10n.appAppealLimit(lang))
        case .upsell(let signIn):
            stack {
                note(L10n.appAppealUpsell(lang))
                if signIn {
                    Button(L10n.appAppealSignIn(lang)) { app.account.presentSignIn() }
                        .buttonStyle(PrimaryButtonStyle())
                } else {
                    Button(L10n.tierGetPremium(lang), action: onPricing)
                        .buttonStyle(GhostButtonStyle())
                }
            }
        case .blocked(let reason):
            stack {
                note(blockedText(reason))
                Button(L10n.tierGetPremium(lang), action: onPricing)
                    .buttonStyle(GhostButtonStyle())
            }
        case .form(let failed):
            form(failed: failed)
        }
    }

    /// The owner sees why it is blocked. Fair use names the reset date when
    /// the account has one.
    private func blockedText(_ reason: String) -> String {
        switch reason {
        case "no_credits": return L10n.errorNoCredits(lang)
        case "fair_use":
            return ErrorText.formatDate(app.account.entitlement?.resetsAt, lang: lang).map { L10n.errorFairUse(lang, date: $0) }
                ?? L10n.errorFairUseSoon(lang)
        default: return L10n.errorPremiumRequired(lang)
        }
    }

    private func form(failed: String?) -> some View {
        stack {
            if let failed {
                if let cant = CantJudge(rawValue: failed) {
                    CantJudgeCard(reason: cant, lang: lang)
                } else {
                    Text(L10n.appealFailed(lang))
                        .brandText(.slotTitle)
                        .foregroundStyle(Brand.ink)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .paperSurface(radius: 14, fill: Brand.strata.opacity(0.6), border: Brand.stone)
                }
            }
            if !cost.isEmpty {
                Text(cost)
                    .brandText(TypeStyle(face: .inter, weight: 400, size: 13, lineHeight: 1.4, textStyle: .footnote))
                    .foregroundStyle(Brand.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Brand.ivory2))
            }
            ZStack(alignment: .topLeading) {
                TextEditor(text: $model.appealText)
                    .brandText(TypeStyle(face: .inter, weight: 400, size: 15, lineHeight: 1.5))
                    .foregroundStyle(Brand.ink)
                    .scrollContentBackground(.hidden)
                    .frame(minHeight: 200)
                    .padding(.horizontal, 9)
                    .padding(.top, 6)
                    // Room for the counter and send button in the corner.
                    .padding(.bottom, 46)
                    .disabled(model.appealSending)
                    .accessibilityLabel(L10n.appAppealPlaceholder(lang))
                if model.appealText.isEmpty {
                    Text(L10n.appAppealPlaceholder(lang))
                        .brandText(TypeStyle(face: .inter, weight: 400, size: 15, lineHeight: 1.5))
                        .foregroundStyle(Brand.placeholder)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 14)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .overlay(alignment: .bottomTrailing) {
                HStack(spacing: 12) {
                    Text(verbatim: "\(model.appealText.utf16.count) / \(CaseLogic.maxAppeal)")
                        .brandText(.footnote)
                        .monospacedDigit()
                        .foregroundStyle(Brand.muted)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                    sendButton
                }
                .padding(.trailing, 8)
                .padding(.bottom, 2)
            }
            .paperSurface(radius: Radius.field, fill: Brand.ivory, border: Brand.line2)
            .onChange(of: model.appealText) { _, value in
                let capped = HomeModel.capUTF16(value, max: CaseLogic.maxAppeal)
                if capped != value { model.appealText = capped }
            }
            if evidenceOn {
                EvidencePickerView(evidence: model.appealEvidence, lang: lang, disabled: model.appealSending)
            }
            if let error = model.appealError {
                ErrorBanner(message: ErrorText.message(error, lang: lang))
                let code = error.code
                if code == "premium_required" || code == "no_credits" || code == "fair_use" {
                    Button(L10n.tierGetPremium(lang), action: onPricing)
                        .buttonStyle(GhostButtonStyle())
                }
            }
        }
    }

    private var sendButton: some View {
        Button {
            Task { await model.submitAppeal() }
        } label: {
            ZStack {
                Circle().fill(Brand.ink)
                if model.appealSending {
                    ProgressView()
                        .tint(Brand.paper)
                } else {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(Brand.paper)
                }
            }
            .frame(width: 38, height: 38)
            .opacity(model.appealCanSubmit || model.appealSending ? 1 : 0.35)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!model.appealCanSubmit)
        .accessibilityLabel(model.appealSending ? L10n.appealSending(lang) : L10n.appAppealSubmit(lang))
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .brandText(.body)
            .foregroundStyle(Brand.ink2)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func stack<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// "Add context & appeal" as a sheet over the ruling: the form, or why it
/// is locked. It closes once the judges start on the context, or when the
/// area has nothing left to offer here.
struct AppealSheet<Draft: AppealDraft>: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let model: Draft
    let area: CaseLogic.AppealArea
    let cost: String
    let evidenceOn: Bool
    let lang: AppLang
    @State private var showPricing = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .center, spacing: 8) {
                    Text(L10n.appAppealTitle(lang))
                        .brandText(TypeStyle(face: .serif, weight: 400, size: 28, lineHeight: 1.1, textStyle: .title2, maxScale: 1.3))
                        .foregroundStyle(Brand.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 0)
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Brand.ink2)
                            .frame(width: 44, height: 44)
                    }
                    .accessibilityLabel(L10n.appClose(lang))
                }
                AppealSection(model: model, area: area, cost: cost, evidenceOn: evidenceOn, lang: lang) {
                    showPricing = true
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 10)
            .padding(.bottom, 22)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Brand.paper.ignoresSafeArea())
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(Radius.card)
        .onChange(of: area.inSheet) { _, inSheet in
            if !inSheet { dismiss() }
        }
        .sheet(isPresented: $showPricing) {
            NavigationStack { PricingView(inSheet: true) }
                .environment(app)
        }
    }
}

/// The owner's name on the case's share pages and the names switch
/// (CaseNames in components/case/CaseOwnTools.tsx). PATCH .../display.
struct CaseNamesCard: View {
    @Environment(AppModel.self) private var app
    @Bindable var model: CaseModel
    let view: CaseView
    let lang: AppLang
    @State private var name: String

    @MainActor
    init(model: CaseModel, view: CaseView, lang: AppLang) {
        self.model = model
        self.view = view
        self.lang = lang
        _name = State(initialValue: model.displayNameDraft ?? model.ownDisplayName ?? "")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(L10n.namesTitle(lang))
                .brandText(.slotTitle)
                .foregroundStyle(Brand.ink)
                .accessibilityAddTraits(.isHeader)
            if model.invite == nil, !app.account.underEighteen {
                Button {
                    Task { await model.setNamesVisible(!view.display.namesVisible) }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: view.display.namesVisible ? "checkmark.square.fill" : "square")
                            .foregroundStyle(view.display.namesVisible ? Brand.terraInk : Brand.muted)
                            .accessibilityHidden(true)
                        Text(L10n.namesShow(lang))
                            .brandText(.body)
                            .foregroundStyle(Brand.ink)
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(model.displayBusy)
                .accessibilityAddTraits(view.display.namesVisible ? .isSelected : [])
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(L10n.caseDisplayName(lang))
                    .brandText(.slotText)
                    .foregroundStyle(Brand.ink2)
                HStack(spacing: 8) {
                    TextField("", text: $name)
                        .textContentType(.givenName)
                        .brandText(.body)
                        .foregroundStyle(Brand.ink)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .paperSurface(radius: 12, fill: Brand.paper, border: Brand.line2)
                        .disabled(model.displayBusy)
                        .accessibilityLabel(L10n.caseDisplayName(lang))
                        .onChange(of: name) { _, value in
                            let capped = HomeModel.capUTF16(value, max: 40)
                            if capped != value { name = capped }
                            model.displayNameDraft = capped
                        }
                    Button(L10n.caseDisplaySave(lang)) {
                        model.displayNameDraft = name
                        Task { await model.saveDisplayName() }
                    }
                    .buttonStyle(GhostButtonStyle())
                    .disabled(model.displayBusy)
                }
            }
            if let failure = model.displayFailure {
                Text(failure.message(lang))
                    .brandText(.slotText)
                    .foregroundStyle(Brand.danger)
            } else if model.displaySaved {
                Text(L10n.namesSaved(lang))
                    .brandText(.slotText)
                    .foregroundStyle(Brand.sageInk)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .paperSurface(radius: Radius.card)
    }
}

/// The accounts exactly as the judges read them (components/case/AccountsRead.tsx):
/// anonymized text and image transcripts, names deliberately not restored.
/// Before a verdict only the owner's side comes; after a two-sided verdict
/// both, and any context added by appeal.
struct AccountsReadView: View {
    let view: CaseView
    let lang: AppLang

    @Environment(\.sides) private var colors

    var body: some View {
        let bothRead = view.sides.count > 1
        let sides = (bothRead ? view.sides : view.sides.filter { $0.party == view.yourParty })
            .sorted { $0.party.rawValue < $1.party.rawValue }
        let appeals = (bothRead || view.mode == .oneSided ? view.appeals : [])
            .filter { $0.status != .failed && !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        if !sides.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Kicker(text: bothRead ? L10n.caseAccounts(lang) : L10n.caseYourSide(lang))
                    .accessibilityAddTraits(.isHeader)
                ForEach(Array(sides.enumerated()), id: \.offset) { _, side in
                    account(
                        title: side.party == view.yourParty
                            ? L10n.caseAccountYou(lang, label: label(side.party))
                            : accountTitle(side.party),
                        party: side.party,
                        text: side.removed ? nil : side.text,
                        evidence: side.removed ? [] : side.evidence
                    )
                }
                ForEach(Array(appeals.enumerated()), id: \.offset) { _, appeal in
                    account(
                        title: appeal.party == view.yourParty
                            ? L10n.caseContextYou(lang, label: label(appeal.party))
                            : contextTitle(appeal.party),
                        party: appeal.party,
                        text: appeal.text,
                        evidence: appeal.evidence
                    )
                }
            }
        }
    }

    private func label(_ party: Party) -> String { party.label(lang) }

    private func accountTitle(_ party: Party) -> String {
        switch party {
        case .a: return L10n.caseAccountA(lang)
        case .c: return L10n.caseAccountC(lang)
        case .d: return L10n.caseAccountD(lang)
        case .b, .unknown: return L10n.caseAccountB(lang)
        }
    }

    private func contextTitle(_ party: Party) -> String {
        switch party {
        case .a: return L10n.caseContextA(lang)
        case .c: return L10n.caseContextC(lang)
        case .d: return L10n.caseContextD(lang)
        case .b, .unknown: return L10n.caseContextB(lang)
        }
    }

    /// "Party A" in Turkish text reads "Taraf A" (localizeLabels on the web).
    private func localized(_ text: String) -> String {
        CaseLogic.localizeLabels(text, lang: view.lang ?? ContentLang.of(text), sides: view.sideCount)
    }

    private func account(title: String, party: Party, text: String?, evidence: [CaseEvidence]) -> some View {
        DisclosureGroup {
            VStack(alignment: .leading, spacing: 8) {
                if let text {
                    Text(localized(text))
                        .brandText(TypeStyle(face: .inter, weight: 400, size: 15, lineHeight: 1.5))
                        .foregroundStyle(Brand.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    ForEach(Array(evidence.enumerated()), id: \.offset) { index, item in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(L10n.caseEvidenceItem(lang, n: String(index + 1)))
                                .brandText(.slotTitle)
                                .foregroundStyle(Brand.ink2)
                            Text(localized(item.transcript))
                                .font(.system(.footnote, design: .monospaced))
                                .foregroundStyle(Brand.ink2)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                } else {
                    Text(L10n.caseSideRemoved(lang))
                        .brandText(.slotText)
                        .foregroundStyle(Brand.muted)
                }
            }
            .padding(.top, 8)
        } label: {
            HStack(spacing: 8) {
                Text(title)
                    .brandText(.slotTitle)
                    .foregroundStyle(Brand.ink)
                Spacer(minLength: 0)
                // Another side's words can be reported, and their link closed.
                if party != view.yourParty, party != .unknown, text != nil {
                    SafetyMenu(
                        report: .side(caseId: view.id, party: party),
                        block: .side(caseId: view.id, party: party, label: party.label(lang)),
                        plate: false
                    )
                }
            }
        }
        .tint(Brand.ink2)
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Brand.paper))
        .overlay(alignment: .leading) {
            Rectangle().fill(colors.of(party).strong).frame(width: 3)
        }
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Brand.line, lineWidth: 1))
    }
}

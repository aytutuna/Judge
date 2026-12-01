import SwiftUI

/// /r/{token}: the invited person's page (components/case/RespondScreen.tsx).
/// Before they answer it is this page; once they have, the case page takes
/// over through the respond routes.
struct InviteScreen: View {
    @Environment(AppModel.self) private var app
    let token: String

    var body: some View {
        InviteContent(app: app, token: token)
    }
}

private struct InviteContent: View {
    let app: AppModel
    let token: String
    @State private var model: AnswerModel
    @FocusState private var focused: Bool

    private static let title = TypeStyle(face: .interTight, weight: 700, size: 30, lineHeight: 1.05, tracking: -0.03, textStyle: .title1, maxScale: 1.4)

    @MainActor
    init(app: AppModel, token: String) {
        self.app = app
        self.token = token
        _model = State(initialValue: app.makeAnswerModel(token: token))
    }

    var body: some View {
        Group {
            if let view = model.view, view.inAccount == true, model.stage?.answered == true, !model.full {
                CaseScreen(id: view.id, invite: token, first: view)
            } else {
                page(app.lang)
            }
        }
        .task { await model.reload() }
        .task(id: "\(app.account.isSignedIn)-\(app.account.ageGate != .none)") {
            await model.onAccount(signedIn: app.account.isSignedIn, gated: app.account.ageGate != .none)
        }
    }

    // MARK: - Page

    private func page(_ lang: AppLang) -> some View {
        let stage = model.stage
        let closed = model.full || model.load == .closed
        let shut = closed || stage?.shut == true
        // Someone who took no part reads the ruling, under the invite's title.
        let bystander = stage == .verdict && model.view?.inAccount != true
        return ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(shut || bystander || stage == .ownInvite ? L10n.respondInviteTitle(lang) : L10n.respondTitle(lang))
                    .brandText(Self.title)
                    .foregroundStyle(Brand.ink)
                    .accessibilityAddTraits(.isHeader)
                if closed {
                    shutNote(L10n.respondClosed(lang), lang)
                } else if let view = model.view {
                    switch stage {
                    case .ownInvite: note(L10n.respondOwnInvite(lang))
                    case .expired: shutNote(L10n.respondExpired(lang), lang)
                    case .withoutYou: shutNote(L10n.respondWithoutYou(lang), lang)
                    case .closed: shutNote(L10n.respondClosed(lang), lang)
                    case .verdict:
                        if let current = view.current {
                            CaseVerdictBlock(app: app, verdict: current, names: [], shareable: view.removed == nil, asWritten: false)
                        }
                    case .form: form(view, lang)
                    default: EmptyView()
                    }
                } else {
                    unavailable(lang)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 32)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollDismissesKeyboard(.interactively)
        .scrollBounceBehavior(.basedOnSize)
        .environment(\.sides, Sides(you: model.view?.yourParty))
        .background(Brand.ivory.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .clearBar()
        .toolbar {
            if bystander, let verdictID = model.view?.current?.id {
                ToolbarItem(placement: .topBarTrailing) {
                    SafetyMenu(report: .verdict(id: verdictID), block: nil)
                }
                .ownBackground()
            }
        }
        .refreshable { await model.reload() }
        .onAppear { app.analytics.track("screen_view", ["screen": "invite"]) }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .brandText(.body)
            .foregroundStyle(Brand.ink2)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.updatesFrequently)
    }

    /// Not an error on their part: a calm note and somewhere to go next.
    @ViewBuilder
    private func shutNote(_ text: String, _ lang: AppLang) -> some View {
        note(text)
        note(L10n.respondStartOwn(lang))
        Button(L10n.respondStartOwnCta(lang)) {
            app.newArgument()
            app.home.path.removeAll()
        }
        .buttonStyle(GhostButtonStyle())
    }

    /// Loading, a link that does not work, or a load that failed.
    @ViewBuilder
    private func unavailable(_ lang: AppLang) -> some View {
        switch model.load {
        case .missing:
            Text(L10n.respondNotFound(lang)).brandText(.body).foregroundStyle(Brand.danger)
        case .error:
            ErrorBanner(message: L10n.caseLoadFailed(lang), retryTitle: L10n.caseRetry(lang)) {
                Task { await model.reload() }
            }
        default:
            HStack(spacing: 10) {
                ProgressView().tint(Brand.muted)
                Text(L10n.respondLoading(lang)).brandText(.body).foregroundStyle(Brand.muted)
            }
        }
    }

    // MARK: - The side

    @ViewBuilder
    private func form(_ view: CaseView, _ lang: AppLang) -> some View {
        note(L10n.respondLang(lang, language: (view.lang ?? .en).name(in: lang)))
        if !app.account.isSignedIn {
            Button(L10n.navSignIn(lang)) { app.account.presentSignIn() }
                .buttonStyle(PrimaryButtonStyle())
        } else if !model.seated {
            seat(lang)
        } else {
            sideForm(view, lang)
        }
    }

    /// Signed in, seat not taken: only Answer takes it.
    @ViewBuilder
    private func seat(_ lang: AppLang) -> some View {
        let user = app.account.user
        let name = user.map { $0.name.trimmingCharacters(in: .whitespaces).isEmpty ? $0.email : $0.name } ?? ""
        VStack(alignment: .leading, spacing: 10) {
            Button(L10n.respondAnswerAs(lang, name: name)) { Task { await model.answer() } }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(!app.account.ageCleared || model.opening)
            if let error = model.openError {
                ErrorBanner(message: ErrorText.message(error, lang: lang))
            }
            Button(L10n.respondSwitchAccount(lang)) { Task { await app.switchAccount(from: token) } }
                .buttonStyle(LinkButtonStyle())
        }
    }

    private func sideForm(_ view: CaseView, _ lang: AppLang) -> some View {
        let length = model.text.utf16.count
        let evidenceOn = app.account.isSignedIn && app.account.features.evidence
        return VStack(alignment: .leading, spacing: 12) {
            if model.moved {
                note(L10n.respondMoved(lang))
            }
            VStack(alignment: .leading, spacing: 8) {
                ZStack(alignment: .topLeading) {
                    TextEditor(text: Binding(get: { model.text }, set: { model.onText($0) }))
                        .focused($focused)
                        .brandText(TypeStyle(face: .inter, weight: 400, size: 15, lineHeight: 1.5))
                        .foregroundStyle(Brand.ink)
                        .scrollContentBackground(.hidden)
                        .frame(minHeight: 160)
                        .padding(.horizontal, -5)
                        .padding(.vertical, -8)
                        .disabled(model.sending)
                        .accessibilityLabel(L10n.respondLabel(lang))
                    if model.text.isEmpty {
                        Text(L10n.respondPlaceholder(lang))
                            .brandText(TypeStyle(face: .inter, weight: 400, size: 15, lineHeight: 1.5))
                            .foregroundStyle(Brand.placeholder)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
                }
                HStack(alignment: .center, spacing: 12) {
                    if evidenceOn, !model.evidence.full {
                        EvidenceAddButton(evidence: model.evidence, disabled: model.sending) {
                            Label(L10n.appHomeAddContext(lang), systemImage: "paperclip")
                                .brandText(TypeStyle(face: .inter, weight: 600, size: 13, lineHeight: 1.2, textStyle: .footnote, maxScale: 1.8))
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
            .neonEdge(Sides(you: view.yourParty).mine.strong, focused: focused, radius: Radius.block)
            .accessibilityElement(children: .contain)
            if evidenceOn {
                EvidenceRows(evidence: model.evidence, lang: lang, disabled: model.sending)
                EvidenceNotes(evidence: model.evidence, lang: lang)
            }
            if let error = model.error {
                ErrorBanner(message: ErrorText.message(error, lang: lang))
            }
            Text(L10n.caseDisplayName(lang))
                .brandText(.slotTitle)
                .foregroundStyle(Brand.ink)
            TextField("", text: Binding(
                get: { model.typedName ?? Names.firstName(app.account.user?.name) ?? "" },
                set: { model.onName($0) }
            ))
            .textContentType(.givenName)
            .brandText(.body)
            .foregroundStyle(Brand.ink)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .paperSurface(radius: 12, fill: Brand.paper, border: Brand.line2)
            .disabled(model.sending)
            .accessibilityLabel(L10n.caseDisplayName(lang))
            Button {
                focused = false
                Task { await model.submit(suggestedName: Names.firstName(app.account.user?.name)) }
            } label: {
                Text(model.sending ? L10n.caseCreating(lang) : L10n.respondSubmit(lang))
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(!model.canSubmit)
        }
    }
}

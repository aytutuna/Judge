import SwiftUI

/// The ruling card, the rows that open its details and the share actions.
/// The text opens in the language it was written in; when the UI language
/// changes it is fetched translated (and cached in history) with the original
/// kept for switching back. The signed-in writer can add context in a
/// sheet; a round's verdict then takes the card's place.
struct VerdictScreen: View {
    @Environment(AppModel.self) private var app
    let session: VerdictSession

    var body: some View {
        VerdictScreenContent(app: app, session: session)
    }
}

private struct VerdictScreenContent: View {
    let app: AppModel
    @State private var model: VerdictModel
    /// The writer's "Add context & appeal" (nothing shows for anyone else).
    @State private var appeal: VerdictAppealModel
    @State private var showPricing = false
    @State private var viewed = false
    /// The signed-in writer's own text, from the server.
    @State private var written: WrittenSides?

    private static let topID = "verdict.top"
    private static let appealID = "verdict.appeal"

    @MainActor
    init(app: AppModel, session: VerdictSession) {
        self.app = app
        let history = app.history
        let home = app.home
        let verdict = VerdictModel(session: session, api: app.api) { updated, lang, raw in
            home.updateSession(updated)
            try? history.cacheTranslation(id: updated.id, lang: lang, json: raw.json)
        }
        _model = State(initialValue: verdict)
        // A round's verdict takes over the screen, the thread's session and
        // the saved entry.
        let adding = VerdictAppealModel(id: session.id, api: app.api, account: app.account, shown: { verdict.session }) { next in
            verdict.show(next)
            home.updateSession(next)
            try? history.saveRuling(next)
        }
        adding.usesNetwork = app.usesNetwork
        #if DEBUG
        if let seed = app.appealSeed { adding.showForScreenshot(gate: seed.gate, text: seed.text) }
        #endif
        _appeal = State(initialValue: adding)
    }

    var body: some View {
        let lang = app.lang
        let signedIn = app.account.isSignedIn
        // Signed out, the button stays and asks for sign-in.
        let area: CaseLogic.AppealArea = signedIn ? appeal.area : .upsell(signIn: true)
        let cant = model.view().result.cantJudge != nil
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 16) {
                    VerdictSections(
                        model: model,
                        lang: lang,
                        shareURL: app.config.shareURL(id: model.session.id),
                        shareInBar: true,
                        appealArea: area,
                        appealStartsOpen: appeal.open,
                        onAppealOpen: { appeal.openForm() },
                        written: written
                    ) {
                        AppealSheet(
                            model: appeal,
                            area: area,
                            cost: L10n.appAppealCost(lang, left: String(appeal.rounds.map(CaseLogic.appealsLeft) ?? CaseLogic.maxVerdictAppeals)),
                            evidenceOn: app.account.features.evidence,
                            lang: lang
                        )
                        .environment(app)
                    }
                    if app.usesNetwork, !cant {
                        ConsentCard(lang: lang)
                        RatingRow(id: model.session.currentID, lang: lang)
                    }
                    // The judging, busy and limit lines; the form is in the sheet.
                    if signedIn, appeal.panel, !appeal.area.inSheet {
                        AppealSection(
                            model: appeal,
                            area: appeal.area,
                            evidenceOn: app.account.features.evidence,
                            lang: lang
                        ) {
                            showPricing = true
                        }
                        .id(Self.appealID)
                    }
                }
                .id(Self.topID)
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .scrollBounceBehavior(.basedOnSize)
            .task {
                // Screenshot states with a note out: show it under the card.
                guard appeal.panel, !appeal.area.inSheet else { return }
                try? await Task.sleep(for: .milliseconds(300))
                proxy.scrollTo(Self.appealID, anchor: .bottom)
            }
            .onChange(of: appeal.finished) { _, finished in
                // Back up to the outcome banner over the new verdict.
                guard finished else { return }
                withAnimation { proxy.scrollTo(Self.topID, anchor: .top) }
            }
        }
        .task(id: signedIn) {
            guard signedIn, app.usesNetwork else {
                written = nil
                return
            }
            written = try? await app.api.writtenSides(id: model.session.id)
        }
        .task(id: signedIn) {
            if signedIn {
                await appeal.load()
                await app.consent.load()
            }
        }
        .task(id: appeal.judgingID) {
            if let round = appeal.judgingID { await appeal.follow(round) }
        }
        .sheet(isPresented: $showPricing) {
            NavigationStack { PricingView(inSheet: true) }
                .environment(app)
        }
        .onAppear {
            // Once per screen, not again on the way back from the details.
            guard !viewed else { return }
            viewed = true
            app.analytics.track("verdict_viewed")
        }
        .background(Brand.ivory.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .clearBar()
        .toolbar {
            if !cant { VerdictBarTrailing(
                shareURL: app.config.shareURL(id: model.session.id),
                shareSubject: model.session.original.result.headline,
                lang: lang,
                writer: area.inSheet,
                reportID: model.session.id
            ) }
        }
    }
}

/// One verdict as the web's VerdictView opens it: the appeal outcome (when
/// an appeal produced it), the ruling card, the rows into the details
/// screen and the actions. Embeddable (the verdict screen and case pages).
/// Real names go back into the shown text only; the session, history and
/// share subject keep the anonymized text.
struct VerdictSections<Appeal: View>: View {
    let model: VerdictModel
    let lang: AppLang
    /// Nil hides the share buttons.
    let shareURL: URL?
    /// The screen's bar carries the share buttons, so the card's row is left out.
    var shareInBar = false
    /// Where the writer's "Add context & appeal" stands: the button shows
    /// while the sheet has something to offer.
    var appealArea: CaseLogic.AppealArea = .none
    /// Opens the sheet as the screen comes up (screenshot states).
    var appealStartsOpen = false
    var onAppealOpen: () -> Void = {}
    /// What the writer wrote, shown in the details of their own screen only.
    var written: WrittenSides?
    /// The sheet's content.
    @ViewBuilder var appeal: () -> Appeal

    @State private var showDetails = false
    /// A sheet is presented from the screen on top: the card's, or the
    /// details screen's while that one is pushed.
    @State private var appealShown = false
    @State private var detailsAppealShown = false
    @Environment(AppModel.self) private var app
    @Environment(\.sides) private var sides
    @State private var openedAtStart = false

    var body: some View {
        let session = model.session
        let view = model.view()
        let selfLang = session.sourceLang
        let parties = Names.partyNames(session.nameMap, lang: lang, selfLang: selfLang, sides: view.result.sideCount)
        let result = Names.personalizeResult(view.result, nameMap: session.nameMap, selfLang: selfLang)
        let offered = appealArea.inSheet
        VStack(spacing: 12) {
            if shareURL != nil, !shareInBar, result.cantJudge == nil {
                VerdictShare(
                    shareURL: shareURL,
                    shareSubject: session.original.result.headline,
                    lang: lang,
                    writer: offered
                )
            }
            if let outcome = result.appeal {
                AppealOutcomeBanner(
                    appeal: outcome,
                    lang: lang,
                    byName: parties.name(outcome.by),
                    bySelf: outcome.by != .unknown && parties.isSelf(outcome.by)
                )
                .padding(.bottom, 8)
            }
            if let cant = result.cantJudge {
                CantJudgeCard(reason: cant, lang: lang)
            } else {
                VerdictCard(
                    result: result,
                    parties: parties,
                    restoredNames: Names.restoredNames(session.nameMap, selfLang: selfLang, sides: result.sideCount),
                    lang: lang,
                    status: view.status
                )
                if !result.modelRefused {
                    VerdictReasons(result: result, parties: parties, lang: lang, written: written) { showDetails = true }
                }
            }
            if offered, result.cantJudge == nil {
                VerdictAppealButton(lang: lang) { openAppeal() }
                    .padding(.top, 4)
            }
        }
        .opacity(view.status == .loading ? 0.55 : 1)
        .animation(.easeOut(duration: 0.25), value: view.status == .loading)
        .sheet(isPresented: $appealShown, content: appeal)
        .navigationDestination(isPresented: $showDetails) {
            VerdictDetails(
                model: model,
                lang: lang,
                shareURL: shareURL,
                onAddContext: offered ? { openAppeal() } : nil,
                written: written,
                appealShown: $detailsAppealShown,
                appeal: appeal
            )
            .environment(\.sides, sides)
        }
        .onChange(of: appealArea) { old, new in
            if !new.inSheet {
                appealShown = false
                detailsAppealShown = false
                // The judging line sits under the card, not on the details screen.
                if new == .judging { showDetails = false }
            } else if old == .judging, case .form(failed: .some) = new {
                // The round failed: back to the form, which says why.
                openAppeal()
            }
        }
        .task {
            // Only the first time: coming back from the details runs this again.
            guard !openedAtStart else { return }
            openedAtStart = true
            guard appealStartsOpen, offered else { return }
            try? await Task.sleep(for: .milliseconds(300))
            appealShown = true
        }
        .onAppear { model.ensure(model.shown) }
        .onChange(of: lang) { _, newLang in model.languageChanged(to: newLang) }
    }

    private func openAppeal() {
        // The sign-in sheet hangs off the app root, which a sheet from here would cover.
        if appealArea == .upsell(signIn: true) {
            app.account.presentSignIn()
            return
        }
        onAppealOpen()
        if showDetails {
            detailsAppealShown = true
        } else {
            appealShown = true
        }
    }
}

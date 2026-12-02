import SwiftUI
import UIKit

/// Settings > Friends (reached from the menu): joining with a username, then the profile,
/// the friend code, requests, cases friends sent, and the friend list. The server runs
/// every rule; this shows what it answers.
struct FriendsView: View {
    @Environment(AppModel.self) private var app
    #if DEBUG
    @State private var showAdd = ScreenshotState.friendsSheet == .add
    @State private var showSendCase = ScreenshotState.friendsSheet == .send
    #else
    @State private var showAdd = false
    #endif
    @State private var showProfile = false
    @State private var confirmNewCode = false
    @State private var confirmLeave = false
    @State private var removing: FriendEntry?
    @State private var blocking: FriendEntry?
    @State private var reporting: ReportRequest?
    @State private var sending: FriendEntry?
    @State private var opening: String?

    var body: some View {
        let lang = app.lang
        let model = app.friends
        content(lang, model)
            .background(Brand.ivory.ignoresSafeArea())
            .navigationTitle(L10n.friendsTitle(lang))
            .navigationBarTitleDisplayMode(.inline)
            .clearBar()
            .toast(model.message?.text(lang), problem: model.message?.isProblem == true) { model.message = nil }
            .task {
                guard app.usesNetwork else { return }
                await model.refresh()
                // The first code is made when there is none, never over a code that exists.
                if model.profile != nil, model.codeActive == false { await model.makeCode(reset: false) }
            }
            .sheet(isPresented: $showAdd, onDismiss: { model.addSheetClosed() }) {
                AddFriendSheet()
                    .environment(app)
                    .onAppear { model.holdOffer = true }
            }
            .sheet(isPresented: $showProfile) {
                FriendProfileSheet()
                    .environment(app)
            }
            .sheet(item: $reporting) { request in
                ReportSheet(target: request.target, api: app.api)
                    .environment(app)
            }
            .sheet(item: $sending) { friend in
                SendCaseSheet(friend: friend)
                    .environment(app)
            }
            #if DEBUG
            .sheet(isPresented: $showSendCase) {
                SendCaseSheet(caseId: ScreenshotState.sendCaseId)
                    .environment(app)
            }
            #endif
            .alert(L10n.friendsCodeResetConfirm(lang), isPresented: $confirmNewCode) {
                Button(L10n.friendsCodeResetYes(lang), role: .destructive) { Task { await model.makeCode(reset: true) } }
                Button(L10n.appCancel(lang), role: .cancel) {}
            }
            .alert(L10n.friendsLeaveConfirm(lang), isPresented: $confirmLeave) {
                Button(L10n.friendsLeaveYes(lang), role: .destructive) { Task { _ = await model.leave() } }
                Button(L10n.appCancel(lang), role: .cancel) {}
            }
            .alert(
                removing.map { L10n.friendsListUnfriendConfirm(lang, username: $0.username) } ?? "",
                isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                presenting: removing
            ) { friend in
                Button(L10n.friendsListUnfriendYes(lang), role: .destructive) { Task { await model.unfriend(friend) } }
                Button(L10n.appCancel(lang), role: .cancel) {}
            } message: { _ in
                Text(L10n.friendsListUnfriendBody(lang))
            }
            .alert(
                blocking.map { L10n.blockConfirmTitle(lang, name: $0.username) } ?? "",
                isPresented: Binding(get: { blocking != nil }, set: { if !$0 { blocking = nil } }),
                presenting: blocking
            ) { friend in
                Button(L10n.blockYes(lang), role: .destructive) { Task { await model.block(friend) } }
                Button(L10n.appCancel(lang), role: .cancel) {}
            } message: { _ in
                Text(L10n.blockConfirmBody(lang))
            }
            .onAppear { app.analytics.track("screen_view", ["screen": "friends"]) }
    }

    // MARK: - States

    @ViewBuilder
    private func content(_ lang: AppLang, _ model: FriendsModel) -> some View {
        if case .gated(let code) = model.load {
            gated(code, lang, model)
        } else if model.profile != nil {
            hub(lang, model)
        } else if model.overview != nil {
            join(lang)
        } else if model.load == .failed {
            ScrollView {
                ErrorBanner(message: L10n.friendsLoadFailed(lang), retryTitle: L10n.caseRetry(lang)) {
                    Task { await model.refresh() }
                }
                .padding(16)
            }
        } else {
            ProgressView()
                .tint(Brand.muted)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    /// Refused by the age check: an account that still owes its date goes to that step; a held
    /// account can still leave Friends.
    private func gated(_ code: String, _ lang: AppLang, _ model: FriendsModel) -> some View {
        let needsDate = code == AgeCheck.unconfirmedCode
        return List {
            Section {
                Text(needsDate ? L10n.friendsNeedDob(lang) : L10n.friendsGateHeld(lang))
                    .brandText(.body)
                    .foregroundStyle(Brand.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                if needsDate {
                    // The date step opens over the app once the account says it is owed.
                    rowButton(L10n.ageContinue(lang), color: Brand.terraInk) {
                        Task {
                            await app.account.refresh()
                            await model.refresh()
                        }
                    }
                } else {
                    rowButton(L10n.friendsLeave(lang), color: Brand.danger) { confirmLeave = true }
                }
            }
            .listRowBackground(Brand.paper)
        }
        .scrollContentBackground(.hidden)
    }

    private func join(_ lang: AppLang) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(L10n.friendsIntro(lang))
                    .brandText(.lead)
                    .foregroundStyle(Brand.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                FriendProfileForm(joining: true)
            }
            .padding(16)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    // MARK: - The hub

    private func hub(_ lang: AppLang, _ model: FriendsModel) -> some View {
        List {
            Section {
                if let profile = model.profile {
                    Text(FriendLabel.text(lang, displayName: profile.displayName, username: profile.username))
                        .brandText(.bodyMedium)
                        .foregroundStyle(Brand.ink)
                }
                rowButton(L10n.friendsProfileEdit(lang), color: Brand.terraInk) { showProfile = true }
                rowButton(L10n.friendsAdd(lang), color: Brand.terraInk) { showAdd = true }
            }
            .listRowBackground(Brand.paper)

            codeSection(lang, model)
            requestsSection(lang, model)
            casesSection(lang, model)
            friendsSection(lang, model)

            Section {
                rowButton(L10n.friendsLeave(lang), color: Brand.danger) { confirmLeave = true }
            }
            .listRowBackground(Brand.paper)
        }
        .scrollContentBackground(.hidden)
        .refreshable { await model.refresh() }
    }

    private func rowButton(_ title: String, color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .brandText(.body)
                .foregroundStyle(color)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    // MARK: - Friend code

    private func codeSection(_ lang: AppLang, _ model: FriendsModel) -> some View {
        Section {
            if let made = model.code {
                Text(verbatim: made.code)
                    .font(.system(.title3, design: .monospaced))
                    .foregroundStyle(Brand.ink)
                    .textSelection(.enabled)
                HStack(spacing: 10) {
                    Button(L10n.friendsCodeCopy(lang)) {
                        UIPasteboard.general.string = made.code
                        model.message = .codeCopied
                    }
                    .buttonStyle(GhostButtonStyle())
                    if let url = URL(string: made.url) {
                        ShareLink(item: url, message: Text(L10n.friendsCodeShareText(lang))) {
                            Text(L10n.friendsCodeShare(lang))
                        }
                        .buttonStyle(GhostButtonStyle())
                    }
                }
            }
            if model.code != nil || model.codeActive == true {
                rowButton(L10n.friendsCodeReset(lang), color: Brand.terraInk) { confirmNewCode = true }
            } else if model.codeActive == false {
                rowButton(L10n.friendsCodeReset(lang), color: Brand.terraInk) { Task { await model.makeCode(reset: false) } }
            }
        } header: {
            VStack(alignment: .leading, spacing: 6) {
                Kicker(text: L10n.friendsCodeTitle(lang))
                Text(L10n.friendsCodeLead(lang))
                    .brandText(.footnote)
                    .foregroundStyle(Brand.muted)
                    .textCase(nil)
            }
        }
        .listRowBackground(Brand.paper)
    }

    // MARK: - Requests

    private func requestsSection(_ lang: AppLang, _ model: FriendsModel) -> some View {
        Group {
            Section {
                if model.requests.incoming.isEmpty {
                    Text(L10n.friendsRequestsEmpty(lang))
                        .brandText(.body)
                        .foregroundStyle(Brand.muted)
                }
                ForEach(model.requests.incoming) { request in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(FriendLabel.text(lang, displayName: request.displayName, username: request.username))
                            .brandText(.bodyMedium)
                            .foregroundStyle(Brand.ink)
                        if request.via == "code" {
                            Text(L10n.friendsRequestsViaCode(lang))
                                .brandText(.footnote)
                                .foregroundStyle(Brand.muted)
                        }
                        HStack(spacing: 10) {
                            Button(L10n.friendsRequestsAccept(lang)) { Task { await model.accept(request) } }
                                .buttonStyle(GhostButtonStyle())
                            Button(L10n.friendsRequestsDecline(lang)) { Task { await model.decline(request) } }
                                .buttonStyle(GhostButtonStyle())
                            Spacer(minLength: 0)
                            SafetyMenu(
                                report: .request(id: request.id, username: request.username),
                                block: .username(request.username),
                                plate: false,
                                onBlocked: { await model.refresh() }
                            )
                        }
                        .disabled(model.working.contains(request.id))
                    }
                    .padding(.vertical, 4)
                }
            } header: {
                Kicker(text: L10n.friendsRequestsTitle(lang))
            }
            .listRowBackground(Brand.paper)

            if !model.requests.outgoing.isEmpty {
                Section {
                    ForEach(model.requests.outgoing) { request in
                        HStack {
                            Text(FriendLabel.text(lang, displayName: request.displayName, username: request.username))
                                .brandText(.body)
                                .foregroundStyle(Brand.ink)
                            Spacer(minLength: 8)
                            Button(L10n.friendsRequestsCancel(lang)) { Task { await model.cancel(request) } }
                                .buttonStyle(GhostButtonStyle())
                                .disabled(model.working.contains(request.id))
                        }
                    }
                } header: {
                    Kicker(text: L10n.friendsRequestsSentTitle(lang))
                }
                .listRowBackground(Brand.paper)
            }
        }
    }

    // MARK: - Cases from friends

    private func casesSection(_ lang: AppLang, _ model: FriendsModel) -> some View {
        Section {
            if model.cases.isEmpty {
                Text(L10n.friendsCasesEmpty(lang))
                    .brandText(.body)
                    .foregroundStyle(Brand.muted)
            }
            ForEach(model.cases) { item in
                VStack(alignment: .leading, spacing: 8) {
                    Text(L10n.friendsCasesFrom(lang, username: FriendLabel.text(lang, displayName: item.fromDisplayName, username: item.from)))
                        .brandText(.bodyMedium)
                        .foregroundStyle(Brand.ink)
                    Text(subtitle(item, lang))
                        .brandText(.footnote)
                        .foregroundStyle(Brand.muted)
                    HStack(spacing: 10) {
                        Button(L10n.friendsCasesOpen(lang)) { Task { await open(item) } }
                            .buttonStyle(GhostButtonStyle())
                        Button(L10n.friendsCasesDecline(lang)) { Task { await model.decline(item) } }
                            .buttonStyle(GhostButtonStyle())
                    }
                    .disabled(model.working.contains(item.id))
                }
                .padding(.vertical, 4)
            }
        } header: {
            Kicker(text: L10n.friendsCasesTitle(lang))
        }
        .listRowBackground(Brand.paper)
    }

    private func subtitle(_ item: FriendCase, _ lang: AppLang) -> String {
        var parts = [L10n.friendsCasesSides(lang, n: item.sides)]
        if let date = ErrorText.formatDate(item.expiresAt, lang: lang) {
            parts.append(L10n.friendsCasesExpires(lang, date: date))
        }
        return parts.joined(separator: " · ")
    }

    /// The invite page takes it from here: "Answer as <name>" still takes the seat.
    private func open(_ item: FriendCase) async {
        guard let token = await app.friends.open(item) else { return }
        app.open(.invite(token: token))
    }

    // MARK: - The list

    private func friendsSection(_ lang: AppLang, _ model: FriendsModel) -> some View {
        Section {
            if model.friends.isEmpty {
                Text(L10n.friendsListEmpty(lang))
                    .brandText(.body)
                    .foregroundStyle(Brand.muted)
            }
            ForEach(model.friends) { friend in
                HStack(alignment: .center, spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(FriendLabel.text(lang, displayName: friend.displayName, username: friend.username))
                            .brandText(.bodyMedium)
                            .foregroundStyle(Brand.ink)
                        if let date = ErrorText.formatDate(friend.since, lang: lang) {
                            Text(L10n.friendsListSince(lang, date: date))
                                .brandText(.footnote)
                                .foregroundStyle(Brand.muted)
                        }
                    }
                    Spacer(minLength: 8)
                    Menu {
                        Button(L10n.friendsListSendCase(lang)) { sending = friend }
                        Button(L10n.friendsListUnfriend(lang), role: .destructive) { removing = friend }
                        Button(L10n.blockAction(lang), role: .destructive) { blocking = friend }
                        Button(L10n.reportAction(lang)) {
                            reporting = ReportRequest(target: .friend(friendshipId: friend.id, username: friend.username))
                        }
                    } label: {
                        Text(L10n.friendsListManage(lang))
                            .brandText(.chip)
                            .foregroundStyle(Brand.terraInk)
                            .frame(minHeight: 44)
                    }
                    .disabled(model.working.contains(friend.id))
                }
            }
        } header: {
            Kicker(text: listTitle(lang, model))
        }
        .listRowBackground(Brand.paper)
    }

    private func listTitle(_ lang: AppLang, _ model: FriendsModel) -> String {
        let count = model.friends.count
        guard count >= FriendLimits.countFrom else { return L10n.friendsListTitle(lang) }
        return L10n.friendsListTitle(lang) + " · " + L10n.friendsListCount(lang, n: String(count))
    }
}

/// A report sheet to open (a target is not Identifiable by itself).
struct ReportRequest: Identifiable {
    let id = UUID()
    let target: ReportTarget
}

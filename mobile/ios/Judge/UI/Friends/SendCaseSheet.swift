import SwiftUI

/// Sends a case to a friend. From a case that waits, the rows are friends; from a friend's
/// row in the list, the rows are the owner's cases that still wait. The friend gets the
/// invite in Friends and still chooses whether to answer.
struct SendCaseSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss

    private let caseId: String?
    private let friend: FriendEntry?

    #if DEBUG
    @State private var sent: [SentDelivery] = ScreenshotState.sentDeliveries
    #else
    @State private var sent: [SentDelivery] = []
    #endif
    @State private var waiting: [CaseSummary]?
    @State private var loadFailed = false

    /// One case, choose the friend.
    init(caseId: String) {
        self.caseId = caseId
        self.friend = nil
    }

    /// One friend, choose the case.
    init(friend: FriendEntry) {
        self.caseId = nil
        self.friend = friend
    }

    var body: some View {
        let lang = app.lang
        let model = app.friends
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text(L10n.friendsSendLead(lang))
                        .brandText(.slotText)
                        .foregroundStyle(Brand.muted)
                        .fixedSize(horizontal: false, vertical: true)
                    if let caseId {
                        friendRows(caseId, lang, model)
                    } else if let friend {
                        caseRows(friend, lang, model)
                    }
                }
                .padding(16)
            }
            .background(Brand.ivory.ignoresSafeArea())
            .navigationTitle(L10n.friendsSendTitle(lang))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(L10n.appClose(lang)) { dismiss() }
                }
            }
            .toast(model.message?.text(lang), problem: model.message?.isProblem == true) { model.message = nil }
        }
        .presentationDragIndicator(.visible)
        .task { await load() }
    }

    // MARK: - From a case: pick the friend

    @ViewBuilder
    private func friendRows(_ caseId: String, _ lang: AppLang, _ model: FriendsModel) -> some View {
        if model.friends.isEmpty {
            Text(L10n.friendsSendEmpty(lang))
                .brandText(.body)
                .foregroundStyle(Brand.muted)
        }
        ForEach(model.friends) { person in
            let delivery = sent.first { $0.friend == person.username }
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(FriendLabel.text(lang, displayName: person.displayName, username: person.username))
                        .brandText(.bodyMedium)
                        .foregroundStyle(Brand.ink)
                    if delivery != nil {
                        Text(L10n.friendsSendAlreadySent(lang, username: person.username))
                            .brandText(.footnote)
                            .foregroundStyle(Brand.muted)
                    }
                }
                Spacer(minLength: 8)
                if let delivery {
                    Button(L10n.friendsSendWithdraw(lang)) {
                        Task {
                            if await model.withdraw(caseId: caseId, delivery) { sent = await model.sent(caseId: caseId) }
                        }
                    }
                    .buttonStyle(GhostButtonStyle())
                    .disabled(model.working.contains("withdraw:" + delivery.id))
                } else {
                    Button(L10n.friendsSendAction(lang)) {
                        Task {
                            if await model.send(caseId: caseId, to: person) { sent = await model.sent(caseId: caseId) }
                        }
                    }
                    .buttonStyle(GhostButtonStyle())
                    .disabled(model.working.contains("send:" + person.id))
                }
            }
            .padding(14)
            .paperSurface(radius: 16, fill: Brand.paper, border: Brand.line2)
        }
    }

    // MARK: - From a friend: pick the case

    @ViewBuilder
    private func caseRows(_ friend: FriendEntry, _ lang: AppLang, _ model: FriendsModel) -> some View {
        if loadFailed {
            ErrorBanner(message: L10n.friendsSendFailed(lang), retryTitle: L10n.caseRetry(lang)) {
                Task { await load() }
            }
        } else if let waiting {
            if waiting.isEmpty {
                Text(L10n.friendsCasesEmpty(lang))
                    .brandText(.body)
                    .foregroundStyle(Brand.muted)
            }
            ForEach(waiting) { item in
                HStack(spacing: 10) {
                    Text(summary(item, lang))
                        .brandText(.body)
                        .foregroundStyle(Brand.ink)
                        .lineLimit(3)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button(L10n.friendsSendAction(lang)) {
                        Task { _ = await model.send(caseId: item.id, to: friend) }
                    }
                    .buttonStyle(GhostButtonStyle())
                    .disabled(model.working.contains("send:" + friend.id))
                }
                .padding(14)
                .paperSurface(radius: 16, fill: Brand.paper, border: Brand.line2)
            }
        } else {
            ProgressView().tint(Brand.muted)
        }
    }

    private func summary(_ item: CaseSummary, _ lang: AppLang) -> String {
        let text = (item.excerpt ?? item.headline ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.isEmpty { return text }
        return ErrorText.formatDate(item.createdAt, lang: lang) ?? L10n.friendsSendTitle(lang)
    }

    private func load() async {
        guard app.usesNetwork else { return }
        let model = app.friends
        if let caseId {
            await model.refresh()
            sent = await model.sent(caseId: caseId)
        } else {
            loadFailed = false
            do {
                let all = try await app.api.listCases(limit: 20)
                waiting = all.filter { $0.status == .awaitingRespondent && !$0.removed }
            } catch {
                loadFailed = true
            }
        }
    }
}

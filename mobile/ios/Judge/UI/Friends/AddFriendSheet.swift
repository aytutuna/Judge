import SwiftUI

/// Add a friend: find someone by their exact username, or enter a friend code.
struct AddFriendSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss

    private enum Found: Equatable {
        case hit(FriendHit, code: String?)
        case empty
        case yourself
        case problem(String)
    }

    #if DEBUG
    @State private var query = ScreenshotState.addFriendFound?.username ?? ""
    @State private var found: Found? = ScreenshotState.addFriendFound.map { .hit($0, code: nil) }
    #else
    @State private var query = ""
    @State private var found: Found?
    #endif
    @State private var codeText = ""
    @State private var showCode = false
    @State private var busy = false

    var body: some View {
        let lang = app.lang
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    search(lang)
                    if showCode {
                        codeEntry(lang)
                    } else {
                        Button(L10n.friendsCodeEnter(lang)) { showCode = true }
                            .buttonStyle(LinkButtonStyle())
                    }
                    if let found { result(found, lang) }
                }
                .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Brand.ivory.ignoresSafeArea())
            .navigationTitle(L10n.friendsAdd(lang))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(L10n.appClose(lang)) { dismiss() }
                }
            }
            .toast(app.toastText, problem: app.toastIsProblem) { app.toastText = nil }
        }
        .presentationDragIndicator(.visible)
    }

    // MARK: - Inputs

    private func search(_ lang: AppLang) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Kicker(text: L10n.friendsSearchLabel(lang))
            HStack(spacing: 10) {
                TextField(L10n.friendsSearchPlaceholder(lang), text: $query)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .onSubmit { Task { await find(lang) } }
                    .brandText(.body)
                    .foregroundStyle(Brand.ink)
                    .padding(12)
                    .background(RoundedRectangle(cornerRadius: Radius.field, style: .continuous).fill(Brand.well))
                Button(L10n.friendsSearch(lang)) { Task { await find(lang) } }
                    .buttonStyle(GhostButtonStyle())
                    .disabled(busy || cleaned(query).isEmpty)
            }
        }
    }

    private func codeEntry(_ lang: AppLang) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Kicker(text: L10n.friendsCodeEntryLabel(lang))
            HStack(spacing: 10) {
                TextField(L10n.friendsCodeEntryLabel(lang), text: $codeText)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.go)
                    .onSubmit { Task { await lookUp(lang) } }
                    .brandText(.body)
                    .foregroundStyle(Brand.ink)
                    .padding(12)
                    .background(RoundedRectangle(cornerRadius: Radius.field, style: .continuous).fill(Brand.well))
                Button(L10n.friendsCodeEntrySubmit(lang)) { Task { await lookUp(lang) } }
                    .buttonStyle(GhostButtonStyle())
                    .disabled(busy || cleaned(codeText).isEmpty)
            }
        }
    }

    private func cleaned(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: - Result

    @ViewBuilder
    private func result(_ found: Found, _ lang: AppLang) -> some View {
        switch found {
        case .empty:
            Text(L10n.friendsNotFound(lang))
                .brandText(.body)
                .foregroundStyle(Brand.muted)
        case .yourself:
            Text(L10n.friendsAddSelf(lang))
                .brandText(.body)
                .foregroundStyle(Brand.muted)
        case .problem(let text):
            Text(text)
                .brandText(.body)
                .foregroundStyle(Brand.danger)
                .fixedSize(horizontal: false, vertical: true)
        case .hit(let hit, let code):
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Text(FriendLabel.text(lang, displayName: hit.displayName, username: hit.username))
                        .brandText(.bodyMedium)
                        .foregroundStyle(Brand.ink)
                    Spacer(minLength: 0)
                    SafetyMenu(
                        report: .username(hit.username),
                        block: .username(hit.username),
                        plate: false,
                        onBlocked: { self.found = nil }
                    )
                }
                action(hit, code: code, lang)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .paperSurface(radius: 16, fill: Brand.paper, border: Brand.line2)
        }
    }

    @ViewBuilder
    private func action(_ hit: FriendHit, code: String?, _ lang: AppLang) -> some View {
        switch hit.relation {
        case .none:
            Button(L10n.friendsAddButton(lang)) { Task { await add(hit, code: code, lang) } }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(busy)
        case .sent:
            Button(L10n.friendsAddSent(lang)) {}
                .buttonStyle(GhostButtonStyle())
                .disabled(true)
        case .friend:
            Text(L10n.friendsAddFriends(lang))
                .brandText(.chip)
                .foregroundStyle(Brand.sageInk)
        case .received:
            Text(L10n.friendsAddReceived(lang))
                .brandText(.chip)
                .foregroundStyle(Brand.terraInk)
            if let request = app.friends.requests.incoming.first(where: { $0.username == hit.username }) {
                Button(L10n.friendsRequestsAccept(lang)) {
                    Task {
                        await app.friends.accept(request)
                        dismiss()
                    }
                }
                .buttonStyle(PrimaryButtonStyle())
            }
        }
    }

    // MARK: - Calls

    private func find(_ lang: AppLang) async {
        let name = cleaned(query).lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "@"))
        guard !name.isEmpty, !busy else { return }
        if name == app.friends.profile?.username {
            found = .yourself
            return
        }
        busy = true
        defer { busy = false }
        switch await app.friends.search(name) {
        case .success(let hits):
            if let hit = hits.first(where: { $0.username == name }) ?? hits.first {
                found = .hit(hit, code: nil)
            } else {
                found = .empty
            }
        case .failure(let error):
            found = .problem(FriendsMessage.failure(error, .search, atCap: false, lang: lang))
        }
    }

    private func lookUp(_ lang: AppLang) async {
        let text = cleaned(codeText)
        guard !text.isEmpty, !busy else { return }
        busy = true
        defer { busy = false }
        switch await app.friends.lookUp(code: text) {
        case .success(let hit):
            found = hit.username == app.friends.profile?.username ? .yourself : .hit(hit, code: text)
        case .failure(let error):
            found = .problem(FriendsMessage.failure(error, .codeLookup, atCap: false, lang: lang))
        }
    }

    private func add(_ hit: FriendHit, code: String?, _ lang: AppLang) async {
        busy = true
        defer { busy = false }
        let model = app.friends
        let sent: Bool
        if let code {
            sent = await model.request(code: code, username: hit.username)
        } else {
            sent = await model.request(username: hit.username)
        }
        if sent {
            dismiss()
        } else if let message = model.message, message.isProblem {
            found = .problem(message.text(lang))
            model.message = nil
        }
    }
}

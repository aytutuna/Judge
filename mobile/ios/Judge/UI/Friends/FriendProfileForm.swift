import SwiftUI

/// The username and the optional display name: shown on the join screen and, to edit,
/// in a sheet. Both are seen by everyone who finds the person in Friends, teens included.
struct FriendProfileForm: View {
    @Environment(AppModel.self) private var app
    let joining: Bool
    var onSaved: () -> Void = {}

    private enum Availability: Equatable {
        case unknown, free, taken
    }

    @State private var username = ""
    @State private var displayName = ""
    @State private var availability: Availability = .unknown
    @State private var saving = false
    @State private var seeded = false
    @State private var problem: String?
    @FocusState private var focus: Field?

    private enum Field: Hashable { case username, name }

    var body: some View {
        let lang = app.lang
        let wait = FriendUsername.waitSeconds(canChangeAt: app.friends.profile?.canChangeAt)
        VStack(alignment: .leading, spacing: 14) {
            field(
                title: L10n.friendsUsernameLabel(lang), text: $username, focus: .username,
                hint: wait == nil ? L10n.friendsUsernameHint(lang) : L10n.friendsWait(lang, time: ErrorText.formatWait(wait, lang: lang)),
                disabled: wait != nil
            )
            if let status = availabilityText(lang) {
                Text(status)
                    .brandText(.footnote)
                    .foregroundStyle(availability == .free ? Brand.sageInk : Brand.danger)
            }
            field(title: L10n.friendsNameLabel(lang), text: $displayName, focus: .name, hint: L10n.friendsNameHint(lang), disabled: false)
            Text(L10n.friendsNameNote(lang))
                .brandText(.footnote)
                .foregroundStyle(Brand.muted)
                .fixedSize(horizontal: false, vertical: true)
            if let problem {
                Text(problem)
                    .brandText(.slotText)
                    .foregroundStyle(Brand.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button {
                Task { await save(lang) }
            } label: {
                HStack(spacing: 8) {
                    if saving { ProgressView().tint(Brand.ivory) }
                    Text(joining ? L10n.friendsJoin(lang) : L10n.friendsSave(lang))
                }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(!canSave(wait: wait))
        }
        .onAppear { seed() }
        .task(id: username) { await check() }
    }

    // MARK: - Fields

    private func field(title: String, text: Binding<String>, focus target: Field, hint: String, disabled: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Kicker(text: title)
            TextField(title, text: text)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .focused($focus, equals: target)
                .brandText(.body)
                .foregroundStyle(Brand.ink)
                .padding(12)
                .background(RoundedRectangle(cornerRadius: Radius.field, style: .continuous).fill(Brand.well))
                .disabled(disabled)
                .opacity(disabled ? 0.5 : 1)
                .onChange(of: text.wrappedValue) { _, _ in problem = nil }
            Text(hint)
                .brandText(.footnote)
                .foregroundStyle(Brand.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func availabilityText(_ lang: AppLang) -> String? {
        switch availability {
        case .unknown: return nil
        case .free: return L10n.friendsAvailable(lang, username: normalized)
        case .taken: return L10n.friendsUsernameTaken(lang)
        }
    }

    private var normalized: String {
        username.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    /// Whether the username is part of this save: always when joining, else only when changed.
    private var usernameChanged: Bool {
        joining || normalized != app.friends.profile?.username
    }

    private func canSave(wait: Double?) -> Bool {
        guard !saving else { return false }
        if usernameChanged {
            guard wait == nil || joining, FriendUsername.looksValid(normalized) else { return false }
            if availability == .taken { return false }
        }
        return true
    }

    private func seed() {
        guard !seeded else { return }
        seeded = true
        guard !joining, let profile = app.friends.profile else { return }
        username = profile.username
        displayName = profile.displayName ?? ""
    }

    /// The live "is it free" check, a moment after typing stops.
    private func check() async {
        availability = .unknown
        guard usernameChanged, app.usesNetwork, FriendUsername.looksValid(normalized) else { return }
        let name = normalized
        try? await Task.sleep(for: .milliseconds(450))
        guard !Task.isCancelled, let free = await app.friends.usernameAvailable(name), !Task.isCancelled else { return }
        availability = free ? .free : .taken
    }

    private func save(_ lang: AppLang) async {
        let name = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
        if FriendLimits.nameLength(name) > FriendLimits.displayNameMax {
            problem = L10n.friendsNameTooLong(lang, n: String(FriendLimits.displayNameMax))
            return
        }
        saving = true
        defer { saving = false }
        let model = app.friends
        model.message = nil
        // Joining leaves the name out when it is empty; editing sends "" to clear it.
        let sentName: String? = joining && name.isEmpty ? nil : name
        let saved = await model.saveProfile(username: usernameChanged ? normalized : nil, displayName: sentName)
        if saved {
            onSaved()
        } else if let message = model.message, message.isProblem {
            problem = message.text(lang)
            model.message = nil
        }
    }
}

/// Edit profile, as a sheet.
struct FriendProfileSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let lang = app.lang
        NavigationStack {
            ScrollView {
                FriendProfileForm(joining: false) { dismiss() }
                    .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Brand.ivory.ignoresSafeArea())
            .navigationTitle(L10n.friendsProfileEdit(lang))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(L10n.appClose(lang)) { dismiss() }
                }
            }
        }
        .presentationDragIndicator(.visible)
    }
}

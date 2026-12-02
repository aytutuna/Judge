import SwiftUI
import UIKit

/// Settings > Notifications: for each event a Push and an Email switch, and the badge.
/// The Push column only shows while the server has push on.
struct NotificationsView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        NotificationsContent(app: app)
    }
}

private struct NotificationsContent: View {
    let app: AppModel
    @State private var model: NotifyModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL

    private static let column: CGFloat = 76

    @MainActor
    init(app: AppModel) {
        self.app = app
        let model = NotifyModel(api: app.api)
        #if DEBUG
        if let shown = ScreenshotState.notifySettings { model.showForScreenshot(shown) }
        #endif
        _model = State(initialValue: model)
    }

    var body: some View {
        let lang = app.lang
        let pushOn = app.account.features.push
        Group {
            switch model.load {
            case .loading:
                ProgressView().tint(Brand.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
            case .failed:
                ScrollView {
                    ErrorBanner(message: L10n.errorFallback(lang), retryTitle: L10n.caseRetry(lang)) {
                        Task { await model.refresh() }
                    }
                    .padding(16)
                }
            case .loaded:
                if let settings = model.settings {
                    list(settings, pushOn: pushOn, lang)
                }
            }
        }
        .background(Brand.ivory.ignoresSafeArea())
        .navigationTitle(L10n.settingsNotifications(lang))
        .navigationBarTitleDisplayMode(.inline)
        .clearBar()
        .toast(model.saveFailed ? L10n.notifyFailedSave(lang) : nil, problem: true) { model.saveFailed = false }
        .task {
            guard app.usesNetwork else { return }
            await model.refresh()
            await app.pushPrompt.refreshPermission()
        }
        .onChange(of: scenePhase) { _, phase in
            // Back from the system's settings.
            if phase == .active, app.usesNetwork { Task { await app.pushPrompt.refreshPermission() } }
        }
    }

    private func list(_ settings: NotifySettings, pushOn: Bool, _ lang: AppLang) -> some View {
        List {
            if pushOn { permission(lang) }
            Section {
                ForEach(NotifyRow.allCases.filter { pushOn || $0.hasEmail }, id: \.self) { row in
                    HStack(spacing: 0) {
                        Text(row.title(lang))
                            .brandText(.body)
                            .foregroundStyle(Brand.ink)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if pushOn { switchView(row, .push, settings, lang) }
                        if row.hasEmail {
                            switchView(row, .email, settings, lang)
                        } else {
                            Color.clear.frame(width: Self.column, height: 1).accessibilityHidden(true)
                        }
                    }
                }
            } header: {
                HStack(spacing: 0) {
                    Spacer(minLength: 0)
                    if pushOn {
                        Kicker(text: L10n.notifyColumnPush(lang)).frame(width: Self.column)
                    }
                    Kicker(text: L10n.notifyColumnEmail(lang)).frame(width: Self.column)
                }
            } footer: {
                Text(L10n.notifyFooter(lang))
                    .brandText(.footnote)
                    .foregroundStyle(Brand.muted)
            }
            .listRowBackground(Brand.paper)

            if pushOn {
                Section {
                    Toggle(isOn: Binding(get: { settings.badge }, set: { model.setBadge($0) })) {
                        Text(L10n.notifyBadge(lang))
                            .brandText(.body)
                            .foregroundStyle(Brand.ink)
                    }
                    .tint(Brand.terraInk)
                } footer: {
                    Text(L10n.notifyBadgeNote(lang))
                        .brandText(.footnote)
                        .foregroundStyle(Brand.muted)
                }
                .listRowBackground(Brand.paper)
            }
        }
        .scrollContentBackground(.hidden)
        .refreshable { await model.refresh() }
    }

    private func switchView(_ row: NotifyRow, _ channel: NotifyChannel, _ settings: NotifySettings, _ lang: AppLang) -> some View {
        let name = channel == .push ? L10n.notifyColumnPush(lang) : L10n.notifyColumnEmail(lang)
        return Toggle(isOn: Binding(get: { settings.isOn(row, channel) }, set: { model.set(row, channel, to: $0) })) {
            Text(row.title(lang))
        }
        .labelsHidden()
        .tint(Brand.terraInk)
        .accessibilityLabel(row.title(lang) + ", " + name)
        .frame(width: Self.column)
    }

    /// Asks once if the system was never asked; after a refusal only the system's settings
    /// can change it, so the page says so and opens them.
    @ViewBuilder
    private func permission(_ lang: AppLang) -> some View {
        switch app.pushPrompt.permission {
        case .denied:
            Section {
                Text(L10n.notifyDenied(lang))
                    .brandText(.body)
                    .foregroundStyle(Brand.ink2)
                Button(L10n.notifyOpenSettings(lang)) {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
                .buttonStyle(LinkButtonStyle())
            }
            .listRowBackground(Brand.paper)
        case .notDetermined:
            Section {
                Button(L10n.notifyPermissionOn(lang)) { Task { await app.pushPrompt.turnOn() } }
                    .buttonStyle(LinkButtonStyle())
            }
            .listRowBackground(Brand.paper)
        case .allowed:
            EmptyView()
        }
    }
}

/// The screen that offers notifications once: after a first case is sent or a friend is added.
struct PushPromptView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        let lang = app.lang
        var title = TypeStyle.ruling
        title.size = 26
        return VStack(spacing: 16) {
            Image(systemName: "bell.badge")
                .font(.system(size: 40))
                .foregroundStyle(Brand.terraInk)
                .accessibilityHidden(true)
            Text(L10n.notifyPermissionTitle(lang))
                .brandText(title)
                .foregroundStyle(Brand.ink)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            Text(L10n.notifyPermissionBody(lang))
                .brandText(.body)
                .foregroundStyle(Brand.ink2)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            Button(L10n.notifyPermissionOn(lang)) { Task { await app.pushPrompt.accept() } }
                .buttonStyle(PrimaryButtonStyle())
            Button(L10n.notifyPermissionLater(lang)) { app.pushPrompt.later() }
                .buttonStyle(GhostButtonStyle())
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Brand.ivory.ignoresSafeArea())
        .onAppear { app.pushPrompt.markShown() }
    }
}

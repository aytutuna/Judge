import SwiftUI

/// Settings > Blocked: everyone the person blocked, with Unblock. A row that would only name
/// someone by account reads "Blocked from a case".
struct BlockedView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        BlockedContent(app: app)
    }
}

private struct BlockedContent: View {
    let app: AppModel
    @State private var model: BlocksModel
    @State private var asking: BlockEntry?

    @MainActor
    init(app: AppModel) {
        self.app = app
        let model = BlocksModel(api: app.api)
        #if DEBUG
        if let shown = ScreenshotState.blocks { model.showForScreenshot(shown) }
        #endif
        _model = State(initialValue: model)
    }

    var body: some View {
        let lang = app.lang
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
                list(lang)
            }
        }
        .background(Brand.ivory.ignoresSafeArea())
        .navigationTitle(L10n.blockListTitle(lang))
        .navigationBarTitleDisplayMode(.inline)
        .clearBar()
        .toast(toastText(lang), problem: model.unblockFailed) {
            model.unblocked = false
            model.unblockFailed = false
        }
        .task { if app.usesNetwork { await model.refresh() } }
        .alert(
            asking.map { L10n.blockUnblockConfirm(lang, name: name($0, lang)) } ?? "",
            isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }),
            presenting: asking
        ) { entry in
            Button(L10n.blockUnblock(lang)) { Task { await model.unblock(entry) } }
            Button(L10n.appCancel(lang), role: .cancel) {}
        } message: { _ in
            Text(L10n.blockUnblockBody(lang))
        }
    }

    private func toastText(_ lang: AppLang) -> String? {
        if model.unblockFailed { return L10n.blockUnblockFailed(lang) }
        return model.unblocked ? L10n.blockUnblocked(lang) : nil
    }

    private func name(_ entry: BlockEntry, _ lang: AppLang) -> String {
        entry.label ?? L10n.blockListFrom(lang)
    }

    private func list(_ lang: AppLang) -> some View {
        List {
            if model.entries.isEmpty {
                Text(L10n.blockListEmpty(lang))
                    .brandText(.body)
                    .foregroundStyle(Brand.muted)
                    .listRowBackground(Color.clear)
            }
            ForEach(model.entries) { entry in
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name(entry, lang))
                            .brandText(.bodyMedium)
                            .foregroundStyle(Brand.ink)
                        if let date = ErrorText.formatDate(entry.createdAt, lang: lang) {
                            Text(L10n.blockSince(lang, date: date))
                                .brandText(.footnote)
                                .foregroundStyle(Brand.muted)
                        }
                    }
                    Spacer(minLength: 8)
                    Button(L10n.blockUnblock(lang)) { asking = entry }
                        .buttonStyle(GhostButtonStyle())
                        .disabled(model.removing.contains(entry.id))
                }
                .listRowBackground(Brand.paper)
            }
        }
        .scrollContentBackground(.hidden)
        .refreshable { await model.refresh() }
    }
}

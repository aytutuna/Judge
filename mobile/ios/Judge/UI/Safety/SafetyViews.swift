import SwiftUI

/// Report (and Block) for a verdict, another side's text or a person, in a small menu.
/// Signed out, a tap asks for sign-in first, as everywhere else.
struct SafetyMenu: View {
    @Environment(AppModel.self) private var app
    let report: ReportTarget
    let block: BlockTarget?
    /// On a round plate in a bar; plain in a row.
    var plate = true
    /// Told after a block went through, so the page can drop what it showed.
    var onBlocked: (@MainActor () async -> Void)?

    @State private var reporting: ReportRequest?
    @State private var askBlock = false

    var body: some View {
        let lang = app.lang
        Menu {
            Button(L10n.reportAction(lang)) {
                app.account.requireSignIn { reporting = ReportRequest(target: report) }
            }
            if block != nil {
                Button(L10n.blockAction(lang), role: .destructive) {
                    app.account.requireSignIn { askBlock = true }
                }
            }
        } label: {
            if plate {
                Image(systemName: "ellipsis")
                    .font(.system(size: 17, weight: .medium))
                    .foregroundStyle(Brand.ink)
                    .roundPlate()
            } else {
                Image(systemName: "ellipsis")
                    .font(.system(size: 17, weight: .medium))
                    .foregroundStyle(Brand.muted)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
        }
        .accessibilityLabel(block == nil ? L10n.reportAction(lang) : L10n.friendsListManage(lang))
        .sheet(item: $reporting) { request in
            ReportSheet(target: request.target, api: app.api)
                .environment(app)
        }
        .alert(blockTitle(lang), isPresented: $askBlock) {
            Button(L10n.blockYes(lang), role: .destructive) { Task { await blockNow(lang) } }
            Button(L10n.appCancel(lang), role: .cancel) {}
        } message: {
            Text(block?.isSide == true ? L10n.blockConfirmBodySide(lang) : L10n.blockConfirmBody(lang))
        }
    }

    private func blockTitle(_ lang: AppLang) -> String {
        guard let block else { return "" }
        return block.isSide ? L10n.blockConfirmTitleSide(lang, label: block.name) : L10n.blockConfirmTitle(lang, name: block.name)
    }

    private func blockNow(_ lang: AppLang) async {
        guard let block else { return }
        do {
            _ = try await app.api.block(block)
            app.showToast(L10n.blockDone(lang))
            await onBlocked?()
        } catch is CancellationError {
        } catch {
            app.showToast(L10n.blockFailed(lang), problem: true)
        }
    }
}

/// The report sheet: a reason, an optional note, and the send.
struct ReportSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var model: ReportModel

    @MainActor
    init(target: ReportTarget, api: JudgeAPI) {
        let model = ReportModel(target: target, api: api)
        #if DEBUG
        if let shown = ScreenshotState.reportPicked { model.showForScreenshot(reason: shown.reason, note: shown.note) }
        #endif
        _model = State(initialValue: model)
    }

    var body: some View {
        let lang = app.lang
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if model.phase == .sent {
                        sent(lang)
                    } else {
                        form(lang)
                    }
                }
                .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Brand.ivory.ignoresSafeArea())
            .navigationTitle(title(lang))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(L10n.appClose(lang)) { dismiss() }
                }
            }
        }
        .presentationDragIndicator(.visible)
    }

    private func title(_ lang: AppLang) -> String {
        model.target.personName.map { L10n.reportTitlePerson(lang, name: $0) } ?? L10n.reportTitle(lang)
    }

    // MARK: - Form

    @ViewBuilder
    private func form(_ lang: AppLang) -> some View {
        Text(L10n.reportLead(lang))
            .brandText(.slotTitle)
            .foregroundStyle(Brand.ink)
        VStack(spacing: 0) {
            ForEach(ReportReason.reasons(forPerson: model.target.isPerson), id: \.self) { reason in
                reasonRow(reason, lang)
            }
        }
        .paperSurface(radius: 16, fill: Brand.paper, border: Brand.line2)
        help(lang)
        VStack(alignment: .leading, spacing: 6) {
            Kicker(text: L10n.reportNoteLabel(lang))
            TextEditor(text: Binding(get: { model.note }, set: { model.note = ReportLimits.clamp($0) }))
                .brandText(.body)
                .foregroundStyle(Brand.ink)
                .scrollContentBackground(.hidden)
                .frame(minHeight: 96)
                .padding(8)
                .background(RoundedRectangle(cornerRadius: Radius.field, style: .continuous).fill(Brand.well))
                .overlay(alignment: .topLeading) {
                    if model.note.isEmpty {
                        Text(L10n.reportNotePlaceholder(lang))
                            .brandText(.body)
                            .foregroundStyle(Brand.muted)
                            .padding(.horizontal, 13)
                            .padding(.vertical, 16)
                            .allowsHitTesting(false)
                    }
                }
            Text(L10n.reportNoteCount(lang, n: String(model.note.utf16.count)))
                .brandText(.footnote)
                .foregroundStyle(Brand.muted)
                .frame(maxWidth: .infinity, alignment: .trailing)
        }
        if case .failed(let error) = model.phase {
            Text(model.failureText(error, lang: lang))
                .brandText(.slotText)
                .foregroundStyle(Brand.danger)
                .fixedSize(horizontal: false, vertical: true)
        }
        Button {
            Task { await model.send() }
        } label: {
            HStack(spacing: 8) {
                if model.phase == .sending { ProgressView().tint(Brand.ivory) }
                Text(model.phase == .sending ? L10n.reportSending(lang) : L10n.reportSubmit(lang))
            }
        }
        .buttonStyle(PrimaryButtonStyle())
        .disabled(!model.canSend)
    }

    private func reasonRow(_ reason: ReportReason, _ lang: AppLang) -> some View {
        let selected = model.reason == reason
        return Button {
            model.reason = reason
        } label: {
            HStack(spacing: 10) {
                Text(reason.text(lang))
                    .brandText(.body)
                    .foregroundStyle(Brand.ink)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                if selected {
                    Image(systemName: "checkmark")
                        .foregroundStyle(Brand.terraInk)
                        .accessibilityHidden(true)
                }
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    /// What picking self-harm or private images adds.
    @ViewBuilder
    private func help(_ lang: AppLang) -> some View {
        if model.reason == .selfHarm {
            VStack(alignment: .leading, spacing: 10) {
                Text(L10n.reportSelfHarmHelp(lang))
                    .brandText(.slotText)
                    .foregroundStyle(Brand.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Button(L10n.cantJudgeSupportAction(lang)) { openURL(CantJudge.helplineURL) }
                    .buttonStyle(GhostButtonStyle())
            }
        } else if model.reason == .intimateImage {
            Text(L10n.reportIntimateHelp(lang))
                .brandText(.slotText)
                .foregroundStyle(Brand.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: - Sent

    @ViewBuilder
    private func sent(_ lang: AppLang) -> some View {
        Text(L10n.reportSent(lang))
            .brandText(.slotTitle)
            .foregroundStyle(Brand.ink)
            .accessibilityAddTraits(.isHeader)
        Text(L10n.reportSentHelp(lang))
            .brandText(.slotText)
            .foregroundStyle(Brand.muted)
        help(lang)
        Button(L10n.appClose(lang)) { dismiss() }
            .buttonStyle(GhostButtonStyle())
    }
}

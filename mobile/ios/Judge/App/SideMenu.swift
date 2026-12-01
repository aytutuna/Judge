import SwiftData
import SwiftUI
import UIKit

extension View {
    /// A bar button on its own round plate, the size of Apple's round
    /// toolbar buttons: glass on iOS 26, a blurred tint before it, since the
    /// bar has no background and the page scrolls under it.
    @ViewBuilder
    func roundPlate(tint: Color? = nil) -> some View {
        if #available(iOS 26.0, *) {
            frame(width: 44, height: 44)
                .glassEffect(.regular.tint(tint).interactive(), in: Circle())
                .contentShape(Circle())
        } else {
            frame(width: 44, height: 44)
                .background(Circle().fill(tint ?? Brand.ink.opacity(0.08)))
                .background(Circle().fill(.regularMaterial))
                .contentShape(Circle())
        }
    }

    /// No bar at all: no background, and on iOS 26 no blur or fade where the
    /// page scrolls under it, so the buttons float on the page.
    @ViewBuilder
    func clearBar() -> some View {
        if #available(iOS 26.0, *) {
            toolbarBackground(.hidden, for: .navigationBar)
                .scrollEdgeEffectHidden(true, for: .top)
        } else {
            toolbarBackground(.hidden, for: .navigationBar)
        }
    }
}

extension ToolbarContent {
    /// iOS 26 merges neighbouring items into one wide glass pill; the round
    /// buttons draw their own plate, so the shared one is dropped.
    @ToolbarContentBuilder
    func ownBackground() -> some ToolbarContent {
        if #available(iOS 26.0, *) {
            self.sharedBackgroundVisibility(.hidden)
        } else {
            self
        }
    }
}

/// Opens the side menu, at the leading end of a root page's bar.
struct MenuButton: View {
    @Environment(AppModel.self) private var app
    @Environment(\.tabShown) private var tabShown
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AccessibilityFocusState private var focused: Bool

    var body: some View {
        Button {
            app.openMenu()
        } label: {
            Image(systemName: "line.3.horizontal")
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(Brand.ink)
                .roundPlate()
        }
        .accessibilityLabel(L10n.navTabs(app.lang))
        .accessibilityFocused($focused)
        .onChange(of: app.menuOpen) { _, open in
            // The panel still confines VoiceOver while it slides out.
            guard !open else { return }
            Task {
                try? await Task.sleep(for: .milliseconds(reduceMotion ? 0 : 300))
                if tabShown { focused = true }
            }
        }
    }
}

/// Starts a new argument, at the trailing end of a root page's bar.
struct ComposeButton: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        Button {
            app.go(.new)
        } label: {
            Image(systemName: "square.and.pencil")
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(Brand.ink)
                .roundPlate()
        }
        .accessibilityLabel(L10n.shellNew(app.lang))
    }
}

/// The verdict screen's trailing bar end, level with the back button: Copy
/// link (not for the writer, who copies from the share sheet) and Share, each
/// on a round plate.
struct VerdictBarTrailing: ToolbarContent {
    let shareURL: URL
    /// The anonymized original headline.
    let shareSubject: String
    let lang: AppLang
    let writer: Bool
    /// The verdict a report is about; no menu without it.
    var reportID: String?

    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            VerdictBarButtons(shareURL: shareURL, shareSubject: shareSubject, lang: lang, writer: writer, reportID: reportID)
        }
        .ownBackground()
    }
}

private struct VerdictBarButtons: View {
    @Environment(AppModel.self) private var app
    let shareURL: URL
    let shareSubject: String
    let lang: AppLang
    let writer: Bool
    let reportID: String?
    @State private var copied = false

    var body: some View {
        HStack(spacing: 0) {
            if !writer {
                Button {
                    UIPasteboard.general.url = shareURL
                    copied = true
                } label: {
                    Image(systemName: copied ? "checkmark" : "link")
                        .font(.system(size: 17, weight: .medium))
                        .foregroundStyle(Brand.ink)
                        .roundPlate()
                }
                .accessibilityLabel(copied ? L10n.copied(lang) : L10n.copyLink(lang))
                .task(id: copied) {
                    guard copied else { return }
                    try? await Task.sleep(for: .seconds(2))
                    if !Task.isCancelled { copied = false }
                }
            }
            ShareLink(item: shareURL, subject: Text(shareSubject), message: Text(L10n.shareText(lang))) {
                Image(systemName: "square.and.arrow.up")
                    .font(.system(size: 17, weight: .medium))
                    .foregroundStyle(Brand.ink)
                    .roundPlate()
            }
            .accessibilityLabel(L10n.share(lang))
            .simultaneousGesture(TapGesture().onEnded { app.analytics.track("share_tapped") })
            if let reportID {
                SafetyMenu(report: .verdict(id: reportID), block: nil)
            }
        }
    }
}

/// The look of the Gamify control: the gamepad on a round plate that lights
/// up when it is on. The label is for VoiceOver only.
private struct GamifyToggleStyle: ToggleStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        let on = configuration.isOn
        return Button {
            configuration.isOn.toggle()
        } label: {
            Image(systemName: "gamecontroller")
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(on ? Brand.rubyInk : Brand.muted)
                .roundPlate(tint: on ? Brand.ruby.opacity(0.22) : nil)
                .background(Circle().fill(Brand.ruby.opacity(on ? 0.4 : 0)).blur(radius: 6))
                .animation(reduceMotion ? nil : .easeOut(duration: 0.15), value: on)
        }
        .buttonStyle(.plain)
        .accessibilityRepresentation {
            Toggle(isOn: configuration.$isOn) { configuration.label }
        }
    }
}

/// Turns the street court on or off, at the trailing end of a root page's bar.
struct GamifyButton: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        Toggle(L10n.shellGamify(app.lang), isOn: Binding(get: { app.gamify }, set: { app.setGamify($0) }))
            .toggleStyle(GamifyToggleStyle())
    }
}

/// A profile picture: their image, else their initial, else a silhouette.
struct ProfileAvatar: View {
    @Environment(AppModel.self) private var app

    /// First letter of the name, or of the email when there is no name.
    static func initial(name: String, email: String) -> String {
        let source = name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? email : name
        let letter = source.trimmingCharacters(in: .whitespacesAndNewlines).prefix(1).uppercased()
        return letter.isEmpty ? "?" : letter
    }

    var body: some View {
        if app.account.isSignedIn {
            let user = app.account.user
            let initial = Self.initial(name: user?.name ?? "", email: user?.email ?? "")
            if let image = user?.image, let url = URL(string: image) {
                AsyncImage(url: url) { phase in
                    if let loaded = phase.image {
                        loaded.resizable().scaledToFill()
                    } else {
                        letter(initial)
                    }
                }
            } else {
                letter(initial)
            }
        } else {
            ZStack {
                Brand.well
                Image(systemName: "person.fill")
                    .font(.system(size: 17))
                    .foregroundStyle(Brand.muted)
            }
        }
    }

    private func letter(_ initial: String) -> some View {
        ZStack {
            Brand.terraInk
            Text(initial)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Brand.paper)
        }
    }
}

/// The leading end of a root page's bar: the menu button.
struct RootBarLeading: ToolbarContent {
    var locked = false

    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) { MenuButton().disabled(locked) }
            .ownBackground()
    }
}

/// The trailing end of a root page's bar: the Gamify button (only where there
/// is a court) and New, each on its own round plate. The profile is in the side menu.
struct RootBarTrailing: ToolbarContent {
    var locked = false
    var gamify = true

    var body: some ToolbarContent {
        // One item, because the bar spaces separate items too far apart.
        ToolbarItem(placement: .topBarTrailing) {
            HStack(spacing: 0) {
                if gamify { GamifyButton() }
                ComposeButton()
            }
            .disabled(locked)
        }
        .ownBackground()
    }
}

/// A remove question: the rows it was opened for, and whether it is a Remove all.
struct RemoveAsk: Equatable {
    var ids: [String]
    var all: Bool

    /// Whether a Remove all that read pages may open its question now: same
    /// search as when it was asked, menu still open, nothing else asked.
    static func mayOpen(asked: String, now: String, menuOpen: Bool, alreadyOpen: Bool) -> Bool {
        menuOpen && !alreadyOpen && asked == now
    }
}

/// What the controls floating over the menu's list measure, so the list's
/// ends can scroll clear of them.
private struct FloatSizes: Equatable, Sendable {
    var top: CGFloat = 0
    var bottom: CGFloat = 0
}

private struct FloatSizesKey: PreferenceKey {
    static let defaultValue = FloatSizes()
    static func reduce(value: inout FloatSizes, nextValue: () -> FloatSizes) {
        let next = nextValue()
        value.top = max(value.top, next.top)
        value.bottom = max(value.bottom, next.bottom)
    }
}

/// A frosted pill for the controls that float over the menu's list: glass on
/// iOS 26, a blurred material before it, and a plain surface when Reduce
/// Transparency is on.
private struct FloatingPill<S: Shape>: ViewModifier {
    let shape: S
    let interactive: Bool
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    @ViewBuilder
    func body(content: Content) -> some View {
        if reduceTransparency {
            content
                .background(shape.fill(Brand.paper))
                .overlay(shape.stroke(Brand.line2, lineWidth: 1))
        } else if #available(iOS 26.0, *) {
            content.glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
        } else {
            content
                .background(shape.fill(.regularMaterial))
                .overlay(shape.stroke(Brand.line2, lineWidth: 1))
                .shadow(color: Brand.shadow(0.12, dark: 0.35), radius: 8, y: 2)
        }
    }
}

private struct FloatingRow: ViewModifier {
    let floating: Bool
    let selected: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if floating {
            content
                .floatingPill(in: Capsule())
                .overlay { if selected { Capsule().stroke(Brand.terraInk, lineWidth: 1.5) } }
        } else {
            content
        }
    }
}

private extension View {
    func floatingPill<S: Shape>(in shape: S, interactive: Bool = true) -> some View {
        modifier(FloatingPill(shape: shape, interactive: interactive))
    }
}

/// The panel the menu button slides in: the Verdicts and the Links (cases
/// sent and received) in one list that scrolls under New and a search field
/// at the top and the profile and Settings at the bottom, which float over it.
struct SideMenu: View {
    @Environment(AppModel.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.layoutDirection) private var layoutDirection
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Query(sort: \SavedVerdict.createdAt, order: .reverse) private var saved: [SavedVerdict]
    @Query private var cachedRows: [HistoryCacheRow]
    @State private var pull: CGFloat = 0
    @GestureState private var dragging = false
    @State private var profileOpen = false
    @State private var confirmSignOut = false
    /// The one open remove question, with the rows it was opened for.
    @State private var ask: RemoveAsk?
    @State private var loadingAll = false
    @State private var loadTask: Task<Void, Never>?
    /// Search paging gave up (a page failed); the list says so with a Retry.
    @State private var searchStopped = false
    @State private var retryTask: Task<Void, Never>?
    @State private var verdictsFolded = false
    @State private var linksFolded = false
    @State private var query = ""
    @FocusState private var searchFocused: Bool
    /// Room the list leaves for the floating controls; measured, so large text and the open profile fit.
    @State private var topInset: CGFloat = 72
    @State private var bottomInset: CGFloat = 130
    /// Rows near the end that are on screen.
    @State private var tailShown: Set<String> = []
    /// Where the sides of the owner's waiting links stand, by case id, while the menu is open.
    @State private var live: [String: [CaseLiveSide]] = [:]
    @Environment(\.scenePhase) private var scenePhase
    @AccessibilityFocusState private var focusFirst: Bool

    private var settle: Duration { .milliseconds(reduceMotion ? 0 : 300) }

    private static let rowType = TypeStyle(face: .inter, weight: 500, size: 16, lineHeight: 1.3)
    private static let recentType = TypeStyle(face: .inter, weight: 400, size: 14, lineHeight: 1.3, textStyle: .subheadline)
    private static let stateType = TypeStyle(face: .inter, weight: 600, size: 12.5, lineHeight: 1.3, textStyle: .footnote)
    private static let headingType = TypeStyle(face: .inter, weight: 700, size: 13, lineHeight: 1.3, tracking: 0.04, textStyle: .footnote, maxScale: 1.6)
    /// While searching, pages are read until this many rows are in.
    private static let searchCap = 500

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                if app.menuOpen {
                    Button(action: close) {
                        Color(light: UIColor(hex: PaletteHex.ink, alpha: 0.28), dark: UIColor(white: 0, alpha: 0.5))
                            .ignoresSafeArea()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(L10n.appClose(app.lang))
                    // Hardware Escape clears the search first and closes the menu on the next press.
                    Button(action: escape) { EmptyView() }
                        .keyboardShortcut(.cancelAction)
                        .frame(width: 0, height: 0)
                        .accessibilityHidden(true)
                    .transition(.opacity)
                    panel(width: min(300, geo.size.width * 0.85), height: geo.size.height)
                        .transition(.move(edge: .leading))
                }
            }
        }
        .allowsHitTesting(app.menuOpen)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.24), value: app.menuOpen)
        .onChange(of: app.menuOpen) { _, open in
            if open {
                pull = 0
            } else {
                profileOpen = false; live = [:]; query = ""; searchFocused = false
                loadTask?.cancel(); retryTask?.cancel(); ask = nil
            }
        }
        .onChange(of: app.home.path.count) { close() }
        .onChange(of: app.home.isJudging) { _, judging in
            if judging { close() }
        }
        .alert(L10n.appAccountSignOutConfirm(app.lang), isPresented: $confirmSignOut) {
            Button(L10n.accountSignOut(app.lang), role: .destructive) {
                close()
                Task { await app.account.signOut() }
            }
            Button(L10n.appCancel(app.lang), role: .cancel) {}
        }
        .confirmationDialog(
            HistoryLabels.removeConfirm(currentEntries.filter { Set(ask?.ids ?? []).contains($0.id) }, lang: app.lang),
            isPresented: Binding(get: { ask != nil }, set: { if !$0 { ask = nil } }),
            titleVisibility: .visible
        ) {
            Button(ask?.all == true ? L10n.appHistoryRemoveAll(app.lang) : L10n.appHistoryDelete(app.lang), role: .destructive) { remove(ask?.ids ?? []) }
            Button(L10n.appCancel(app.lang), role: .cancel) {}
        }
    }

    private var currentEntries: [HistoryEntry] {
        HistoryEntry.current(app: app, rows: cachedRows, saved: saved)
    }

    private var searching: Bool {
        !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Reads pages while a search is on, since a match can sit on one not loaded yet.
    private func readPagesForSearch(debounce: Bool = true) async {
        guard searching else { return }
        searchStopped = false
        // A keystroke starts a new task, which cancels this wait.
        if debounce { try? await Task.sleep(for: .milliseconds(250)) }
        let list = app.historyList
        while !Task.isCancelled, let at = list.next, currentEntries.count < Self.searchCap {
            // A refresh or another page is in flight: wait for it, then go on.
            if list.loading || list.loadingMore {
                try? await Task.sleep(for: .milliseconds(100))
                continue
            }
            await list.loadMore(user: app.historyUser)
            if list.next == at { break }
        }
        // Left with pages to read and not cancelled: a page failed.
        if !Task.isCancelled { searchStopped = list.next != nil && currentEntries.count < Self.searchCap }
    }

    /// Opens a question about one row, unless Remove all is reading pages or another question is open.
    private func askOne(_ id: String) {
        guard !loadingAll, ask == nil else { return }
        ask = RemoveAsk(ids: [id], all: false)
    }

    private func escape() {
        if searching { query = "" } else { close() }
    }

    private func refresh(force: Bool = false) {
        let list = app.historyList
        let user = app.historyUser
        let enabled = app.account.features.history
        Task { await list.refresh(user: user, enabled: enabled, force: force) }
    }

    /// The owner's links still waiting on someone.
    private func isWaitingLink(_ entry: HistoryEntry, now: Date) -> Bool {
        guard case .account(let item) = entry else { return false }
        return item.isCase && !item.isRespondent && HistoryLabels.state(item, now: now) == .waiting
    }

    /// Reads where the waiting links stand; a link that dropped out of the
    /// answer or gained an answered side changes the list, so it is read again.
    private func pollLive() async {
        guard let cases = try? await app.api.liveCases() else { return }
        let fresh = Dictionary(cases.map { ($0.id, $0.sides) }, uniquingKeysWith: { first, _ in first })
        let moved = live.contains { id, old in
            guard let sides = fresh[id] else { return true }
            return CaseLogic.answeredCount(sides) > CaseLogic.answeredCount(old)
        }
        live = fresh
        if moved { refresh(force: true) }
    }

    private func remove(_ keys: [String]) {
        let wanted = Set(keys)
        let picked = currentEntries.filter { wanted.contains($0.id) }
        let list = app.historyList
        let user = app.historyUser
        let enabled = app.account.features.history
        Task { _ = await list.remove(picked, user: user, enabled: enabled) }
    }

    /// Asks about every link or every verdict, not just those on the pages loaded so far.
    private func removeAll(links: Bool) {
        let list = app.historyList
        let user = app.historyUser
        // A search has been reading pages already, and removes only what matches.
        let asked = searching ? query : ""
        guard !loadingAll, ask == nil else { return }
        loadingAll = true
        loadTask = Task {
            defer { loadingAll = false }
            var cursor = asked.isEmpty ? list.next : nil
            while let at = cursor, !Task.isCancelled {
                await list.loadMore(user: user)
                if list.next == at { break }
                cursor = list.next
            }
            // The menu closed or the search changed while pages loaded, or another question opened.
            guard !Task.isCancelled,
                  RemoveAsk.mayOpen(asked: asked, now: searching ? query : "", menuOpen: app.menuOpen, alreadyOpen: ask != nil)
            else { return }
            // From the store, not the @Query rows: those may not show the last page yet.
            let stored = HistoryEntry.stored(history: app.history, user: app.historyUser, cutoff: list.cutoff)
            let ids = HistoryEntry.filter(stored, query: asked, lang: app.lang)
                .filter { $0.isCase == links && $0.removable }.map(\.id)
            ask = RemoveAsk(ids: ids, all: true)
        }
    }

    private func panel(width: CGFloat, height: CGFloat) -> some View {
        let lang = app.lang
        let list = app.historyList
        let everything = currentEntries
        let entries = HistoryEntry.filter(everything, query: query, lang: lang)
        let verdicts = entries.filter { !$0.isCase }
        let links = entries.filter(\.isCase)
        let shown = verdicts + links
        let shownCount = (verdictsFolded ? 0 : verdicts.count) + (linksFolded ? 0 : links.count)
        let now = list.now()
        let thinking = entries.contains { entry in
            if case .account(let item) = entry { return item.historyState?.thinking == true }
            return false
        }
        let watching = app.menuOpen && scenePhase == .active && links.contains { isWaitingLink($0, now: now) }
        return ZStack {
            floatingTop(lang, width: width)
                .zIndex(1)
            List {
                if let notice = list.notice {
                    Text(noticeText(notice, lang: lang))
                        .brandText(.footnote)
                        .foregroundStyle(Brand.danger)
                        .padding(.horizontal, 12)
                        .simultaneousGesture(closeDrag(width))
                        .menuListRow()
                }
                if !verdicts.isEmpty {
                    heading(L10n.navVerdicts(lang), id: "menu.heading.verdicts", folded: $verdictsFolded,
                            removeAll: verdicts.contains(where: \.removable) ? { removeAll(links: false) } : nil)
                        .simultaneousGesture(closeDrag(width))
                        .menuListRow()
                    if !verdictsFolded {
                        ForEach(verdicts) { entry in
                            entryRow(entry, entries: shown, width: width, lang: lang, now: now)
                        }
                    }
                }
                if !links.isEmpty {
                    heading(L10n.navLinks(lang), id: "menu.heading.links", folded: $linksFolded,
                            removeAll: links.contains(where: \.removable) ? { removeAll(links: true) } : nil)
                        .simultaneousGesture(closeDrag(width))
                        .menuListRow()
                    if !linksFolded {
                        ForEach(links) { entry in
                            entryRow(entry, entries: shown, width: width, lang: lang, now: now)
                        }
                    }
                }
                if searching, !everything.isEmpty, entries.isEmpty {
                    Group {
                        if list.next != nil, searchStopped {
                            loadFailed(lang) {
                                retryTask?.cancel()
                                retryTask = Task { await readPagesForSearch(debounce: false) }
                            }
                        } else if list.next != nil, everything.count < Self.searchCap {
                            ProgressView().tint(Brand.muted)
                        } else {
                            Text(L10n.shellNoMatches(lang))
                                .brandText(.footnote)
                                .foregroundStyle(Brand.muted)
                                .padding(.horizontal, 12)
                                .padding(.top, 8)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .simultaneousGesture(closeDrag(width))
                    .menuListRow()
                }
                if everything.isEmpty {
                    if list.loading {
                        ProgressView().tint(Brand.muted)
                            .frame(maxWidth: .infinity)
                            .padding(.top, 16)
                            .simultaneousGesture(closeDrag(width))
                            .menuListRow()
                    } else if list.failed {
                        loadFailed(lang).simultaneousGesture(closeDrag(width)).menuListRow()
                    } else {
                        Text(L10n.appHistoryEmpty(lang))
                            .brandText(.footnote)
                            .foregroundStyle(Brand.muted)
                            .padding(.horizontal, 12)
                            .padding(.top, 8)
                            .simultaneousGesture(closeDrag(width))
                            .menuListRow()
                        if !app.account.isSignedIn {
                            Button(L10n.shellLocalSignIn(lang)) {
                                app.menuOpen = false
                                app.account.presentSignIn()
                            }
                            .buttonStyle(GhostButtonStyle())
                            .frame(maxWidth: .infinity)
                            .simultaneousGesture(closeDrag(width))
                            .menuListRow()
                        }
                    }
                } else if list.failed {
                    loadFailed(lang).simultaneousGesture(closeDrag(width)).menuListRow()
                }
                if list.next != nil, !searching {
                    Group {
                        if list.loadingMore {
                            ProgressView().tint(Brand.muted)
                        } else {
                            Button(L10n.shellLoadMore(lang)) {
                                Task { await list.loadMore(user: app.historyUser) }
                            }
                            .buttonStyle(GhostButtonStyle())
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .simultaneousGesture(closeDrag(width))
                    .menuListRow()
                }
                if entries.contains(where: \.isPhone) {
                    Text(L10n.appHistoryPhoneOnlyNote(lang))
                        .brandText(.footnote)
                        .foregroundStyle(Brand.muted)
                        .padding(.horizontal, 12)
                        .padding(.top, 8)
                        .simultaneousGesture(closeDrag(width))
                        .menuListRow()
                }
                // The list's own empty area takes the touch itself, so a plain row stands in
                // for it. It only fills what the rows leave, or the list would always scroll.
                Color.clear
                    .frame(height: max(0, height - 42 - topInset - bottomInset - Self.rowsHeight(shownCount)))
                    .contentShape(Rectangle())
                    .simultaneousGesture(closeDrag(width))
                    .menuListRow()
                    .accessibilityHidden(true)
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
            .contentMargins(.top, topInset, for: .scrollContent)
            .contentMargins(.bottom, bottomInset, for: .scrollContent)
            .task(id: query) { await readPagesForSearch() }
            .onChange(of: query) {
                // A confirm names rows picked for one query.
                if ask?.all == true { ask = nil }
                retryTask?.cancel()
            }
            // A page of rows the phone already had doesn't grow the list, so no
            // new row appears: keep going while the end is on screen.
            .onChange(of: list.next) { _, next in
                guard next != nil, !tailShown.isDisjoint(with: shown.suffix(3).map(\.id)) else { return }
                Task { await list.loadMore(user: app.historyUser) }
            }
            .refreshable { await list.refresh(user: app.historyUser, enabled: app.account.features.history, force: true) }
            VStack(spacing: 8) {
                if profileOpen { profileItems(lang) }
                profile(lang)
                row(.settings, title: L10n.appTabSettings(lang), icon: "gearshape", floating: true)
            }
            .padding(.top, 8)
            .contentShape(Rectangle())
            .simultaneousGesture(closeDrag(width))
            .onChange(of: profileOpen) { _, open in
                // The counts on the Friends row come from the server.
                guard open, app.usesNetwork, app.account.isSignedIn, app.account.ageCleared else { return }
                Task { await app.friends.refresh() }
            }
            .background(GeometryReader { geo in
                Color.clear.preference(key: FloatSizesKey.self, value: FloatSizes(bottom: geo.size.height))
            })
            .frame(maxHeight: .infinity, alignment: .bottom)
            .zIndex(1)
        }
        .onPreferenceChange(FloatSizesKey.self) { sizes in
            MainActor.assumeIsolated {
                if sizes.top > 0 { topInset = sizes.top }
                if sizes.bottom > 0 { bottomInset = sizes.bottom }
            }
        }
        // While the judges work on a row, the list is read again now and then.
        .task(id: thinking) {
            guard thinking else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: HistoryListModel.pollEvery)
                if Task.isCancelled { return }
                await list.refresh(user: app.historyUser, enabled: app.account.features.history, force: true)
            }
        }
        .task(id: watching) {
            guard watching else { return }
            while !Task.isCancelled {
                await pollLive()
                try? await Task.sleep(for: .seconds(3))
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 20)
        .padding(.bottom, 22)
        .frame(width: width)
        .frame(maxHeight: .infinity)
        .background(Brand.ivory2.ignoresSafeArea().gesture(closeDrag(width)))
        .offset(x: layoutDirection == .rightToLeft ? pull : -pull)
        .onChange(of: dragging) { _, active in
            // A cancelled drag never reaches onEnded.
            if !active, app.menuOpen {
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { pull = 0 }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape) { close() }
        .onAppear {
            refresh()
            Task {
                try? await Task.sleep(for: settle)
                focusFirst = true
            }
        }
        .onChange(of: app.historyUser) { _, _ in refresh(force: true) }
        .onDisappear { focusFirst = false }
    }

    /// New and the search field, floating at the top; stacked once the text is very large.
    private func floatingTop(_ lang: AppLang, width: CGFloat) -> some View {
        let stacked = dynamicTypeSize.isAccessibilitySize
        let layout = stacked ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
        return layout {
            row(.new, title: L10n.appTabNew(lang), floating: true, fill: stacked)
                .accessibilityFocused($focusFirst)
                .simultaneousGesture(closeDrag(width))
            searchField(lang)
        }
        .padding(.bottom, 8)
        .background(GeometryReader { geo in
            Color.clear.preference(key: FloatSizesKey.self, value: FloatSizes(top: geo.size.height))
        })
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private func searchField(_ lang: AppLang) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(Brand.muted)
                .accessibilityHidden(true)
            TextField("", text: $query, prompt: Text(L10n.shellSearch(lang)).foregroundStyle(Brand.placeholder))
                .focused($searchFocused)
                .submitLabel(.search)
                .onSubmit { searchFocused = false }
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .brandText(.body)
                .foregroundStyle(Brand.ink)
                .accessibilityLabel(L10n.shellSearch(lang))
                .accessibilityIdentifier("menu.search")
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 17))
                        .foregroundStyle(Brand.muted)
                        .frame(width: 32, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(L10n.homeClear(lang))
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, query.isEmpty ? 14 : 4)
        .frame(maxWidth: .infinity, minHeight: 48)
        .floatingPill(in: Capsule(), interactive: false)
    }

    private func row(_ tab: RootTab, title: String, icon: String? = nil, floating: Bool = false, fill: Bool = true) -> some View {
        let selected = app.tab == tab
        return Button {
            app.menuOpen = false
            app.go(tab)
        } label: {
            HStack(spacing: 12) {
                if let icon {
                    Image(systemName: icon)
                        .font(.system(size: 18))
                        .frame(width: 36)
                        .accessibilityHidden(true)
                }
                Text(title)
                    .brandText(Self.rowType)
                    .multilineTextAlignment(.leading)
            }
            .foregroundStyle(Brand.ink)
            .padding(.horizontal, floating ? 18 : 12)
            .padding(.vertical, 6)
            .frame(maxWidth: fill ? .infinity : nil, minHeight: 48, alignment: .leading)
            .background {
                if selected && !floating {
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(Brand.paper)
                        .shadow(color: Brand.shadow(0.1, dark: 0.3), radius: 1.5, y: 1)
                }
            }
            .modifier(FloatingRow(floating: floating, selected: selected))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    /// A generous guess at the height of the rows and headings shown, so the
    /// filler never pushes the list past the panel.
    private static func rowsHeight(_ count: Int) -> CGFloat { 180 + CGFloat(count) * 72 }

    private func heading(_ title: String, id: String, folded: Binding<Bool>, removeAll: (() -> Void)? = nil) -> some View {
        HStack(spacing: 8) {
            Button {
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { folded.wrappedValue.toggle() }
            } label: {
                HStack(spacing: 6) {
                    Text(title)
                        .brandText(Self.headingType)
                        .foregroundStyle(Brand.muted)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(Brand.muted)
                        .rotationEffect(.degrees(folded.wrappedValue ? 0 : 90))
                        .accessibilityHidden(true)
                    Spacer(minLength: 0)
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier(id)
            if let removeAll {
                Button(action: removeAll) {
                    Text(L10n.appHistoryRemoveAll(app.lang))
                        .brandText(Self.stateType)
                        .foregroundStyle(Brand.danger)
                        .padding(.leading, 12)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier(id + ".removeAll")
            }
        }
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .overlay(alignment: .bottom) { Rectangle().fill(Brand.line).frame(height: 1) }
        .padding(.top, 8)
    }

    /// One verdict or link as its own card: green when the ruling went the viewer's
    /// way, red when it went the other's. The result words stay under the
    /// title so colour is never the only signal.
    private func recent(_ entry: HistoryEntry, lang: AppLang, now: Date) -> some View {
        let tone = entry.tone(now: now)
        var muted = false
        if case .account(let item) = entry { muted = HistoryLabels.muted(item, now: now) }
        var status = entry.status(lang: lang, now: now)
        if case .account(let item) = entry, isWaitingLink(entry, now: now), let sides = live[item.id],
           let label = CaseLogic.liveLabel(sides, lang: lang) {
            status = label
        }
        let (fill, edge, words): (Color, Color, Color) = switch tone {
        case .yours: (Brand.sageTint, Brand.sageStrong, Brand.sageInk)
        case .theirs: (Brand.terraTint, Brand.terra, Brand.terraInk)
        default: (Brand.paper, Brand.line2, Brand.muted)
        }
        return Button {
            app.menuOpen = false
            Task {
                await app.openRecent(entry)
            }
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.title(lang: lang))
                    .brandText(Self.recentType)
                    .foregroundStyle(Brand.ink)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                if let status {
                    Text(status)
                        .brandText(Self.stateType)
                        .foregroundStyle(words)
                        .lineLimit(1)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
            .paperSurface(radius: 12, fill: fill, border: edge)
            .opacity(muted ? 0.6 : 1)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!entry.opens)
        .accessibilityIdentifier(entry.isCase ? "menu.link" : "menu.verdict")
    }

    /// A card with delete on a swipe and a long press, where the entry can
    /// be removed. A full swipe asks the same question the long press does.
    @ViewBuilder
    private func entryRow(_ entry: HistoryEntry, entries: [HistoryEntry], width: CGFloat, lang: AppLang, now: Date) -> some View {
        let card = recent(entry, lang: lang, now: now)
            .menuListRow()
            .onAppear {
                guard let index = entries.firstIndex(where: { $0.id == entry.id }), index >= entries.count - 3 else { return }
                tailShown.insert(entry.id)
                if app.historyList.next != nil {
                    Task { await app.historyList.loadMore(user: app.historyUser) }
                }
            }
            .onDisappear { tailShown.remove(entry.id) }
        if entry.removable {
            card
                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                    // No destructive role: that would take the row away before the question is answered.
                    Button { askOne(entry.id) } label: {
                        Image(systemName: "trash")
                    }
                    .disabled(loadingAll)
                    .tint(Brand.danger)
                    .accessibilityLabel(L10n.appHistoryDelete(lang))
                }
                .contextMenu {
                    Button(role: .destructive) { askOne(entry.id) } label: {
                        Label(L10n.appHistoryDelete(lang), systemImage: "trash")
                    }
                    .disabled(loadingAll)
                }
        } else {
            card.simultaneousGesture(closeDrag(width))
        }
    }

    private func loadFailed(_ lang: AppLang, retry: (() -> Void)? = nil) -> some View {
        VStack(spacing: 10) {
            Text(L10n.shellLoadFailed(lang))
                .brandText(.footnote)
                .foregroundStyle(Brand.danger)
                .multilineTextAlignment(.center)
            Button(L10n.caseRetry(lang)) { if let retry { retry() } else { refresh(force: true) } }
                .buttonStyle(GhostButtonStyle())
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 8)
    }

    private func noticeText(_ notice: HistoryListModel.Notice, lang: AppLang) -> String {
        switch notice {
        case .offline: return L10n.appHistoryOfflineRemove(lang)
        case .removeFailed(let n): return L10n.appHistoryRemoveFailed(lang, n: n)
        case .rateLimited(let error): return ErrorText.message(error, lang: lang)
        case .openFailed: return L10n.errorFallback(lang)
        case .loadMoreFailed: return L10n.shellLoadFailed(lang)
        }
    }

    /// The picture and name of the account; it opens Pricing, Sign in or Sign out.
    private func profile(_ lang: AppLang) -> some View {
        let user = app.account.isSignedIn ? app.account.user : nil
        let name = user.map { $0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? $0.email : $0.name } ?? L10n.navAccount(lang)
        return Button {
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { profileOpen.toggle() }
        } label: {
            HStack(spacing: 12) {
                ProfileAvatar()
                    .frame(width: 44, height: 44)
                    .clipShape(Circle())
                Text(name)
                    .brandText(Self.rowType)
                    .foregroundStyle(Brand.ink)
                    .lineLimit(1)
                Spacer(minLength: 0)
                Image(systemName: profileOpen ? "chevron.up" : "chevron.down")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Brand.muted)
                    .accessibilityHidden(true)
            }
            .padding(.leading, 6)
            .padding(.trailing, 18)
            .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
            .floatingPill(in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L10n.navAccount(lang))
        .accessibilityValue(user == nil ? "" : name)
        .accessibilityAddTraits(profileOpen ? .isSelected : [])
    }

    private func profileItems(_ lang: AppLang) -> some View {
        VStack(spacing: 0) {
            profileItem(L10n.friendsTitle(lang), badge: app.friends.incomingCount + app.friends.casesWaiting) {
                app.menuOpen = false
                app.openFriends()
            }
            if !app.account.isSignedIn {
                profileItem(L10n.navPricing(lang)) {
                    app.menuOpen = false
                    app.openPricing()
                }
            } else if app.hasPlan {
                profileItem(L10n.billingTitle(lang)) {
                    app.menuOpen = false
                    app.openSettingsPage(.billing)
                }
                profileItem(L10n.usageTitle(lang)) {
                    app.menuOpen = false
                    app.openSettingsPage(.usage)
                }
            } else {
                profileItem(L10n.upgradeAction(lang)) {
                    app.menuOpen = false
                    app.openSettingsPage(.upgrade)
                }
            }
            if app.account.isSignedIn {
                profileItem(L10n.navSignOut(lang), destructive: true) { confirmSignOut = true }
            } else {
                profileItem(L10n.navSignIn(lang)) {
                    app.menuOpen = false
                    app.account.presentSignIn()
                }
            }
        }
        .padding(.vertical, 4)
        .floatingPill(in: RoundedRectangle(cornerRadius: 24, style: .continuous), interactive: false)
    }

    private func profileItem(_ title: String, destructive: Bool = false, badge: Int = 0, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Text(title)
                    .brandText(Self.rowType)
                    .foregroundStyle(destructive ? Brand.danger : Brand.ink)
                if badge > 0 {
                    Text(verbatim: String(badge))
                        .brandText(.micro)
                        .foregroundStyle(Brand.paper)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(Brand.terraInk))
                        .accessibilityLabel(String(badge))
                }
            }
            .padding(.horizontal, 20)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    /// Dragging the panel toward its edge closes it. It is left off the rows
    /// that swipe to remove, whose own leftward swipe it would fight.
    private func closeDrag(_ width: CGFloat) -> some Gesture {
        DragGesture(coordinateSpace: .global)
            .updating($dragging) { _, state, _ in state = true }
            .onChanged { pull = max(0, closing($0.translation.width)) }
            .onEnded { value in
                if closing(value.predictedEndTranslation.width) > width / 2 { close() }
            }
    }

    /// How far a drag has moved toward the panel's own edge.
    private func closing(_ dx: CGFloat) -> CGFloat {
        layoutDirection == .rightToLeft ? dx : -dx
    }

    private func close() {
        app.menuOpen = false
    }
}

extension AppModel {
    /// Goes to a tab. The hidden pages keep the keyboard otherwise.
    func go(_ target: RootTab) {
        if target != tab { dismissKeyboard() }
        select(target)
    }

    /// The Pricing page, under Settings so Back lands on the list.
    func openPricing() {
        go(.settings)
        settingsPath = [.pricing]
    }

    /// A page under Settings (Upgrade, Billing, Usage), so Back lands on the list.
    func openSettingsPage(_ route: SettingsRoute) {
        go(.settings)
        settingsPath = [route]
    }

    /// Friends: signed out, sign-in first.
    func openFriends() {
        account.requireSignIn { [weak self] in
            self?.menuOpen = false
            self?.openSettingsPage(.friends)
        }
    }

    func openMenu() {
        dismissKeyboard()
        menuOpen = true
    }

    /// A menu row: opens on its page from a fresh New tab.
    func openRecent(_ entry: HistoryEntry) async {
        go(.new)
        await openHistory(entry)
    }

    private func dismissKeyboard() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
}

extension View {
    /// A row of the menu's list: no separator or background, and the card's
    /// own spacing.
    fileprivate func menuListRow() -> some View {
        listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
    }
}

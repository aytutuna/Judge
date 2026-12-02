import SwiftData
import SwiftUI

@main
struct JudgeApp: App {
    @UIApplicationDelegateAdaptor(PushDelegate.self) private var pushDelegate
    private let container: ModelContainer
    @State private var app: AppModel
    private let sceneLive: Bool

    init() {
        #if DEBUG
        if let screenshot = ScreenshotState.fromLaunchArguments() {
            let container = HistoryContainer.inMemory()
            self.container = container
            let model = screenshot.makeModel(container: container)
            model.tab = screenshot.tab
            _app = State(initialValue: model)
            sceneLive = false
            return
        }
        #endif
        let config = AppConfig.load()
        // Hosted unit tests launch the app too; their runs stay out of the counts
        // and out of the crash reports.
        let testing = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
        if !testing { CrashReporting.start(config) }
        let container = HistoryContainer.make()
        self.container = container
        let model = AppModel(config: config, container: container, analyticsFile: Analytics.defaultFile, sendsUsageEvents: !testing, storeCountry: testing ? nil : StoreCountry.current)
        _app = State(initialValue: model)
        PushDelegate.app = model
        sceneLive = true
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .environment(\.sceneLive, sceneLive)
                .modelContainer(container)
                .tint(Brand.terraInk)
        }
    }
}

enum RootTab: Hashable {
    case new, settings
}

struct RootView: View {
    @Environment(AppModel.self) private var app
    @State private var showLaunchMark = true
    @State private var cameFromBackground = true
    @State private var ageWindow = AgeGateWindow()
    #if DEBUG
    @State private var showReport = ScreenshotState.reportTarget != nil
    #endif
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        let lang = app.lang
        @Bindable var account = app.account
        ZStack {
            page(.new) { HomeTab() }
            page(.settings) { SettingsView() }
        }
        .accessibilityHidden(app.menuOpen)
        .overlay { SideMenu() }
        .toast(app.toastText, problem: app.toastIsProblem) { app.toastText = nil }
        .background(Brand.ivory.ignoresSafeArea())
        .accessibilityHidden(ageCovered)
        .dismissesKeyboard(closeLabel: L10n.appClose(lang))
        .environment(\.pageCovered, app.menuOpen || account.isSignInPresented || app.sheetOpen || ageCovered)
        .sheet(isPresented: $account.isSignInPresented, onDismiss: {
            app.account.signInDismissed()
            app.signInClosed()
        }) {
            SignInView()
                .environment(app)
                .presentationDragIndicator(.visible)
        }
        .task {
            await app.account.start()
            // A verdict accepted before the app was killed is in the list by now.
            if app.home.hasSavedVerdict {
                await app.historyList.refresh(user: app.historyUser, enabled: app.account.features.history, force: true)
            }
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            if phase == .active {
                app.analytics.becameActive()
                Task { await app.account.retryAppleCode() }
                if cameFromBackground {
                    cameFromBackground = false
                    Task { await app.push.becameActive() }
                }
            }
            if phase == .background {
                cameFromBackground = true
                app.analytics.enteredBackground()
            }
        }
        .onChange(of: app.account.isSignedIn) { _, signedIn in
            if signedIn { app.analytics.track("sign_in_completed") }
        }
        .onOpenURL { url in open(url) }
        .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
            if let url = activity.webpageURL { open(url) }
        }
        .sheet(isPresented: Binding(get: { app.agreement.asking }, set: { if !$0 { app.agreement.cancel() } })) {
            AgreementSheet()
                .environment(app)
                .presentationDragIndicator(.visible)
        }
        .sheet(isPresented: Binding(get: { app.pushPrompt.isPresented }, set: { if !$0 { app.pushPrompt.later() } })) {
            PushPromptView()
                .environment(app)
                .presentationDetents([.medium])
                .presentationDragIndicator(.visible)
        }
        #if DEBUG
        .sheet(isPresented: $showReport) {
            if let target = ScreenshotState.reportTarget {
                ReportSheet(target: target, api: app.api)
                    .environment(app)
            }
        }
        #endif
        // Outside the sheets, so they follow the app's language too.
        .environment(\.locale, lang.locale)
        .environment(\.layoutDirection, lang.isRTL ? .rightToLeft : .leftToRight)
        .preferredColorScheme(app.appearance.colorScheme)
        .onChange(of: ageCovered, initial: true) { _, covered in
            ageWindow.show(covered, app: app)
        }
        .onChange(of: app.account.needsPlatformAge(onSignIn: false), initial: true) { _, needed in
            // A signed-in account asks the phone once per launch.
            if needed { Task { await app.account.checkPlatformAge() } }
        }
        .overlay {
            // The first frame repeats the launch screen, then fades into Home.
            if showLaunchMark {
                ZStack {
                    Brand.ivory.ignoresSafeArea()
                    Image("LaunchMark").accessibilityHidden(true)
                }
                .transition(.opacity)
                .task {
                    try? await Task.sleep(for: .milliseconds(reduceMotion ? 0 : 350))
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.35)) { showLaunchMark = false }
                }
            }
        }
    }

    /// Both tabs stay alive, so their pages and scroll positions survive
    /// a switch; the others are only hidden.
    private func page<Content: View>(_ tab: RootTab, @ViewBuilder content: () -> Content) -> some View {
        let shown = app.tab == tab
        return content()
            .environment(\.pageTab, tab)
            .environment(\.tabShown, shown)
            .opacity(shown ? 1 : 0)
            .allowsHitTesting(shown)
            .accessibilityHidden(!shown)
    }

    /// The age gate is up, unless the phone's own prompt may still be on
    /// screen (the gate would cover it).
    private var ageCovered: Bool {
        app.account.ageGate != .none && !app.account.platformPrompting
            && !app.account.needsPlatformAge(onSignIn: false)
    }

    /// An okjudge.com link: an invite opens its answer page, a case its page.
    private func open(_ url: URL) {
        guard let link = AppLink.parse(url, site: app.config.shareBaseURL) else { return }
        app.open(link)
    }
}

private struct PageTabKey: EnvironmentKey {
    static let defaultValue = RootTab.new
}

private struct TabShownKey: EnvironmentKey {
    static let defaultValue = true
}

private struct PageCoveredKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// The tab a page lives in.
    var pageTab: RootTab {
        get { self[PageTabKey.self] }
        set { self[PageTabKey.self] = newValue }
    }

    /// Whether that tab is the selected one. A hidden tab keeps running, so
    /// polling and the 3D scene check this.
    var tabShown: Bool {
        get { self[TabShownKey.self] }
        set { self[TabShownKey.self] = newValue }
    }

    /// The side menu, a sheet or the age gate is over the pages, so what
    /// only animates for show can rest.
    var pageCovered: Bool {
        get { self[PageCoveredKey.self] }
        set { self[PageCoveredKey.self] = newValue }
    }
}

extension View {
    /// Runs when the page is on screen in the selected tab: at appearing, or
    /// when its tab is picked while the page is still on top of its stack,
    /// since a tab's pages stay alive while hidden.
    func onTabAppear(perform action: @escaping () -> Void) -> some View {
        modifier(TabAppear(action: action))
    }
}

private struct TabAppear: ViewModifier {
    @Environment(AppModel.self) private var app
    @Environment(\.pageTab) private var tab
    let action: () -> Void
    @State private var onTop = false
    /// The tab was left since the page last ran the action.
    @State private var away = false

    func body(content: Content) -> some View {
        content
            .onAppear {
                onTop = true
                away = app.tab != tab
                if !away { action() }
            }
            .onDisappear { onTop = false }
            .onChange(of: app.tab) { _, selected in
                guard selected == tab else {
                    away = true
                    return
                }
                // A page that was covered runs from onAppear when it is
                // uncovered instead.
                if away, onTop {
                    away = false
                    action()
                }
            }
    }
}

private struct HomeTab: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        @Bindable var home = app.home
        NavigationStack(path: $home.path) {
            HomeView()
                .navigationDestination(for: HomeRoute.self) { route in
                    switch route {
                    case .verdict(let id):
                        if let session = home.session(id) {
                            VerdictScreen(session: session)
                        } else {
                            MissingVerdictView()
                        }
                    case .saved(let id):
                        HistoryDetailView(id: id)
                    case .pricing:
                        PlanRouteView()
                    case .caseDetail(let id):
                        CaseScreen(id: id)
                    case .invite(let token):
                        InviteScreen(token: token)
                    }
                }
        }
    }
}

/// Shown when a route points at a verdict that is no longer available.
struct MissingVerdictView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(spacing: 10) {
            Text(L10n.notFoundTitle(app.lang)).brandText(.slotTitle).foregroundStyle(Brand.ink)
        }
        .multilineTextAlignment(.center)
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Brand.ivory)
    }
}

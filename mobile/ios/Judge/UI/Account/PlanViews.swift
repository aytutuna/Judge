import SwiftUI

/// Upgrade, for a signed-in account without a plan: the monthly plan first, the packs under
/// it. Prices come from the store (the price page's numbers until it answers). Nothing but
/// Back sits above the cards.
struct UpgradeView: View {
    @Environment(AppModel.self) private var app
    @State private var webLink: WebLink?

    var body: some View {
        let lang = app.lang
        let pricing = app.account.pricing
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                plan(pricing, lang: lang)
                PacksBlock()
                terms(lang)
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .background(Brand.ivory.ignoresSafeArea())
        .navigationTitle(L10n.upgradeTitle(lang))
        .navigationBarTitleDisplayMode(.inline)
        .clearBar()
        .sheet(item: $webLink) { link in
            SafariView(url: link.url).ignoresSafeArea()
        }
        .onTabAppear {
            Task { await app.account.refresh() }
            app.analytics.track("screen_view", ["screen": "upgrade"])
        }
        // Once the plan shows on the account, the page for it takes over.
        .onChange(of: app.hasPlan) { _, has in
            if has, app.settingsPath.contains(.upgrade) { app.settingsPath = [.billing] }
        }
    }

    private func plan(_ pricing: PricingInfo, lang: AppLang) -> some View {
        let labels = packLabels(app, planId: pricing.monthly.id, usd: pricing.monthly.priceUsd, credits: nil, cta: L10n.upgradePlanCta(lang), pricing: pricing, lang: lang)
        let meta = L10n.upgradePlanPrice(lang, price: labels.price) + "\n" + L10n.upgradePlanCap(lang, n: String(pricing.monthly.fairUseCap))
        return OfferCard(planId: pricing.monthly.id, name: L10n.upgradePlanTitle(lang), meta: meta, labels: labels, showsPrice: false)
    }

    /// How the plan renews, and the Terms of Use and Privacy Policy the store wants next to it.
    private func terms(_ lang: AppLang) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(L10n.appPricingAutoRenew(lang))
                .brandText(.footnote)
                .foregroundStyle(Brand.muted)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 20) {
                Button(L10n.appLegalTerms(lang)) { webLink = WebLink(url: app.config.termsURL) }
                Button(L10n.appLegalPrivacy(lang)) { webLink = WebLink(url: app.config.privacyURL) }
            }
            .buttonStyle(LinkButtonStyle())
        }
    }
}

/// The store's own button already is the price; here the button says what it does.
@MainActor
private func packLabels(_ app: AppModel, planId: String, usd: Double, credits: Int?, cta: String, pricing: PricingInfo, lang: AppLang) -> PurchaseModel.OfferLabels {
    var labels = app.purchases.labels(planId: planId, usd: usd, credits: credits, pricing: pricing, lang: lang)
    if labels.purchasable, app.purchases.buying != planId { labels.button = cta }
    return labels
}

/// "Or buy verdicts": the packs, their purchase messages and the store's state. On Upgrade
/// under the plan; on Usage for a subscriber who wants more.
struct PacksBlock: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        let lang = app.lang
        let pricing = app.account.pricing
        let purchases = app.purchases
        VStack(alignment: .leading, spacing: 14) {
            Text(L10n.upgradePacksTitle(lang))
                .brandText(.slotTitle)
                .foregroundStyle(Brand.ink)
                .padding(.top, 6)
            Text(L10n.upgradePacksLead(lang))
                .brandText(.slotText)
                .foregroundStyle(Brand.muted)
                .fixedSize(horizontal: false, vertical: true)
            ForEach(pricing.packs) { pack in
                let labels = packLabels(app, planId: pack.id, usd: pack.priceUsd, credits: pack.credits, cta: L10n.upgradePackBuy(lang), pricing: pricing, lang: lang)
                OfferCard(
                    planId: pack.id,
                    name: L10n.pricingPack(lang, n: pack.credits),
                    meta: pack.credits == 1 ? nil : labels.perVerdict.map { L10n.pricingPerVerdict(lang, price: $0) },
                    labels: labels
                )
            }
            status(pricing, lang: lang)
        }
        .task(id: pricing.purchasesEnabled) { await purchases.loadOffers(pricing: app.account.pricing) }
        .onDisappear { purchases.clearMessage() }
    }

    @ViewBuilder
    private func status(_ pricing: PricingInfo, lang: AppLang) -> some View {
        let purchases = app.purchases
        if let message = purchases.message {
            Text(message.text(lang))
                .brandText(.slotText)
                .foregroundStyle(message.isProblem ? Brand.danger : Brand.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
        if purchases.loadState == .failed {
            ErrorBanner(message: L10n.upgradeFailed(lang), retryTitle: L10n.caseRetry(lang)) {
                Task { await purchases.loadOffers(pricing: pricing) }
            }
        } else if purchases.loadState != .loading, !purchases.canPurchase(pricing) {
            Text(L10n.upgradeUnavailable(lang))
                .brandText(.footnote)
                .foregroundStyle(Brand.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Billing, for an account with a plan: its state and where it is managed. Only the App
/// Store can be managed from here; a plan bought elsewhere says where.
struct BillingPage: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        BillingContent(app: app)
    }
}

private struct BillingContent: View {
    let app: AppModel
    @State private var model: BillingModel
    @Environment(\.openURL) private var openURL

    @MainActor
    init(app: AppModel) {
        self.app = app
        let model = BillingModel(api: app.api)
        #if DEBUG
        if let shown = ScreenshotState.billing { model.showForScreenshot(shown) }
        #endif
        _model = State(initialValue: model)
    }

    var body: some View {
        let lang = app.lang
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let plan = model.plan {
                    card(plan, lang)
                    manage(plan, lang)
                } else if model.load == .failed {
                    ErrorBanner(message: L10n.billingLoadFailed(lang), retryTitle: L10n.caseRetry(lang)) {
                        Task { await model.refresh() }
                    }
                } else if model.load == .loaded {
                    Button(L10n.upgradeAction(lang)) { app.settingsPath = [.upgrade] }
                        .buttonStyle(PrimaryButtonStyle())
                } else {
                    ProgressView().tint(Brand.muted).frame(maxWidth: .infinity)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .background(Brand.ivory.ignoresSafeArea())
        .navigationTitle(L10n.billingTitle(lang))
        .navigationBarTitleDisplayMode(.inline)
        .clearBar()
        .refreshable { await model.refresh() }
        .task { if app.usesNetwork { await model.refresh() } }
        .onAppear { app.analytics.track("screen_view", ["screen": "billing"]) }
    }

    private func card(_ plan: BillingPlan, _ lang: AppLang) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            row(L10n.billingPlan(lang), value: statusText(plan, lang), problem: plan.paymentFailed)
            if plan.status == "active", let date = ErrorText.formatDate(plan.periodEnd, lang: lang) {
                row(L10n.billingRenews(lang, date: date), value: nil)
            }
            if let source = sourceText(plan, lang) {
                row(source, value: nil)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .paperSurface(radius: 18, fill: Brand.paper, border: Brand.line2)
    }

    private func statusText(_ plan: BillingPlan, _ lang: AppLang) -> String {
        if plan.paymentFailed { return L10n.billingStatusPast(lang) }
        if plan.isCancelling {
            return L10n.billingStatusCancelling(lang, date: ErrorText.formatDate(plan.periodEnd, lang: lang) ?? plan.periodEnd)
        }
        return L10n.billingStatusActive(lang)
    }

    private func sourceText(_ plan: BillingPlan, _ lang: AppLang) -> String? {
        switch plan.source {
        case "stripe": return L10n.billingSourceStripe(lang)
        case "apple": return L10n.billingSourceApple(lang)
        case "google": return L10n.billingSourceGoogle(lang)
        default: return nil
        }
    }

    private func row(_ title: String, value: String?, problem: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title)
                .brandText(.body)
                .foregroundStyle(Brand.ink2)
            if let value {
                Spacer(minLength: 12)
                Text(value)
                    .brandText(.bodyMedium)
                    .foregroundStyle(problem ? Brand.danger : Brand.ink)
                    .multilineTextAlignment(.trailing)
            }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func manage(_ plan: BillingPlan, _ lang: AppLang) -> some View {
        switch ManagePlan.of(plan) {
        case .appStore:
            Button(L10n.billingManageApple(lang)) { openURL(ManagePlan.appStoreURL) }
                .buttonStyle(PrimaryButtonStyle())
        case .elsewhere:
            Text(L10n.billingOtherPlatform(lang))
                .brandText(.slotText)
                .foregroundStyle(Brand.muted)
                .fixedSize(horizontal: false, vertical: true)
        case .nothing:
            EmptyView()
        }
    }
}

/// Usage, for an account with a plan: verdicts used this billing period, what is left, extra
/// credits and the renewal date.
struct UsagePage: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        UsageContent(app: app)
    }
}

private struct UsageContent: View {
    let app: AppModel
    @State private var model: BillingModel

    @MainActor
    init(app: AppModel) {
        self.app = app
        let model = BillingModel(api: app.api)
        #if DEBUG
        if let shown = ScreenshotState.billing { model.showForScreenshot(shown) }
        #endif
        _model = State(initialValue: model)
    }

    var body: some View {
        let lang = app.lang
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let plan = model.plan {
                    card(plan, credits: model.info?.credits ?? 0, lang)
                    PacksBlock()
                } else if model.load == .failed {
                    ErrorBanner(message: L10n.usageLoadFailed(lang), retryTitle: L10n.caseRetry(lang)) {
                        Task { await model.refresh() }
                    }
                } else if model.load == .loaded {
                    Button(L10n.upgradeAction(lang)) { app.settingsPath = [.upgrade] }
                        .buttonStyle(PrimaryButtonStyle())
                } else {
                    ProgressView().tint(Brand.muted).frame(maxWidth: .infinity)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .background(Brand.ivory.ignoresSafeArea())
        .navigationTitle(L10n.usageTitle(lang))
        .navigationBarTitleDisplayMode(.inline)
        .clearBar()
        .refreshable { await model.refresh() }
        .task { if app.usesNetwork { await model.refresh() } }
        .onChange(of: app.purchases.message) { _, message in
            if message == .success { Task { await model.refresh() } }
        }
        .onChange(of: app.account.entitlement?.credits) { _, _ in
            Task { await model.refresh() }
        }
        .onAppear { app.analytics.track("screen_view", ["screen": "usage"]) }
    }

    private func card(_ plan: BillingPlan, credits: Int, _ lang: AppLang) -> some View {
        let date = ErrorText.formatDate(plan.periodEnd, lang: lang) ?? plan.periodEnd
        return VStack(alignment: .leading, spacing: 12) {
            Kicker(text: L10n.usagePeriod(lang))
            Text(L10n.usageUsed(lang, used: String(plan.used), cap: String(plan.cap)))
                .brandText(.slotTitle)
                .foregroundStyle(Brand.ink)
            ProgressView(value: Double(Swift.min(plan.used, plan.cap)), total: Double(Swift.max(plan.cap, 1)))
                .tint(plan.full ? Brand.danger : Brand.terraInk)
                .accessibilityHidden(true)
            Text(L10n.usageLeft(lang, n: plan.left))
                .brandText(.slotText)
                .foregroundStyle(Brand.ink2)
            if plan.full {
                Text(L10n.usageFull(lang, date: date))
                    .brandText(.slotText)
                    .foregroundStyle(Brand.ink)
                    .fixedSize(horizontal: false, vertical: true)
                if credits > 0 {
                    Text(L10n.usageFullExtra(lang))
                        .brandText(.slotText)
                        .foregroundStyle(Brand.ink2)
                }
            } else if plan.status == "active" {
                Text(L10n.usageResets(lang, date: date))
                    .brandText(.footnote)
                    .foregroundStyle(Brand.muted)
            }
            if credits > 0 {
                HStack {
                    Text(L10n.usageExtra(lang))
                        .brandText(.body)
                        .foregroundStyle(Brand.ink2)
                    Spacer(minLength: 12)
                    Text(L10n.usageExtraValue(lang, n: String(credits)))
                        .brandText(.bodyMedium)
                        .foregroundStyle(Brand.ink)
                }
                .accessibilityElement(children: .combine)
            }
            if plan.status == "active" {
                Text(L10n.usageRenews(lang, date: date))
                    .brandText(.body)
                    .foregroundStyle(Brand.ink2)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .paperSurface(radius: 18, fill: Brand.paper, border: Brand.line2)
    }
}

/// Where a prompt for more verdicts lands: the price page signed out, Upgrade without a plan,
/// Usage for a subscriber at the cap.
struct PlanRouteView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        if !app.account.isSignedIn {
            PricingView()
        } else if app.hasPlan {
            UsagePage()
        } else {
            UpgradeView()
        }
    }
}

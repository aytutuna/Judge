import SwiftUI

/// The packs and the monthly plan (components/account/PricingView.tsx); a
/// new account's first verdict is free. Prices come from GET /api/v1/config
/// (lib/pricing.ts until it answers). When the server allows purchases and
/// the store's offering has loaded, the buttons show store prices and buy;
/// otherwise they read "Coming soon".
struct PricingView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.pageTab) private var pageTab
    @State private var webLink: WebLink?
    /// Shown as a sheet there is no back button, so it brings its own close.
    private let inSheet: Bool

    init(inSheet: Bool = false) {
        self.inSheet = inSheet
    }

    private static let title = TypeStyle(face: .interTight, weight: 700, size: 30, lineHeight: 1.05, tracking: -0.03, textStyle: .title1, maxScale: 1.4)
    private static let planTitle = TypeStyle(face: .interTight, weight: 700, size: 20, lineHeight: 1.2, tracking: -0.01, textStyle: .title3, maxScale: 1.5)
    static let packsAnchor = "pricing.packs"

    var body: some View {
        let lang = app.lang
        let account = app.account
        let pricing = account.pricing
        ScrollViewReader { proxy in
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                offers(pricing, lang: lang)
                VStack(alignment: .leading, spacing: 10) {
                    Kicker(text: L10n.navPricing(lang))
                    Text(account.isSignedIn ? L10n.appPricingHeadlineMember(lang) : L10n.appPricingHeadline(lang))
                        .brandText(Self.title)
                        .foregroundStyle(Brand.ink)
                        .accessibilityAddTraits(.isHeader)
                    Text(account.isSignedIn ? L10n.appPricingSubMember(lang) : L10n.appPricingSub(lang))
                        .brandText(.lead)
                        .foregroundStyle(Brand.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if account.isSignedIn, let entitlement = account.entitlement {
                    planStatus(entitlement, lang: lang)
                }
                Text(L10n.pricingPacksTitle(lang))
                    .brandText(.slotTitle)
                    .foregroundStyle(Brand.ink)
                Text(L10n.pricingPacksLead(lang))
                    .brandText(.slotText)
                    .foregroundStyle(Brand.muted)
                    .fixedSize(horizontal: false, vertical: true)
                included(lang)
                // The note says payments are not open yet and prices are in USD.
                if !app.purchases.sellsEveryPlan(pricing) {
                    Text(L10n.pricingNote(lang))
                        .brandText(.footnote)
                        .foregroundStyle(Brand.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                terms(lang)
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .task {
            // Screenshot states can open scrolled to the cards.
            guard let target = app.pricingScroll else { return }
            try? await Task.sleep(for: .milliseconds(300))
            proxy.scrollTo(target, anchor: .top)
        }
        }
        .background(Brand.ivory.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .clearBar()
        .toolbar {
            if inSheet {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Brand.ink2)
                            .frame(width: 36, height: 36)
                            .background {
                                // iOS 26 gives bar items glass; before it the bar has no ground.
                                if #available(iOS 26.0, *) { Color.clear } else { Circle().fill(.regularMaterial) }
                            }
                    }
                    .accessibilityLabel(L10n.appCancel(lang))
                }
            }
        }
        .sheet(item: $webLink) { link in
            SafariView(url: link.url).ignoresSafeArea()
        }
        .onTabAppear {
            Task { await account.refresh() }
            app.analytics.track("screen_view", ["screen": "pricing"])
        }
        .task(id: pricing.purchasesEnabled) { await app.purchases.loadOffers(pricing: app.account.pricing) }
        .onDisappear { app.purchases.clearMessage() }
        .onChange(of: app.tab) { _, tab in
            if tab != pageTab { app.purchases.clearMessage() }
        }
    }

    /// How the monthly plan renews, and the Terms of Use and Privacy Policy
    /// the store requires next to a subscription.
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

    private func planStatus(_ entitlement: Entitlement, lang: AppLang) -> some View {
        let balance = Balance(entitlement)
        return VStack(alignment: .leading, spacing: 4) {
            Text(balance.line(lang))
                .brandText(.slotTitle)
                .foregroundStyle(Brand.ink)
            // Past the monthly cap the line above already counts the credits.
            if case .monthly = balance, entitlement.credits > 0 {
                Text("\(L10n.accountCredits(lang)): \(entitlement.credits)")
                    .brandText(.slotText)
                    .foregroundStyle(Brand.ink2)
            }
            if let sub = entitlement.subscription {
                let date = ErrorText.formatDate(sub.periodEnd, lang: lang) ?? sub.periodEnd
                Text(sub.willRenew ? L10n.accountSubscriptionRenews(lang, date: date) : L10n.accountSubscriptionUntil(lang, date: date))
                    .brandText(.slotText)
                    .foregroundStyle(Brand.ink2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .paperSurface(radius: 16, fill: Brand.sageTint.opacity(0.6), border: Brand.sage.opacity(0.4))
        .accessibilityElement(children: .combine)
    }

    /// The packs and then the monthly plan, as one run of cards, with what
    /// the store says about a purchase right under them.
    private func offers(_ pricing: PricingInfo, lang: AppLang) -> some View {
        let account = app.account
        return VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(pricing.packs) { pack in
                    let labels = app.purchases.labels(planId: pack.id, usd: pack.priceUsd, credits: pack.credits, pricing: pricing, lang: lang)
                    offer(
                        planId: pack.id,
                        name: L10n.pricingPack(lang, n: pack.credits),
                        meta: pack.credits == 1 ? nil : labels.perVerdict.map { L10n.pricingPerVerdict(lang, price: $0) },
                        labels: labels
                    )
                }
                offer(
                    planId: pricing.monthly.id,
                    name: L10n.pricingMonthlyCap(lang, n: pricing.monthly.fairUseCap),
                    meta: L10n.pricingMonthlyRenews(lang),
                    labels: app.purchases.labels(planId: pricing.monthly.id, usd: pricing.monthly.priceUsd, credits: nil, pricing: pricing, lang: lang)
                )
            }
            .id(Self.packsAnchor)

            if let message = app.purchases.message {
                Text(message.text(lang))
                    .brandText(.slotText)
                    .foregroundStyle(message.isProblem ? Brand.danger : Brand.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if account.premiumEnabled, !account.isSignedIn, account.signInProviders?.any == true {
                Button(L10n.navSignIn(lang)) { account.presentSignIn() }
                    .buttonStyle(PrimaryButtonStyle())
            }

            // TestFlight-only debug aid, so the English text is not localized.
            if AppConfig.isTestFlight, let diagnostic = app.purchases.diagnostic {
                Text(diagnostic)
                    .font(.caption)
                    .foregroundStyle(Brand.muted)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func included(_ lang: AppLang) -> some View {
        let account = app.account
        return VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 6) {
                Image(systemName: "sparkle")
                    .foregroundStyle(Brand.terraInk)
                    .accessibilityHidden(true)
                Text(L10n.pricingIncludedTitle(lang))
                    .brandText(Self.planTitle)
                    .foregroundStyle(Brand.ink)
            }
            .accessibilityAddTraits(.isHeader)
            features(Self.premiumFeatures(account.premiumEnabled ? account.features : nil, lang: lang))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .paperSurface(radius: Radius.card, fill: Brand.paper, border: Brand.terra.opacity(0.45))
        .cardShadow()
    }

    /// Premium's feature list plus the extras this deployment offers
    /// (premiumFeatureKeys on the web).
    static func premiumFeatures(_ features: PremiumFeatures?, lang: AppLang) -> [String] {
        var list = [L10n.pricingPremiumF1(lang), L10n.pricingPremiumF2(lang), L10n.pricingPremiumF3(lang)]
        if features?.evidence == true { list.append(L10n.appPricingContext(lang)) }
        if features?.cases == true { list.append(L10n.pricingPremiumF6(lang)) }
        return list
    }

    private func features(_ items: [String]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Image(systemName: "checkmark")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(Brand.paper)
                        .frame(width: 18, height: 18)
                        .background(Circle().fill(Brand.sageInk))
                        .accessibilityHidden(true)
                    Text(item)
                        .brandText(TypeStyle(face: .inter, weight: 400, size: 15, lineHeight: 1.45))
                        .foregroundStyle(Brand.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private func offer(planId: String, name: String, meta: String?, labels: PurchaseModel.OfferLabels) -> some View {
        OfferCard(planId: planId, name: name, meta: meta, labels: labels)
    }
}

/// One plan or pack with its store price and buy button: on the price page and on Upgrade.
struct OfferCard: View {
    @Environment(AppModel.self) private var app
    let planId: String
    let name: String
    let meta: String?
    let labels: PurchaseModel.OfferLabels
    /// False when the price is already in `meta`.
    var showsPrice = true

    private static let price = TypeStyle(face: .interTight, weight: 700, size: 18, lineHeight: 1.2, textStyle: .headline, maxScale: 1.5)

    var body: some View {
        let purchases = app.purchases
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(name)
                        .brandText(.bodyMedium)
                        .foregroundStyle(Brand.ink)
                    if let meta {
                        Text(meta)
                            .brandText(.slotText)
                            .foregroundStyle(Brand.muted)
                    }
                }
                Spacer(minLength: 12)
                // The store's button already is the price.
                if showsPrice, labels.button != labels.price {
                    Text(labels.price)
                        .brandText(Self.price)
                        .foregroundStyle(Brand.ink)
                        .monospacedDigit()
                }
            }
            if labels.purchasable {
                Button {
                    buy()
                } label: {
                    HStack(spacing: 8) {
                        if purchases.buying == planId {
                            ProgressView().tint(Brand.ink)
                        }
                        Text(labels.button)
                    }
                }
                .buttonStyle(GhostButtonStyle())
                .disabled(purchases.buying != nil)
            } else {
                Button(labels.button) {}
                    .buttonStyle(GhostButtonStyle())
                    .disabled(true)
                    .opacity(0.6)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .paperSurface(radius: 18, fill: Brand.well, border: Brand.line2)
    }

    /// Buying needs an account: signed out, sign-in comes first.
    private func buy() {
        app.analytics.track("buy_tapped", ["product": planId])
        let purchases = app.purchases
        let planId = planId
        app.account.requireSignIn {
            Task { await purchases.buy(planId) }
        }
    }
}

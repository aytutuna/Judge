import Foundation

/// Which sign-in methods the server offers right now (GET /api/v1/config →
/// `signIn`, lib/account-types.ts AuthProviders). A missing flag reads as off.
struct SignInProviders: Decodable, Sendable, Equatable {
    var apple = false
    var google = false
    /// Email sign-in is configured (the codes: see `emailCode`).
    var email = false
    /// Email one-time code (the apps).
    var emailCode = false
    /// Email and password, on top of the code that makes the account.
    var password = false
    var dev = false

    init(apple: Bool = false, google: Bool = false, email: Bool = false, emailCode: Bool = false, password: Bool = false, dev: Bool = false) {
        self.apple = apple
        self.google = google
        self.email = email
        self.emailCode = emailCode
        self.password = password
        self.dev = dev
    }

    private enum CodingKeys: String, CodingKey { case apple, google, email, emailCode, password, dev }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        apple = (try? c.decodeIfPresent(Bool.self, forKey: .apple)) == true
        google = (try? c.decodeIfPresent(Bool.self, forKey: .google)) == true
        email = (try? c.decodeIfPresent(Bool.self, forKey: .email)) == true
        emailCode = (try? c.decodeIfPresent(Bool.self, forKey: .emailCode)) == true
        password = (try? c.decodeIfPresent(Bool.self, forKey: .password)) == true
        dev = (try? c.decodeIfPresent(Bool.self, forKey: .dev)) == true
    }

    /// Whether the app can offer any of them (the dev login is web only).
    var any: Bool { apple || google || emailCode }

    /// A password needs the emailed code to make the account first.
    var passwordSignIn: Bool { password && emailCode }
}

/// GET /api/v1/config, the parts the app reads.
struct ServerConfig: Decodable, Sendable, Equatable {
    var signIn: SignInProviders
    var premiumEnabled: Bool
    /// Prices for the pricing screen; nil when the server sent none.
    var pricing: PricingInfo?
    /// Premium extras this deployment offers (absent on older servers: all off).
    var features: PremiumFeatures

    private enum CodingKeys: String, CodingKey { case signIn, premiumEnabled, pricing, features }

    init(signIn: SignInProviders, premiumEnabled: Bool = false, pricing: PricingInfo? = nil, features: PremiumFeatures = PremiumFeatures()) {
        self.signIn = signIn
        self.premiumEnabled = premiumEnabled
        self.pricing = pricing
        self.features = features
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        signIn = try c.decode(SignInProviders.self, forKey: .signIn)
        premiumEnabled = (try? c.decodeIfPresent(Bool.self, forKey: .premiumEnabled)) == true
        pricing = try? c.decodeIfPresent(PricingInfo.self, forKey: .pricing)
        features = (try? c.decodeIfPresent(PremiumFeatures.self, forKey: .features)) ?? PremiumFeatures()
    }
}

/// `features` of GET /api/v1/config. A missing flag reads as off.
/// `history`: the account's Verdicts list (GET /api/v1/me/history);
/// `analytics`: usage events (POST /api/v1/events).
struct PremiumFeatures: Decodable, Sendable, Equatable {
    var cases = false
    var evidence = false
    var history = false
    var analytics = false
    /// Push notifications (the server's PUSH_ENABLED).
    var push = false

    init(cases: Bool = false, evidence: Bool = false, history: Bool = false, analytics: Bool = false, push: Bool = false) {
        self.cases = cases
        self.evidence = evidence
        self.history = history
        self.analytics = analytics
        self.push = push
    }

    private enum CodingKeys: String, CodingKey { case cases, evidence, history, analytics, push }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        cases = (try? c.decodeIfPresent(Bool.self, forKey: .cases)) == true
        evidence = (try? c.decodeIfPresent(Bool.self, forKey: .evidence)) == true
        history = (try? c.decodeIfPresent(Bool.self, forKey: .history)) == true
        analytics = (try? c.decodeIfPresent(Bool.self, forKey: .analytics)) == true
        push = (try? c.decodeIfPresent(Bool.self, forKey: .push)) == true
    }
}

struct PricingPack: Decodable, Sendable, Equatable, Identifiable {
    var id: String
    var credits: Int
    var priceUsd: Double
}

struct PricingPlan: Decodable, Sendable, Equatable {
    var id: String
    var priceUsd: Double
    var fairUseCap: Int
    var periodDays: Int
}

/// `pricing` of GET /api/v1/config (lib/account-types.ts PricingInfo).
struct PricingInfo: Decodable, Sendable, Equatable {
    var currency: String
    /// False until payments exist: buy buttons read "Coming soon".
    var purchasesEnabled: Bool
    var packs: [PricingPack]
    var monthly: PricingPlan

    /// lib/pricing.ts PRICING, shown until the server's config arrives.
    static let fallback = PricingInfo(
        currency: "USD",
        purchasesEnabled: false,
        packs: [
            PricingPack(id: "pack_1", credits: 1, priceUsd: 1),
            PricingPack(id: "pack_10", credits: 10, priceUsd: 7.5),
        ],
        monthly: PricingPlan(id: "monthly", priceUsd: 15, fairUseCap: 35, periodDays: 30)
    )

    /// US dollars in the language's number format: "$7.50" in English,
    /// "$7,50" in Turkish (formatPrice in lib/pricing.ts).
    static func format(_ usd: Double, lang: AppLang) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.locale = lang.locale
        formatter.currencyCode = "USD"
        let price = formatter.string(from: NSNumber(value: usd)) ?? String(format: "$%.2f", usd)
        // A price ending on a neutral "$" ("7.50 US$") would move to the
        // front of a right-to-left line; a closing LRM keeps it in place.
        return lang.isRTL ? price + "\u{200E}" : price
    }
}

/// The signed-in person (lib/account-types.ts Viewer).
struct Viewer: Decodable, Sendable, Equatable {
    var id: String
    var email: String
    var name: String
    var image: String?

    init(id: String, email: String, name: String = "", image: String? = nil) {
        self.id = id
        self.email = email
        self.name = name
        self.image = image
    }

    private enum CodingKeys: String, CodingKey { case id, email, name, image }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        email = (try? c.decodeIfPresent(String.self, forKey: .email)) ?? ""
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
        image = try? c.decodeIfPresent(String.self, forKey: .image)
    }
}

struct SubscriptionInfo: Decodable, Sendable, Equatable {
    var source: String
    var productId: String
    var periodStart: String
    var periodEnd: String
    var willRenew: Bool
    var used: Int
    var cap: Int
}

/// What the account may do (lib/account-types.ts Entitlement).
struct Entitlement: Decodable, Sendable, Equatable {
    var canUsePremium: Bool
    var blockedReason: String?
    var credits: Int
    var subscription: SubscriptionInfo?
    var resetsAt: String?

    init(canUsePremium: Bool = false, blockedReason: String? = nil, credits: Int = 0, subscription: SubscriptionInfo? = nil, resetsAt: String? = nil) {
        self.canUsePremium = canUsePremium
        self.blockedReason = blockedReason
        self.credits = credits
        self.subscription = subscription
        self.resetsAt = resetsAt
    }

    private enum CodingKeys: String, CodingKey { case canUsePremium, blockedReason, credits, subscription, resetsAt }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        canUsePremium = (try? c.decodeIfPresent(Bool.self, forKey: .canUsePremium)) == true
        blockedReason = try? c.decodeIfPresent(String.self, forKey: .blockedReason)
        if let whole = try? c.decodeIfPresent(Int.self, forKey: .credits) {
            credits = whole
        } else {
            credits = Int((try? c.decodeIfPresent(Double.self, forKey: .credits)) ?? 0)
        }
        subscription = try? c.decodeIfPresent(SubscriptionInfo.self, forKey: .subscription)
        resetsAt = try? c.decodeIfPresent(String.self, forKey: .resetsAt)
    }

    /// Premium while anything premium is held (planOf in AccountView.tsx).
    var isPremium: Bool { credits > 0 || subscription != nil }
}

/// Where a parent's yes stands: `age.parent` of the age state.
enum ParentState: String, Decodable, Sendable {
    case pending, declined, revoked
}

/// `age` of GET /api/v1/me and the answer of POST /api/v1/me/age. `teen`,
/// `needsDob` and `restricted` are false, and `parent` nil, from a server
/// that doesn't send them.
struct AgeStatus: Decodable, Sendable, Equatable {
    var confirmed = false
    var blocked = false
    var teen = false
    var needsDob = false
    /// Brazil under 18: every route is refused until the 18th birthday.
    var restricted = false
    var parent: ParentState?

    init(confirmed: Bool = false, blocked: Bool = false, teen: Bool = false, needsDob: Bool = false, restricted: Bool = false, parent: ParentState? = nil) {
        self.confirmed = confirmed
        self.blocked = blocked
        self.teen = teen
        self.needsDob = needsDob
        self.restricted = restricted
        self.parent = parent
    }

    private enum CodingKeys: String, CodingKey { case confirmed, blocked, teen, needsDob, restricted, parent }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        confirmed = (try? c.decodeIfPresent(Bool.self, forKey: .confirmed)) == true
        blocked = (try? c.decodeIfPresent(Bool.self, forKey: .blocked)) == true
        teen = (try? c.decodeIfPresent(Bool.self, forKey: .teen)) == true
        needsDob = (try? c.decodeIfPresent(Bool.self, forKey: .needsDob)) == true
        restricted = (try? c.decodeIfPresent(Bool.self, forKey: .restricted)) == true
        parent = try? c.decodeIfPresent(ParentState.self, forKey: .parent)
    }
}

/// GET /api/v1/me/age: where the request's IP says the person is.
struct AgeHint: Decodable, Sendable, Equatable {
    var country: String?
    var quebec: Bool?

    private enum CodingKeys: String, CodingKey { case country, quebec }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        country = try? c.decodeIfPresent(String.self, forKey: .country)
        quebec = try? c.decodeIfPresent(Bool.self, forKey: .quebec)
    }
}

/// GET and POST /api/v1/me/parent: where the parent step stands. The
/// parent's address never comes back, only `emailHint`.
struct ParentView: Decodable, Sendable, Equatable {
    var status = "none"
    var sent = false
    var emailHint: String?
    var expiresAt: String?
    var expired = false
    var resendsLeft = 0
    var changesLeft = 0
    var resendAt: String?
    var deleteAt: String?

    private enum CodingKeys: String, CodingKey {
        case status, sent, emailHint, expiresAt, expired, resendsLeft, changesLeft, resendAt, deleteAt
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        status = (try? c.decodeIfPresent(String.self, forKey: .status)) ?? "none"
        sent = (try? c.decodeIfPresent(Bool.self, forKey: .sent)) == true
        emailHint = try? c.decodeIfPresent(String.self, forKey: .emailHint)
        expiresAt = try? c.decodeIfPresent(String.self, forKey: .expiresAt)
        expired = (try? c.decodeIfPresent(Bool.self, forKey: .expired)) == true
        resendsLeft = (try? c.decodeIfPresent(Int.self, forKey: .resendsLeft)) ?? 0
        changesLeft = (try? c.decodeIfPresent(Int.self, forKey: .changesLeft)) ?? 0
        resendAt = try? c.decodeIfPresent(String.self, forKey: .resendAt)
        deleteAt = try? c.decodeIfPresent(String.self, forKey: .deleteAt)
    }
}

/// GET /api/v1/me. Signed out (or an unknown token): both nil. `age` is nil
/// from a server without the age check, `hasPassword` from one without
/// passwords. `needsPassword` is false when missing.
struct AccountInfo: Decodable, Sendable, Equatable {
    var user: Viewer?
    var entitlement: Entitlement?
    var age: AgeStatus?
    var hasPassword: Bool?
    var needsPassword = false

    init(user: Viewer?, entitlement: Entitlement?, age: AgeStatus? = nil, hasPassword: Bool? = nil, needsPassword: Bool = false) {
        self.user = user
        self.entitlement = entitlement
        self.age = age
        self.hasPassword = hasPassword
        self.needsPassword = needsPassword
    }

    private enum CodingKeys: String, CodingKey { case user, entitlement, age, hasPassword, needsPassword }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        user = try c.decodeIfPresent(Viewer.self, forKey: .user)
        entitlement = try? c.decodeIfPresent(Entitlement.self, forKey: .entitlement)
        age = try? c.decodeIfPresent(AgeStatus.self, forKey: .age)
        hasPassword = try? c.decodeIfPresent(Bool.self, forKey: .hasPassword)
        needsPassword = (try? c.decodeIfPresent(Bool.self, forKey: .needsPassword)) == true
    }
}

/// A successful sign-in: the bearer token and who it belongs to.
struct AuthSession: Sendable, Equatable {
    let token: String
    let user: Viewer?
}

/// What Sign in with Apple handed over. `rawNonce` is the value whose
/// SHA-256 went into the request; the server checks the token against it.
/// Name and email arrive only on the first sign-in with this app.
struct AppleIdentity: Sendable, Equatable {
    let identityToken: String
    let rawNonce: String
    var firstName: String?
    var lastName: String?
    var email: String?
    /// Apple's one-time authorization code (UTF-8), sent to the server so
    /// the Apple grant can be revoked when the account is deleted.
    var authorizationCode: String?
}

/// What the Google sign-in handed over. Google copies `rawNonce` into the
/// ID token unchanged; the server compares it exactly.
struct GoogleIdentity: Sendable, Equatable {
    let idToken: String
    let rawNonce: String
}

enum SocialProvider: String, Sendable {
    case apple, google
}

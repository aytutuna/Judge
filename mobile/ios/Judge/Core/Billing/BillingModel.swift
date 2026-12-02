import Foundation
import Observation

/// GET /api/v1/me/billing (lib/billing-view.ts BillingView).
struct BillingPlan: Decodable, Sendable, Equatable {
    /// "stripe" (the website), "apple", "google" or "other" (granted by us).
    var source: String
    /// "active", "cancelling" (will not renew) or "payment_failed".
    var status: String
    /// The renewal date, or the end date when the plan is not renewing. ISO.
    var periodEnd: String
    var used: Int
    var cap: Int

    var isCancelling: Bool { status == "cancelling" }
    var paymentFailed: Bool { status == "payment_failed" }
    var left: Int { Swift.max(0, cap - used) }
    var full: Bool { cap > 0 && used >= cap }
}

struct BillingInfo: Decodable, Sendable, Equatable {
    var plan: BillingPlan?
    var credits: Int

    private enum CodingKeys: String, CodingKey { case plan, credits }

    init(plan: BillingPlan?, credits: Int) {
        self.plan = plan
        self.credits = credits
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        plan = try c.decodeIfPresent(BillingPlan.self, forKey: .plan)
        credits = (try? c.decodeIfPresent(Int.self, forKey: .credits)) ?? 0
    }
}

extension JudgeAPI {
    func billing() async throws -> BillingInfo {
        try await call("GET", ["me", "billing"], as: BillingInfo.self)
    }
}

/// What the Billing button does on the iPhone.
enum ManagePlan: Equatable {
    /// The App Store's subscription screen.
    case appStore
    /// Bought on the website or Google Play: say where to manage it, with no button.
    case elsewhere
    /// Granted by us: nothing to manage.
    case nothing

    static func of(_ plan: BillingPlan) -> ManagePlan {
        switch plan.source {
        case "apple": return .appStore
        case "stripe", "google": return .elsewhere
        default: return .nothing
        }
    }

    /// Where the system's subscription screen lives.
    static let appStoreURL = URL(string: "https://apps.apple.com/account/subscriptions")!
}

/// The signed-in person's plan and usage, for the Billing and Usage pages and for the
/// menu, which shows Upgrade without a plan and Billing and Usage with one.
@MainActor
@Observable
final class BillingModel {
    enum Load: Equatable { case idle, loading, loaded, failed }

    private(set) var load: Load = .idle
    private(set) var info: BillingInfo?

    @ObservationIgnored private let api: JudgeAPI
    @ObservationIgnored private var epoch = 0
    @ObservationIgnored private var requests = 0

    init(api: JudgeAPI) {
        self.api = api
    }

    var plan: BillingPlan? { info?.plan }

    func reset() {
        epoch += 1
        load = .idle
        info = nil
    }

    func refresh() async {
        let mine = epoch
        requests += 1
        let ticket = requests
        if info == nil { load = .loading }
        do {
            let fresh = try await api.billing()
            guard mine == epoch, ticket == requests else { return }
            info = fresh
            load = .loaded
        } catch is CancellationError {
        } catch {
            guard mine == epoch, ticket == requests else { return }
            if info == nil { load = .failed }
        }
    }
}

#if DEBUG
extension BillingModel {
    /// Screenshot fixtures: a loaded plan without a request.
    func showForScreenshot(_ shown: BillingInfo) {
        info = shown
        load = .loaded
    }
}
#endif

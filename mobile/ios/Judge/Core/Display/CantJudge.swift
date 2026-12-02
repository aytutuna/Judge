import Foundation

/// Why a verdict or an appeal round came back as "can't judge": the server's
/// cant_judge on a result, or a failed round's refusal with its reason.
enum CantJudge: String, Sendable, Equatable {
    case notArgument = "not_argument"
    case refused
    case support

    static let helplineURL = URL(string: "https://findahelpline.com")!

    /// A failed round's state: "refused", or "support" when the server said so.
    static func ofFailedRound(error: String?, reason: String?) -> String? {
        guard error == "refused" else { return nil }
        return reason == "support" ? "support" : "refused"
    }

    func headline(_ lang: AppLang) -> String {
        switch self {
        case .notArgument: return L10n.cantJudgeNotArgumentHeadline(lang)
        case .refused: return L10n.cantJudgeRefusedHeadline(lang)
        case .support: return L10n.cantJudgeSupportHeadline(lang)
        }
    }

    func body(_ lang: AppLang) -> String {
        switch self {
        case .notArgument: return L10n.cantJudgeNotArgumentBody(lang)
        case .refused: return L10n.cantJudgeRefusedBody(lang)
        case .support: return L10n.cantJudgeSupportBody(lang)
        }
    }

    /// Only the support card has an action.
    func action(_ lang: AppLang) -> String? {
        self == .support ? L10n.cantJudgeSupportAction(lang) : nil
    }
}

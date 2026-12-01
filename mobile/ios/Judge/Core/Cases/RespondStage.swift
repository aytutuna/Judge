import Foundation

/// What the invited person's page shows for a case view (respondStage in
/// components/case/RespondScreen.tsx).
enum RespondStage: Equatable {
    case ownInvite, form, waiting, judging, verdict, withoutYou, expired, expiredAnswered, closed, failed

    /// The person took part: the case page takes over.
    var answered: Bool {
        switch self {
        case .waiting, .judging, .verdict, .failed, .expiredAnswered: return true
        default: return false
        }
    }

    /// A calm note and a way to start their own case.
    var shut: Bool {
        switch self {
        case .expired, .closed, .withoutYou: return true
        default: return false
        }
    }

    static func of(_ view: CaseView) -> RespondStage {
        if view.ownInvite { return .ownInvite }
        // Only the account that answered is spoken to as that side; anyone
        // else meets a closed invite, or the verdict from the neutral side.
        let answered = view.respondentAnswered && view.inAccount == true
        let oneSided = view.mode == .oneSided
        switch view.status {
        case .awaitingRespondent: return answered ? .waiting : .form
        case .expired: return answered ? .expiredAnswered : .expired
        case .judging: return oneSided ? .withoutYou : (answered ? .judging : .closed)
        case .judged:
            if oneSided { return .withoutYou }
            return !view.verdicts.isEmpty ? .verdict : .closed
        case .failed: return oneSided ? .withoutYou : (answered ? .failed : .closed)
        case .unknown: return .closed
        }
    }
}

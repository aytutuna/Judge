import Foundation
import Observation

/// "Fair verdict?" for one verdict: the viewer's answer and whether they may
/// give one (the writer and the case's sides).
@MainActor
@Observable
final class RatingModel {
    private(set) var rating: Rating?
    private(set) var canRate = false

    private let api: JudgeAPI

    init(api: JudgeAPI) {
        self.api = api
    }

    /// Signed out the row shows and a tap asks for sign-in; signed in it shows
    /// only when the server says the viewer may rate.
    func shows(signedIn: Bool) -> Bool {
        !signedIn || canRate
    }

    func load(id: String) async {
        rating = nil
        canRate = false
        guard let info = try? await api.ratingInfo(id: id) else { return }
        rating = info.rating
        canRate = info.canRate
    }

    /// A tap on the chosen thumb clears it. Shown at once, put back if the
    /// server refuses; a 403 not_party hides the row.
    func tap(_ value: Rating, id: String) async {
        let before = rating
        let next = before == value ? nil : value
        rating = next
        do {
            try await api.setRating(id: id, next)
        } catch {
            if (error as? APIError)?.code == "not_party" {
                canRate = false
                rating = nil
            } else if rating == next {
                rating = before
            }
        }
    }
}

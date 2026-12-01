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
    private var loadedID: String?
    /// Counts taps, so a read that started before one cannot overwrite it.
    private var taps = 0

    init(api: JudgeAPI) {
        self.api = api
    }

    /// Signed out the row shows and a tap asks for sign-in; signed in it shows
    /// only when the server says the viewer may rate.
    func shows(signedIn: Bool) -> Bool {
        !signedIn || canRate
    }

    func load(id: String) async {
        if loadedID != id {
            rating = nil
            canRate = false
        }
        loadedID = id
        let tapsAtStart = taps
        let info = try? await api.ratingInfo(id: id)
        guard loadedID == id else { return }
        guard let info else {
            canRate = false
            return
        }
        if taps == tapsAtStart { rating = info.rating }
        canRate = info.canRate
    }

    /// A tap on the chosen thumb clears it. Shown at once, put back if the
    /// server refuses; a 403 not_party hides the row.
    func tap(_ value: Rating, id: String) async {
        let before = rating
        let next = before == value ? nil : value
        taps += 1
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

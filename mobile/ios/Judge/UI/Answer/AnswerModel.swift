import Foundation
import Observation

/// One invite link for the person it was sent to (components/case/RespondScreen.tsx):
/// GET /respond/{token} shows it and takes nothing, POST .../open takes the seat
/// when the signed-in person taps Answer, and POST /respond/{token} sends their side.
@MainActor
@Observable
final class AnswerModel {
    enum Load: Equatable {
        case loading, ready, missing, closed, error
    }

    static let maxName = 40
    /// The owner sees "typing" for a few seconds after the last beat; it carries nothing else.
    static let beatInterval: TimeInterval = 3

    let token: String
    private(set) var load: Load = .loading
    private(set) var view: CaseView?
    /// The seat is taken only by tapping Answer, never by opening the link.
    private(set) var seated = false
    private(set) var opening = false
    private(set) var openError: APIError?
    /// Every side is taken: the link shows the case as closed.
    private(set) var full = false
    private(set) var text = ""
    var typedName: String?
    private(set) var sending = false
    private(set) var error: APIError?
    /// The seat was lost and a new one taken: the text is kept, to be sent again.
    private(set) var moved = false
    let evidence = EvidenceModel(max: HomeModel.maxEvidence)

    @ObservationIgnored var usesNetwork = true
    @ObservationIgnored var now: () -> Date = { Date() }
    @ObservationIgnored private let api: JudgeAPI
    @ObservationIgnored private let namesStore: any CaseNamesStore
    @ObservationIgnored private weak var account: AccountModel?
    @ObservationIgnored private var keys = IdempotencyKeys()
    @ObservationIgnored private var lastBeat: Date = .distantPast
    @ObservationIgnored private var seenSignedIn: Bool?
    @ObservationIgnored private var seenGated = false

    init(token: String, api: JudgeAPI, namesStore: any CaseNamesStore, account: AccountModel?) {
        self.token = token
        self.api = api
        self.namesStore = namesStore
        self.account = account
        evidence.invite = token
    }

    var stage: RespondStage? { view.map(RespondStage.of) }

    var canSubmit: Bool {
        let count = text.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count
        return count >= HomeModel.minLength && count <= HomeModel.maxLength && !sending && !evidence.busy
    }

    // MARK: - Reading the invite

    /// Reads the invite: on appearing, "Try again", and the way back from sign-in or the age step.
    func reload() async {
        guard usesNetwork else { return }
        let asked = api.tokenStore.token()
        do {
            let fresh = try await api.respondView(token: token)
            view = fresh
            load = .ready
        } catch let failure as APIError {
            if endsSession(failure, asked: asked) {
                if view == nil { load = .loading }
            } else if failure.code == "case_closed" {
                view = nil
                load = .closed
            } else if CaseLogic.loadFailure(failure) == .missing {
                view = nil
                load = .missing
            } else if view == nil {
                load = .error
            }
        } catch {
            if view == nil, !APIError.isCancellation(error) { load = .error }
        }
    }

    /// The account as the screen sees it. The invite is read again for the
    /// account after a sign-in or sign-out, and after the age step.
    func onAccount(signedIn: Bool, gated: Bool) async {
        let signInChanged = seenSignedIn != nil && seenSignedIn != signedIn
        let gateLifted = seenGated && !gated
        seenSignedIn = signedIn
        seenGated = gated
        if signInChanged || gateLifted { await reload() }
    }

    /// The account this page was read for is gone: nothing of it stays but the typed text.
    func accountEnded() {
        view = nil
        load = .loading
        seated = false
        opening = false
        openError = nil
        full = false
        error = nil
        moved = false
        sending = false
        evidence.clear()
        seenSignedIn = nil
        seenGated = false
    }

    /// Nothing of the account that was here stays, the typed text included.
    func reset() {
        accountEnded()
        text = ""
        typedName = nil
        keys = IdempotencyKeys()
    }

    /// A 401 means the session is gone: sign-out and sign-in again, as everywhere else.
    /// Whether the failure says the session is gone (a 401).
    static func isSessionEnd(_ failure: APIError) -> Bool {
        guard case .server(let status, _) = failure else { return false }
        return status == 401 || failure.code == "signin_required"
    }

    /// Ends the session when the failure says so; true if it did.
    /// `asked` is the session token the request went out with: a 401 for a session that is gone
    /// already (a newer sign-in came meanwhile) ends nothing.
    private func endsSession(_ failure: APIError, asked: String?) -> Bool {
        guard Self.isSessionEnd(failure) else { return false }
        if account?.isSameSession(asked) == true { account?.sessionExpired() }
        return true
    }

    // MARK: - Taking the seat

    /// "Answer as ...": takes the next open side for this account.
    func answer() async {
        guard !opening else { return }
        opening = true
        openError = nil
        _ = await open(keepForm: false)
        opening = false
    }

    /// Nil once a seat is held; else why it could not be taken.
    private func open(keepForm: Bool) async -> APIError? {
        let asked = api.tokenStore.token()
        do {
            let fresh = try await api.respondOpen(token: token)
            view = fresh
            seated = true
            load = .ready
            return nil
        } catch {
            if APIError.isCancellation(error) { return .interrupted }
            let failure = (error as? APIError) ?? .malformed
            if endsSession(failure, asked: asked) {
                // The session is gone; the sign-in sheet takes it from here.
            } else if case .server(let status, _) = failure, (status == 409 || failure.code == "case_closed"), !keepForm {
                full = true
            } else {
                openError = failure
            }
            return failure
        }
    }

    // MARK: - Writing the side

    func onText(_ value: String) {
        let capped = HomeModel.capped(value)
        text = capped
        let at = now()
        guard seated, at.timeIntervalSince(lastBeat) >= Self.beatInterval else { return }
        lastBeat = at
        let api = api
        let token = token
        let asked = api.tokenStore.token()
        Task { [weak self] in
            do {
                try await api.respondTyping(token: token)
            } catch let failure as APIError {
                _ = self?.endsSession(failure, asked: asked)
            } catch {}
        }
    }

    func onName(_ value: String) {
        typedName = HomeModel.capUTF16(value, max: Self.maxName)
    }

    /// Sends their side under one Idempotency-Key for as long as the body stays the same.
    func submit(suggestedName: String?) async {
        guard let view, canSubmit else { return }
        let shown = (typedName ?? suggestedName ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let body = JudgeAPI.respondBody(
            text: text.trimmingCharacters(in: .whitespacesAndNewlines),
            evidence: evidence.tokens,
            displayName: shown,
            party: view.yourParty
        )
        let key = keys.key(for: JudgeAPI.canonical(body))
        let asked = api.tokenStore.token()
        sending = true
        error = nil
        moved = false
        defer { sending = false }
        do {
            let sent = try await api.respondSubmit(token: token, body: body, idempotencyKey: key)
            keys.clear(key)
            namesStore.save(caseID: sent.view.id, sent.nameMap)
            evidence.clear()
            text = ""
            self.view = sent.view
        } catch {
            if APIError.isCancellation(error) { return }
            let failure = (error as? APIError) ?? .malformed
            if endsSession(failure, asked: asked) {
                return
            } else if failure.code == "seat_moved" {
                if let reason = await open(keepForm: true) {
                    if !Self.isSessionEnd(reason) { self.error = reason }
                } else {
                    moved = true
                }
            } else {
                self.error = failure
                if failure.code == "evidence_invalid" { evidence.invalidateTokens() }
            }
        }
    }
}

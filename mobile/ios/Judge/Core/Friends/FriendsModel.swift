import Foundation
import Observation

/// What a Friends action was doing when it failed, which picks the wording.
enum FriendsAction: Equatable, Sendable {
    case load, profile, leave, search, codeLookup, code, request, answer, unfriend, send, withdraw, cases
}

/// A line the Friends pages show after an action: a toast or an error.
enum FriendsMessage: Equatable {
    case saved, left, requestSent
    case nowFriends(String)
    case accepted, declined, cancelled, removed
    case codeCopied, codeReset
    case caseSent(String)
    case withdrawn, caseDeclined
    case blocked, blockFailed
    case failed(APIError, FriendsAction, atCap: Bool)

    var isProblem: Bool {
        switch self {
        case .failed, .blockFailed: return true
        default: return false
        }
    }

    func text(_ lang: AppLang) -> String {
        switch self {
        case .saved: return L10n.friendsProfileSaved(lang)
        case .left: return L10n.friendsListRemoved(lang)
        case .requestSent: return L10n.friendsSentToast(lang)
        case .nowFriends(let username): return L10n.friendsNowFriends(lang, username: username)
        case .accepted: return L10n.friendsRequestsAccepted(lang)
        case .declined: return L10n.friendsRequestsDeclined(lang)
        case .cancelled: return L10n.friendsRequestsCancelled(lang)
        case .removed: return L10n.friendsListRemoved(lang)
        case .codeCopied: return L10n.friendsCodeCopied(lang)
        case .codeReset: return L10n.friendsCodeResetDone(lang)
        case .caseSent(let username): return L10n.friendsSendSent(lang, username: username)
        case .withdrawn: return L10n.friendsSendWithdrawn(lang)
        case .caseDeclined: return L10n.friendsCasesDeclined(lang)
        case .blocked: return L10n.blockDone(lang)
        case .blockFailed: return L10n.blockFailed(lang)
        case .failed(let error, let action, let atCap): return Self.failure(error, action, atCap: atCap, lang: lang)
        }
    }

    /// The error's wording, chosen by the server's code and by what was being done.
    static func failure(_ error: APIError, _ action: FriendsAction, atCap: Bool, lang: AppLang) -> String {
        switch error {
        case .offline, .timeout, .malformed, .interrupted:
            return ErrorText.message(error, lang: lang)
        case .server:
            break
        }
        switch error.code ?? "" {
        case "username_invalid": return L10n.friendsUsernameInvalid(lang)
        case "username_unavailable": return L10n.friendsUsernameUnavailable(lang)
        case "username_taken": return L10n.friendsUsernameTaken(lang)
        case "username_wait": return L10n.friendsWait(lang, time: ErrorText.formatWait(error.retryAfterSec, lang: lang))
        case "username_required": return L10n.friendsNeedProfile(lang)
        case "own_code": return L10n.friendsCodeOwn(lang)
        case "case_closed", "case_expired", "removed":
            return action == .cases ? L10n.friendsCasesClosed(lang) : L10n.friendsSendClosed(lang)
        case "invalid":
            switch action {
            case .profile: return L10n.friendsNameUnavailable(lang)
            case .send: return L10n.friendsSendNoRoom(lang)
            case .codeLookup: return L10n.friendsCodeInvalid(lang)
            case .search: return L10n.friendsNotFound(lang)
            default: return fallback(action, lang)
            }
        case "rate_limited":
            switch action {
            case .profile: return L10n.friendsLimitProfile(lang)
            case .search: return L10n.friendsLimitSearch(lang)
            case .codeLookup, .code: return L10n.friendsLimitCode(lang)
            case .send: return L10n.friendsSendLimit(lang)
            default: return L10n.friendsLimitRequests(lang)
            }
        case "friend_limit":
            switch action {
            case .send: return L10n.friendsSendNoRoom(lang)
            case .answer: return L10n.friendsLimitFriends(lang)
            default: return atCap ? L10n.friendsLimitFriends(lang) : L10n.friendsLimitPending(lang)
            }
        case "not_found":
            switch action {
            case .codeLookup: return L10n.friendsCodeInvalid(lang)
            case .search: return L10n.friendsNotFound(lang)
            case .answer, .unfriend, .withdraw: return L10n.friendsRequestsGone(lang)
            case .cases: return L10n.friendsCasesClosed(lang)
            default: return fallback(action, lang)
            }
        default:
            return fallback(action, lang)
        }
    }

    private static func fallback(_ action: FriendsAction, _ lang: AppLang) -> String {
        switch action {
        case .load: return L10n.friendsLoadFailed(lang)
        case .profile, .leave: return L10n.friendsLeaveFailed(lang)
        case .answer, .unfriend, .withdraw, .cases: return L10n.friendsRequestsFailed(lang)
        case .send: return L10n.friendsSendFailed(lang)
        case .search, .codeLookup, .code, .request: return L10n.friendsRequestFailed(lang)
        }
    }
}

/// The Friends area: the profile, the friend list, requests, the friend code and the
/// cases friends sent. One model for all of its pages, so a request accepted on one
/// shows on the others. The server runs every rule (age, blocks, limits); this
/// only shows what it answers.
@MainActor
@Observable
final class FriendsModel {
    enum Load: Equatable {
        case idle, loading, loaded
        /// Refused by the age check; the code says which (`age_unconfirmed`, `age_blocked`, ...).
        case gated(String)
        case failed
    }

    private(set) var load: Load = .idle
    private(set) var overview: FriendsOverview?
    private(set) var requests = FriendRequests(incoming: [], outgoing: [])
    private(set) var cases: [FriendCase] = []
    /// The friend code made in this run: the server shows it only once.
    private(set) var code: FriendCodeMade?
    /// Whether a friend code is on; nil until the server has said.
    private(set) var codeActive: Bool?
    /// Ids and names of what is being sent now, so a button can't fire twice.
    private(set) var working: Set<String> = []
    var message: FriendsMessage?

    @ObservationIgnored private let api: JudgeAPI
    /// Told when a request, accept or friend lands: the moment to offer push.
    @ObservationIgnored var onFriendAdded: (@MainActor () -> Void)?
    /// True while the Add sheet is up: the offer waits until it has closed, since a screen
    /// can not be presented over it.
    @ObservationIgnored var holdOffer = false
    @ObservationIgnored private var offerWaiting = false
    /// Bumped on reset, so an answer that arrives after a sign-out is dropped.
    @ObservationIgnored private var epoch = 0

    /// The app language sent with the profile calls; set by the app model once it exists.
    @ObservationIgnored var language: () -> AppLang = { .en }

    init(api: JudgeAPI) {
        self.api = api
    }

    var profile: FriendProfile? { overview?.profile }
    var friends: [FriendEntry] { overview?.friends ?? [] }
    var incomingCount: Int { overview?.counts.incoming ?? requests.incoming.count }
    var casesWaiting: Int { overview?.counts.casesWaiting ?? cases.count }
    var atFriendCap: Bool { friends.count >= FriendLimits.maxFriends }

    func reset() {
        epoch += 1
        load = .idle
        overview = nil
        requests = FriendRequests(incoming: [], outgoing: [])
        cases = []
        code = nil
        codeActive = nil
        working = []
        message = nil
        holdOffer = false
        offerWaiting = false
    }

    // MARK: - Loading

    /// The overview, then (once there is a profile) the requests and cases.
    func refresh() async {
        let mine = epoch
        if overview == nil { load = .loading }
        do {
            let fresh = try await api.friendsOverview(lang: language())
            guard mine == epoch else { return }
            overview = fresh
            load = .loaded
            guard fresh.profile != nil else { return }
            let list = try? await api.friendRequests()
            let caseList = try? await api.friendCases()
            guard mine == epoch else { return }
            if let list { requests = list }
            if let caseList { cases = caseList }
            if codeActive == nil, code == nil, let active = try? await api.friendCodeActive(), mine == epoch { codeActive = active }
        } catch let error as APIError {
            guard mine == epoch else { return }
            if let gate = error.code, AgeCheck.gateCodes.contains(gate) {
                load = .gated(gate)
            } else if overview == nil {
                load = .failed
            }
        } catch {}
    }

    // MARK: - Actions

    /// Runs one call; on an API error the message says why and nil comes back.
    private func run<T>(_ action: FriendsAction, _ work: () async throws -> T) async -> T? {
        let mine = epoch
        do {
            let value = try await work()
            return mine == epoch ? value : nil
        } catch let error as APIError {
            if mine == epoch { message = .failed(error, action, atCap: atFriendCap) }
            return nil
        } catch {
            return nil
        }
    }

    private func start(_ key: String) -> Bool {
        guard !working.contains(key) else { return false }
        working.insert(key)
        return true
    }

    private func finish(_ key: String) {
        working.remove(key)
    }

    /// Joins Friends or edits the profile. `username` is nil when only the name changed.
    func saveProfile(username: String?, displayName: String?) async -> Bool {
        guard start("profile") else { return false }
        defer { finish("profile") }
        if let displayName, FriendLimits.nameLength(displayName) > FriendLimits.displayNameMax {
            message = .failed(.server(status: 400, body: ApiErrorBody(code: "invalid")), .profile, atCap: false)
            return false
        }
        guard let saved = await run(.profile, { try await api.saveFriendProfile(username: username, displayName: displayName, lang: language()) }) else { return false }
        if var current = overview {
            current.profile = saved
            overview = current
        }
        message = .saved
        await refresh()
        return true
    }

    func leave() async -> Bool {
        guard start("leave") else { return false }
        defer { finish("leave") }
        guard await run(.leave, { try await api.leaveFriends() }) != nil else { return false }
        reset()
        message = .left
        await refresh()
        return true
    }

    /// The live "is it free" check. Nil when it could not be asked.
    func usernameAvailable(_ name: String) async -> Bool? {
        try? await api.friendUsernameAvailable(name)
    }

    func search(_ query: String) async -> Result<[FriendHit], APIError> {
        do {
            return .success(try await api.searchFriends(query))
        } catch let error as APIError {
            return .failure(error)
        } catch {
            return .failure(.interrupted)
        }
    }

    func lookUp(code: String) async -> Result<FriendHit, APIError> {
        do {
            return .success(try await api.lookUpFriendCode(code))
        } catch let error as APIError {
            return .failure(error)
        } catch {
            return .failure(.interrupted)
        }
    }

    /// Asks someone by username. True when sent or when it made them friends.
    func request(username: String) async -> Bool {
        guard start("request:" + username) else { return false }
        defer { finish("request:" + username) }
        guard let sent = await run(.request, { try await api.sendFriendRequest(username: username) }) else { return false }
        await afterRequest(sent, username: username)
        return true
    }

    func request(code text: String, username: String) async -> Bool {
        guard start("request:" + username) else { return false }
        defer { finish("request:" + username) }
        guard let sent = await run(.request, { try await api.sendFriendRequest(code: text) }) else { return false }
        await afterRequest(sent, username: username)
        return true
    }

    private func afterRequest(_ sent: RequestSent, username: String) async {
        message = sent.state == "friends" ? .nowFriends(username) : .requestSent
        friendAdded()
        await refresh()
    }

    private func friendAdded() {
        if holdOffer { offerWaiting = true } else { onFriendAdded?() }
    }

    /// The Add sheet closed: what waited for it can show now.
    func addSheetClosed() {
        holdOffer = false
        guard offerWaiting else { return }
        offerWaiting = false
        onFriendAdded?()
    }

    func accept(_ request: IncomingRequest) async {
        guard start(request.id) else { return }
        defer { finish(request.id) }
        guard await run(.answer, { try await api.acceptFriendRequest(request.id) }) != nil else {
            await refresh()
            return
        }
        message = .accepted
        friendAdded()
        await refresh()
    }

    func decline(_ request: IncomingRequest) async {
        guard start(request.id) else { return }
        defer { finish(request.id) }
        if await run(.answer, { try await api.declineFriendRequest(request.id) }) != nil { message = .declined }
        await refresh()
    }

    func cancel(_ request: OutgoingRequest) async {
        guard start(request.id) else { return }
        defer { finish(request.id) }
        if await run(.answer, { try await api.cancelFriendRequest(request.id) }) != nil { message = .cancelled }
        await refresh()
    }

    func unfriend(_ friend: FriendEntry) async {
        guard start(friend.id) else { return }
        defer { finish(friend.id) }
        if await run(.unfriend, { try await api.removeFriend(friend.id) }) != nil { message = .removed }
        await refresh()
    }

    /// Blocking a friend ends the friendship and every request between the two.
    func block(_ friend: FriendEntry) async {
        guard start(friend.id) else { return }
        defer { finish(friend.id) }
        let mine = epoch
        do {
            _ = try await api.block(.friend(friendshipId: friend.id, username: friend.username))
            guard mine == epoch else { return }
            message = .blocked
        } catch is CancellationError {
            return
        } catch {
            if mine == epoch { message = .blockFailed }
        }
        await refresh()
    }

    // MARK: - The friend code

    /// Makes the first code, or a new one after the person asked; the old one stops working.
    func makeCode(reset isReset: Bool) async {
        guard start("code") else { return }
        defer { finish("code") }
        guard let made = await run(.code, { try await api.makeFriendCode() }) else { return }
        code = made
        codeActive = true
        if isReset { message = .codeReset }
    }

    // MARK: - Cases from friends

    /// The invite token for a case a friend sent, or nil with a message saying why.
    func open(_ item: FriendCase) async -> String? {
        guard start(item.id) else { return nil }
        defer { finish(item.id) }
        let token = await run(.cases, { try await api.openFriendCase(item.id) })
        if token == nil { await refresh() }
        return token
    }

    func decline(_ item: FriendCase) async {
        guard start(item.id) else { return }
        defer { finish(item.id) }
        if await run(.cases, { try await api.declineFriendCase(item.id) }) != nil { message = .caseDeclined }
        await refresh()
    }

    // MARK: - Sending a case

    func sent(caseId: String) async -> [SentDelivery] {
        (try? await api.sentFriendCases(caseId: caseId)) ?? []
    }

    func send(caseId: String, to friend: FriendEntry) async -> Bool {
        guard start("send:" + friend.id) else { return false }
        defer { finish("send:" + friend.id) }
        guard await run(.send, { try await api.sendCaseToFriend(caseId: caseId, friendshipId: friend.id) }) != nil else { return false }
        message = .caseSent(friend.username)
        return true
    }

    func withdraw(caseId: String, _ delivery: SentDelivery) async -> Bool {
        guard start("withdraw:" + delivery.id) else { return false }
        defer { finish("withdraw:" + delivery.id) }
        guard await run(.withdraw, { try await api.withdrawFriendCase(caseId: caseId, deliveryId: delivery.id) }) != nil else { return false }
        message = .withdrawn
        return true
    }
}

#if DEBUG
extension FriendsModel {
    /// Screenshot fixtures: a loaded Friends area without a request.
    func showForScreenshot(overview: FriendsOverview, requests: FriendRequests, cases: [FriendCase], code: FriendCodeMade?) {
        self.overview = overview
        self.requests = requests
        self.cases = cases
        self.code = code
        codeActive = overview.profile == nil ? nil : true
        load = .loaded
    }
}
#endif

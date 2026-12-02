import Foundation

/// Plain JSON calls under `/api/v1` for the newer areas (friends, reports, blocks,
/// billing, notification settings). Each path part is one URL component, so an id
/// can never add a slash.
extension JudgeAPI {
    func apiRequest(_ method: String, _ path: [String], query: [URLQueryItem] = [], body: [String: any Sendable]? = nil) throws -> URLRequest {
        var url = baseURL.appending(path: "api/v1")
        for part in path { url = url.appending(component: part) }
        if !query.isEmpty { url = url.appending(queryItems: query) }
        var request = makeRequest(url: url, method: method, timeout: AuthTimeout.call)
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        return request
    }

    /// A call whose 2xx answer is decoded as `T`; anything else is an `APIError`.
    func call<T: Decodable & Sendable>(
        _ method: String, _ path: [String], query: [URLQueryItem] = [], body: [String: any Sendable]? = nil, as type: T.Type
    ) async throws -> T {
        let data = try await send(apiRequest(method, path, query: query, body: body))
        guard let value = try? JSONDecoder().decode(T.self, from: data) else { throw APIError.malformed }
        return value
    }

    /// A call whose answer body is not read.
    func call(_ method: String, _ path: [String], body: [String: any Sendable]? = nil) async throws {
        _ = try await send(apiRequest(method, path, body: body))
    }
}

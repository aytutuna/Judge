import Foundation

/// A one-sided verdict named by a push's private job id.
struct PushJob: Decodable, Sendable, Equatable {
    var verdictId: String
    var status: String
}

/// Push calls under `/api/v1/me`. Each names this phone by the Device-Id header.
extension JudgeAPI {
    private func pushRequest(_ path: String, method: String) -> URLRequest? {
        guard let deviceID else { return nil }
        var request = makeRequest(url: endpoint(path), method: method, timeout: AuthTimeout.call)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(deviceID, forHTTPHeaderField: "Device-Id")
        return request
    }

    /// PUT /api/v1/me/push/device with the APNs token as lowercase hex. The server works out
    /// sandbox or production itself.
    func registerPushDevice(token: String, appVersion: String, locale: String) async throws {
        guard var request = pushRequest("me/push/device", method: "PUT") else { return }
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "platform": "ios", "token": token, "appVersion": appVersion, "locale": locale,
        ])
        _ = try await send(request)
    }

    /// DELETE /api/v1/me/push/device: this phone stops getting pushes for the account.
    func removePushDevice() async throws {
        guard var request = pushRequest("me/push/device", method: "DELETE") else { return }
        request.timeoutInterval = 4
        request.httpBody = Data("{}".utf8)
        _ = try await send(request)
    }

    /// POST /api/v1/me/push/seen: the app was opened, the badge count starts again.
    func markPushSeen() async throws {
        var request = makeRequest(url: endpoint("me/push/seen"), method: "POST", timeout: AuthTimeout.call)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data("{}".utf8)
        _ = try await send(request)
    }

    /// GET /api/v1/me/jobs/{privateId}: the verdict a one-sided push opens.
    func pushJob(privateId: String) async throws -> PushJob {
        let url = endpoint("me/jobs").appending(component: privateId)
        let data = try await send(makeRequest(url: url, method: "GET", timeout: AuthTimeout.call))
        guard let job = try? JSONDecoder().decode(PushJob.self, from: data) else { throw APIError.malformed }
        return job
    }
}

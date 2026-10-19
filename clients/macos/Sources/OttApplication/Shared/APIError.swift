import Foundation
import OttDomain
import OttKernel

/// A non-2xx answer from `/api/v1`, mapped to the server error shape.
public struct ServerError: Error, Sendable, Hashable {
    public let status: Int
    public let code: ErrorCode
    public let message: String
    public let detail: [String: ErrorDetailValue]?
    /// Seconds from a `Retry-After` header (429, sometimes 503).
    public let retryAfter: TimeInterval?

    public init(status: Int, code: ErrorCode, message: String, detail: [String: ErrorDetailValue]? = nil, retryAfter: TimeInterval? = nil) {
        self.status = status; self.code = code; self.message = message; self.detail = detail; self.retryAfter = retryAfter
    }

    public init(status: Int, body: AppError, retryAfter: TimeInterval?) {
        self.init(status: status, code: body.code, message: body.message, detail: body.detail, retryAfter: retryAfter)
    }

    /// 403 `detail.reason == "BLOCKED"`.
    public var isBlocked: Bool { detail?["reason"] == .string(blockedReason) }
}

/// What every API port throws.
public enum APIError: Error, Sendable, Equatable, LocalizedError {
    case server(ServerError)
    /// No tokens are set (signed out).
    case notSignedIn
    /// The refresh failed for good, or a refreshed token was still refused. The session is gone.
    case sessionExpired
    case transport(String)
    case decoding(String)
    case invalidResponse

    public var errorDescription: String? {
        switch self {
        case let .server(error): error.message
        case .notSignedIn: "You are signed out."
        case .sessionExpired: "Your session has expired. Sign in again."
        case let .transport(message): message
        case let .decoding(message): "Unexpected response: \(message)"
        case .invalidResponse: "Invalid response from the server."
        }
    }

    public var serverError: ServerError? {
        if case let .server(error) = self { return error }
        return nil
    }
}

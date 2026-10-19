import Foundation
import OttDomain

// PORTS (D-62): declared here, in the application ring, and implemented in OttAdapters.

/// The two Supabase Auth grants this app uses.
public protocol AuthPort: Sendable {
    func signIn(email: String, password: String) async throws -> AuthTokens
    func refresh(refreshToken: String) async throws -> AuthTokens
}

/// Where tokens live between launches. The Keychain in the app, memory in tests.
public protocol TokenStorePort: Sendable {
    /// The stored session, or nil when there is none.
    func load() throws -> AuthTokens?
    /// Replaces whatever is stored (one session at a time).
    func save(_ tokens: AuthTokens) throws
    /// Deletes every stored session.
    func clear() throws
}

/// What the session store needs from whatever carries the bearer token to the API: install
/// tokens, refresh on demand, and report what happens to the session on its own (a refresh
/// triggered by a 401, a session that died).
public protocol SessionGatewayPort: Sendable {
    /// Events in order. Single consumer: the session store.
    var events: AsyncStream<SessionEvent> { get }
    /// Installs tokens after sign-in or restore, or removes them with `nil`.
    func setTokens(_ tokens: AuthTokens?) async
    /// Refreshes now, joining any refresh already in flight. Throws `APIError.sessionExpired`
    /// when the refresh token is dead.
    @discardableResult func refreshNow() async throws -> AuthTokens
}

public enum SessionEvent: Sendable, Equatable, CustomStringConvertible {
    case refreshStarted
    /// A refresh succeeded; the tokens are installed. A failed save follows as `.persistenceFailed`.
    case refreshed(AuthTokens)
    /// The token store refused a save or a clear. Carries a non-secret description only; the next
    /// refresh saves again, and a failed clear is repeated by the next sign-out.
    case persistenceFailed(String)
    /// A refresh failed for a transient reason (offline, 5xx). The session is kept.
    case refreshFailedTransiently
    /// The session is over (refresh rejected, or a fresh token was refused). Tokens are wiped.
    case sessionLost

    /// Names the event only: `.refreshed` carries tokens, which must never reach a log.
    public var description: String {
        switch self {
        case .refreshStarted: "refreshStarted"
        case .refreshed: "refreshed"
        case let .persistenceFailed(message): "persistenceFailed(\(message))"
        case .refreshFailedTransiently: "refreshFailedTransiently"
        case .sessionLost: "sessionLost"
        }
    }
}

/// What `AuthPort` throws.
public enum AuthError: Error, Sendable, Equatable, LocalizedError {
    /// Wrong email or password.
    case invalidCredentials(String)
    /// The server refused permanently (4xx): a dead refresh token, a locked account. Do not retry.
    case rejected(status: Int, code: String?, message: String)
    /// Supabase 5xx or 429: try again later; the session is not lost.
    case unavailable(status: Int, message: String)
    case transport(String)
    case malformedResponse

    /// True when the refresh token is finished and the user must sign in again.
    public var endsSession: Bool {
        if case .rejected = self { return true }
        return false
    }

    public var errorDescription: String? {
        switch self {
        case let .invalidCredentials(message): message
        case let .rejected(_, _, message): message
        case let .unavailable(_, message): message
        case let .transport(message): message
        case .malformedResponse: "Unexpected response from the sign-in server."
        }
    }
}

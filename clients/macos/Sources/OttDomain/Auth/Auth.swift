import Foundation

/// The signed-in person, as the identity provider reports them.
public struct AuthUser: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let email: String?
    public init(id: String, email: String?) { self.id = id; self.email = email }
}

/// What the Keychain keeps for one signed-in user.
public struct AuthTokens: Codable, Sendable, Hashable, CustomStringConvertible, CustomDebugStringConvertible {
    public let accessToken: String
    public let refreshToken: String
    public let expiresAt: Date
    public let user: AuthUser

    public init(accessToken: String, refreshToken: String, expiresAt: Date, user: AuthUser) {
        self.accessToken = accessToken; self.refreshToken = refreshToken; self.expiresAt = expiresAt; self.user = user
    }

    /// Never prints the tokens: logs, `dump` of a wrapping value and test failure output all go here.
    public var description: String { "AuthTokens(user: \(user.id), expiresAt: \(expiresAt), tokens: <redacted>)" }
    public var debugDescription: String { description }

    public func expires(within seconds: TimeInterval, now: Date) -> Bool {
        expiresAt.timeIntervalSince(now) <= seconds
    }
}

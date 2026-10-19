import Foundation
import OttApplication

/// The socket handshake needs a bearer token it cannot refresh itself.
extension APIClient: AccessTokenPort {
    /// The current access token, refreshed first when it is about to expire (the same leeway the
    /// HTTP calls use). A failed refresh falls back to the old token: it may still be good, and a
    /// dead session is reported through `events` by the refresh itself.
    public func accessToken() async -> String? {
        guard let current = currentTokens else { return nil }
        guard current.expires(within: SessionPolicy.refreshLeeway, now: Date()) else { return current.accessToken }
        if let fresh = try? await refreshNow() { return fresh.accessToken }
        return currentTokens?.accessToken
    }
}

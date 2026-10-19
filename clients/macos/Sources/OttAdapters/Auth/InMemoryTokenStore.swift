import Foundation
import OttApplication
import OttDomain

/// `TokenStorePort` in memory: previews, snapshots and tests.
public final class InMemoryTokenStore: TokenStorePort, @unchecked Sendable {
    private let lock = NSLock()
    private var tokens: AuthTokens?
    public init(_ tokens: AuthTokens? = nil) { self.tokens = tokens }

    public func load() throws -> AuthTokens? { lock.withLock { tokens } }
    public func save(_ tokens: AuthTokens) throws { lock.withLock { self.tokens = tokens } }
    public func clear() throws { lock.withLock { tokens = nil } }
}

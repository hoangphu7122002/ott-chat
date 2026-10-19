import Foundation
@testable import OttApplication
import OttDomain
import OttKernel

func makeTokens(access: String = "access-0", refresh: String = "refresh-0", expiresIn: TimeInterval = 3600, userId: String = "user-1") -> AuthTokens {
    AuthTokens(accessToken: access, refreshToken: refresh, expiresAt: Date().addingTimeInterval(expiresIn), user: AuthUser(id: userId, email: "an@example.com"))
}

final class FakeTokenStore: TokenStorePort, @unchecked Sendable {
    private let lock = NSLock()
    private var tokens: AuthTokens?
    init(_ tokens: AuthTokens? = nil) { self.tokens = tokens }
    func load() throws -> AuthTokens? { lock.withLock { tokens } }
    func save(_ tokens: AuthTokens) throws { lock.withLock { self.tokens = tokens } }
    func clear() throws { lock.withLock { tokens = nil } }
}

final class FakeAuth: AuthPort, @unchecked Sendable {
    private let lock = NSLock()
    private var _refreshCalls = 0
    var onSignIn: @Sendable (String, String) async throws -> AuthTokens = { _, _ in makeTokens() }
    var onRefresh: @Sendable (String) async throws -> AuthTokens = { _ in makeTokens(access: "access-1", refresh: "refresh-1") }

    var refreshCalls: Int { lock.withLock { _refreshCalls } }

    func signIn(email: String, password: String) async throws -> AuthTokens { try await onSignIn(email, password) }
    func refresh(refreshToken: String) async throws -> AuthTokens {
        lock.withLock { _refreshCalls += 1 }
        return try await onRefresh(refreshToken)
    }
}

/// Behaves like the real gateway adapter, without a network: a refresh goes through `FakeAuth`,
/// is saved to the store, and is announced on `events`.
final class FakeGateway: SessionGatewayPort, @unchecked Sendable {
    let events: AsyncStream<SessionEvent>
    private let continuation: AsyncStream<SessionEvent>.Continuation
    private let auth: FakeAuth
    private let tokenStore: FakeTokenStore
    private let lock = NSLock()
    private var _installed: AuthTokens?

    init(auth: FakeAuth, tokenStore: FakeTokenStore) {
        self.auth = auth; self.tokenStore = tokenStore
        (events, continuation) = AsyncStream.makeStream(of: SessionEvent.self)
    }

    var installed: AuthTokens? { lock.withLock { _installed } }

    func emit(_ event: SessionEvent) { continuation.yield(event) }

    func setTokens(_ tokens: AuthTokens?) async { lock.withLock { _installed = tokens } }

    func refreshNow() async throws -> AuthTokens {
        guard let current = installed else { throw APIError.notSignedIn }
        continuation.yield(.refreshStarted)
        do {
            let fresh = try await auth.refresh(refreshToken: current.refreshToken)
            lock.withLock { _installed = fresh }
            try? tokenStore.save(fresh)
            continuation.yield(.refreshed(fresh))
            return fresh
        } catch let error as AuthError where error.endsSession {
            lock.withLock { _installed = nil }
            try? tokenStore.clear()
            continuation.yield(.sessionLost)
            throw APIError.sessionExpired
        } catch {
            continuation.yield(.refreshFailedTransiently)
            throw APIError.transport(error.localizedDescription)
        }
    }
}

/// Polls until `condition` holds (state changes hop through the main actor).
@MainActor
func waitUntil(timeout: TimeInterval = 3, _ condition: @MainActor () -> Bool) async -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
        if condition() { return true }
        try? await Task.sleep(for: .milliseconds(10))
    }
    return condition()
}

/// Yields to the scheduler until `condition` holds, at most `maxYields` times. No clock involved.
@MainActor
func yieldUntil(maxYields: Int = 20_000, _ condition: @MainActor () -> Bool) async -> Bool {
    for _ in 0..<maxYields {
        if condition() { return true }
        await Task.yield()
    }
    return condition()
}

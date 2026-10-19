import Foundation
import Testing
@testable import OttAdapters
import OttApplication
import OttDomain
import OttKernel
import OttPlatform

private struct Locked: Error, LocalizedError {
    var errorDescription: String? { "keychain locked" }
}

/// Fails the first `failures` saves, then behaves.
private final class FlakyTokenStore: TokenStorePort, @unchecked Sendable {
    private let lock = NSLock()
    private var failures: Int
    private var tokens: AuthTokens?
    init(failures: Int) { self.failures = failures }

    func load() throws -> AuthTokens? { lock.withLock { tokens } }
    func save(_ tokens: AuthTokens) throws {
        try lock.withLock {
            if failures > 0 { failures -= 1; throw Locked() }
            self.tokens = tokens
        }
    }
    func clear() throws { lock.withLock { tokens = nil } }
}

/// Review finding 8: `APIClient` reports a failed save as a non-secret event, and the next
/// refresh saves again.
@Suite struct PersistRetryTests {
    @Test func failedSaveIsReportedAndTheNextRefreshRetries() async throws {
        let counter = Counter()
        let server = StubServer { _ in
            let n = counter.next()
            return .json(200, [
                "access_token": "access-\(n)", "token_type": "bearer", "expires_in": 3600, "refresh_token": "refresh-\(n)",
                "user": ["id": "user-1", "email": "an@example.com"],
            ])
        }
        let store = FlakyTokenStore(failures: 1)
        let auth = SupabaseAuthAdapter(supabaseURL: server.supabaseURL, anonKey: "anon-key", transport: server.transport)
        let client = APIClient(config: server.config, auth: auth, tokenStore: store, transport: server.transport)
        await client.setTokens(makeTokens())
        var events = client.events.makeAsyncIterator()

        let first = try await client.refreshNow()
        #expect(first.accessToken == "access-1", "the in-memory session still advances")
        #expect(try store.load() == nil)
        #expect(await events.next() == .refreshStarted)
        if case .refreshed? = await events.next() {} else { Issue.record("expected .refreshed") }
        let reported = await events.next()
        #expect(reported == .persistenceFailed("keychain locked"))
        #expect(!String(describing: reported).contains("access-1"))

        let second = try await client.refreshNow()
        #expect(try store.load()?.accessToken == second.accessToken, "the next refresh saved")
    }
}

private final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0
    func next() -> Int { lock.withLock { value += 1; return value } }
}

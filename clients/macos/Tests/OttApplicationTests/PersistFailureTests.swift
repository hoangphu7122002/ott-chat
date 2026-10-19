import Foundation
import Testing
@testable import OttApplication
import OttDomain

private struct DiskFull: Error, LocalizedError {
    var errorDescription: String? { "disk full" }
}

private final class FailingSaveStore: TokenStorePort, @unchecked Sendable {
    func load() throws -> AuthTokens? { nil }
    func save(_ tokens: AuthTokens) throws { throw DiskFull() }
    func clear() throws {}
}

/// Review finding 8: a failed save is reported, not swallowed.
@MainActor
@Suite struct PersistFailureTests {
    private func makeStore(_ tokenStore: any TokenStorePort) -> (SessionStore, FakeGateway) {
        let auth = FakeAuth()
        let gateway = FakeGateway(auth: auth, tokenStore: FakeTokenStore())
        return (SessionStore(gateway: gateway, auth: auth, tokenStore: tokenStore), gateway)
    }

    @Test func signInWithAFailingSaveStaysSignedInAndReportsIt() async {
        let (store, _) = makeStore(FailingSaveStore())

        await store.signIn(email: "an@example.com", password: "pw")

        #expect(store.state.isSignedIn)
        #expect(store.persistenceError == "disk full")
    }

    @Test func aLaterSuccessfulRefreshClearsTheReport() async {
        let (store, gateway) = makeStore(FailingSaveStore())
        await store.signIn(email: "an@example.com", password: "pw")
        #expect(store.persistenceError != nil)

        gateway.emit(.refreshStarted)
        #expect(await waitUntil { if case .refreshing = store.state { true } else { false } })
        gateway.emit(.refreshed(makeTokens(access: "access-1")))

        #expect(await waitUntil { store.persistenceError == nil })
    }

    @Test func persistenceEventSetsTheReport() async {
        let (store, gateway) = makeStore(FakeTokenStore())
        gateway.emit(.persistenceFailed("keychain locked"))
        #expect(await waitUntil { store.persistenceError == "keychain locked" })
    }
}

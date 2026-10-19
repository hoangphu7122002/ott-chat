import Foundation
import Testing
@testable import OttAdapters
import OttApplication
import OttDomain
import OttKernel
import OttPlatform

private let tokenPath = "/auth/v1/token"

private func okReply(access: String, refresh: String, userId: String, delay: TimeInterval) -> StubReply {
    .json(200, [
        "access_token": access, "token_type": "bearer", "expires_in": 3600, "refresh_token": refresh,
        "user": ["id": userId, "email": "an@example.com"],
    ], delay: delay)
}

private let rejected = StubReply.json(400, ["error_code": "refresh_token_not_found", "msg": "gone"], delay: 0.4)

/// Review finding 1: a sign-out (or another user's sign-in) while a refresh is in flight must not
/// be undone by that refresh finishing later.
@MainActor
@Suite struct RefreshGenerationTests {
    private struct Rig {
        let api: APIClient
        let store: InMemoryTokenStore
        let server: StubServer
    }

    private func makeRig(_ route: @escaping @Sendable (RecordedRequest) -> StubReply) async -> Rig {
        let server = StubServer(route)
        let store = InMemoryTokenStore(makeTokens(userId: "user-a"))
        let auth = SupabaseAuthAdapter(supabaseURL: server.supabaseURL, anonKey: "anon-key", transport: server.transport)
        let api = APIClient(config: server.config, auth: auth, tokenStore: store, transport: server.transport)
        await api.setTokens(makeTokens(userId: "user-a"))
        return Rig(api: api, store: store, server: server)
    }

    private func startRefresh(_ rig: Rig) async -> Task<AuthTokens, any Error> {
        let task = Task { try await rig.api.refreshNow() }
        _ = await waitUntil { rig.server.requests(path: tokenPath).count == 1 }
        return task
    }

    @Test func signOutMidRefreshLeavesTokensAndKeychainNil() async throws {
        let rig = await makeRig { _ in okReply(access: "access-1", refresh: "refresh-1", userId: "user-a", delay: 0.4) }
        let refresh = await startRefresh(rig)

        // What SessionStore.wipeSession does.
        await rig.api.setTokens(nil)
        try rig.store.clear()

        await #expect(throws: APIError.notSignedIn) { _ = try await refresh.value }
        #expect(await rig.api.currentTokens == nil)
        #expect(try rig.store.load() == nil)
    }

    @Test func otherUsersSignInIsNotOverwrittenByASucceedingRefresh() async throws {
        let rig = await makeRig { _ in okReply(access: "access-a1", refresh: "refresh-a1", userId: "user-a", delay: 0.4) }
        let refresh = await startRefresh(rig)

        let b = makeTokens(access: "access-b", refresh: "refresh-b", userId: "user-b")
        try rig.store.save(b)
        await rig.api.setTokens(b)

        await #expect(throws: APIError.notSignedIn) { _ = try await refresh.value }
        #expect(await rig.api.currentTokens == b)
        #expect(try rig.store.load() == b)
    }

    @Test func otherUsersSignInIsNotWipedByARejectedRefresh() async throws {
        let rig = await makeRig { _ in rejected }
        let refresh = await startRefresh(rig)

        let b = makeTokens(access: "access-b", refresh: "refresh-b", userId: "user-b")
        try rig.store.save(b)
        await rig.api.setTokens(b)

        await #expect(throws: APIError.notSignedIn) { _ = try await refresh.value }
        #expect(await rig.api.currentTokens == b)
        #expect(try rig.store.load() == b)
    }

    @Test func newSessionCanRefreshWhileTheOldRefreshIsPending() async throws {
        let rig = await makeRig { request in
            request.bodyJSON?["refresh_token"] as? String == "refresh-b"
                ? okReply(access: "access-b1", refresh: "refresh-b1", userId: "user-b", delay: 0)
                : okReply(access: "access-a1", refresh: "refresh-a1", userId: "user-a", delay: 0.4)
        }
        let old = await startRefresh(rig)
        await rig.api.setTokens(makeTokens(access: "access-b", refresh: "refresh-b", userId: "user-b"))

        let fresh = try await rig.api.refreshNow()

        #expect(fresh.user.id == "user-b")
        await #expect(throws: APIError.notSignedIn) { _ = try await old.value }
        #expect(await rig.api.currentTokens?.accessToken == "access-b1")
    }
}

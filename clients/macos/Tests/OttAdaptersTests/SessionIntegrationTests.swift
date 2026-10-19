import Foundation
import Testing
@testable import OttAdapters
import OttApplication
import OttDomain
import OttKernel
import OttPlatform

private func tokenReply(access: String, refresh: String, delay: TimeInterval = 0) -> StubReply {
    .json(200, [
        "access_token": access, "token_type": "bearer", "expires_in": 3600, "refresh_token": refresh,
        "user": ["id": "user-1", "email": "an@example.com"],
    ], delay: delay)
}

private let expiredReply = StubReply.json(401, ["error": ["code": "UNAUTHORISED", "message": "expired"]])

/// The real adapters wired the way the composition root wires them, over a stubbed network.
@MainActor
@Suite struct SessionIntegrationTests {
    private struct Rig {
        let store: SessionStore
        let api: APIClient
        let tokens: InMemoryTokenStore
        let server: StubServer
    }

    private func makeRig(route: @escaping @Sendable (RecordedRequest) -> StubReply) -> Rig {
        let server = StubServer(route)
        let tokens = InMemoryTokenStore()
        let auth = SupabaseAuthAdapter(supabaseURL: server.supabaseURL, anonKey: "anon-key", transport: server.transport)
        let api = APIClient(config: server.config, auth: auth, tokenStore: tokens, transport: server.transport)
        return Rig(store: SessionStore(gateway: api, auth: auth, tokenStore: tokens), api: api, tokens: tokens, server: server)
    }

    @Test func signInThenARefreshInsideARequestShowsAsRefreshing() async throws {
        let rig = makeRig { request in
            if request.path == "/auth/v1/token" {
                return request.url.query == "grant_type=password"
                    ? tokenReply(access: "access-0", refresh: "refresh-0")
                    : tokenReply(access: "access-1", refresh: "refresh-1", delay: 0.4)
            }
            return request.bearer == "access-1" ? .json(200, [:]) : expiredReply
        }
        await rig.store.signIn(email: "an@example.com", password: "pw")
        let user = try #require(rig.store.user)
        #expect(try rig.tokens.load()?.accessToken == "access-0")

        let call = Task { try await rig.api.send(.get("/anything"), as: EmptyResponse.self) }
        #expect(await waitUntil { rig.store.state == .refreshing(user) })
        _ = try await call.value

        #expect(await waitUntil { rig.store.state == .signedIn(user) })
        #expect(try rig.tokens.load()?.accessToken == "access-1")
        #expect(rig.server.requests(path: "/auth/v1/token").count == 2)
    }

    @Test func aDeadRefreshTokenSignsOutAndWipes() async throws {
        let rig = makeRig { request in
            if request.path == "/auth/v1/token" {
                return request.url.query == "grant_type=password"
                    ? tokenReply(access: "access-0", refresh: "refresh-0")
                    : .json(400, ["error_code": "refresh_token_not_found", "msg": "gone"])
            }
            return expiredReply
        }
        await rig.store.signIn(email: "an@example.com", password: "pw")
        var wiped = false
        rig.store.addSignOutHook { wiped = true }

        await #expect(throws: APIError.sessionExpired) { _ = try await rig.api.send(.get("/anything"), as: EmptyResponse.self) }

        #expect(await waitUntil { rig.store.state == .signedOut })
        #expect(try rig.tokens.load() == nil)
        #expect(wiped)
    }

    @Test func restoreFromStoredTokensThenSignOut() async throws {
        let rig = makeRig { _ in .json(200, [:]) }
        try rig.tokens.save(makeTokens())

        await rig.store.restore()
        #expect(rig.store.state.isSignedIn)
        #expect(await rig.api.currentTokens?.accessToken == "access-0")

        await rig.store.signOut()
        #expect(rig.store.state == .signedOut)
        #expect(try rig.tokens.load() == nil)
        #expect(await rig.api.currentTokens == nil)
    }
}

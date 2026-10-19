import Foundation
import Testing
@testable import OttAdapters
import OttApplication
import OttDomain

/// `APIClient` as the socket's `AccessTokenPort`: a token about to expire is refreshed first.
@Suite struct AccessTokenTests {
    private func makeClient(_ server: StubServer, tokens: AuthTokens?) async -> APIClient {
        let auth = SupabaseAuthAdapter(supabaseURL: server.supabaseURL, anonKey: "k", transport: server.transport)
        let client = APIClient(config: server.config, auth: auth, tokenStore: InMemoryTokenStore(), transport: server.transport)
        await client.setTokens(tokens)
        return client
    }

    @Test func aFreshTokenIsReturnedAsIs() async throws {
        let server = StubServer { _ in StubReply(status: 500) }
        let client = await makeClient(server, tokens: makeTokens(access: "access-0", expiresIn: 3600))
        let port: any AccessTokenPort = client
        #expect(await port.accessToken() == "access-0")
        #expect(server.requests.isEmpty)
    }

    @Test func aTokenAboutToExpireIsRefreshedFirst() async throws {
        let server = StubServer { _ in (try! .fixture("supabase-token")) }
        let client = await makeClient(server, tokens: makeTokens(access: "access-0", expiresIn: 5))
        #expect(await client.accessToken() == "access-1")
        #expect(server.requests.count == 1)
    }

    @Test func aFailedRefreshFallsBackToTheOldTokenWhichMayStillBeGood() async throws {
        let server = StubServer { _ in StubReply(status: 503) }
        let client = await makeClient(server, tokens: makeTokens(access: "access-0", expiresIn: 5))
        #expect(await client.accessToken() == "access-0")
    }

    @Test func signedOutHasNoToken() async throws {
        let server = StubServer { _ in StubReply(status: 500) }
        let client = await makeClient(server, tokens: nil)
        #expect(await client.accessToken() == nil)
    }
}

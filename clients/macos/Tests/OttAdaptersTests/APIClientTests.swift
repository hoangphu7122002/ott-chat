import Foundation
import Testing
@testable import OttAdapters
import OttApplication
import OttDomain
import OttKernel
import OttPlatform

private let supabaseTokenPath = "/auth/v1/token"

private func tokenReply(access: String, refresh: String, userId: String = "user-1") -> StubReply {
    .json(200, [
        "access_token": access, "token_type": "bearer", "expires_in": 3600, "refresh_token": refresh,
        "user": ["id": userId, "email": "an@example.com"],
    ])
}

@Suite struct APIClientTests {
    private func makeClient(
        _ server: StubServer, tokens: AuthTokens? = makeTokens(), store: InMemoryTokenStore = InMemoryTokenStore()
    ) async -> APIClient {
        let auth = SupabaseAuthAdapter(supabaseURL: server.supabaseURL, anonKey: "anon-key", transport: server.transport)
        let client = APIClient(config: server.config, auth: auth, tokenStore: store, transport: server.transport)
        await client.setTokens(tokens)
        return client
    }

    @Test func addsBearerAndDecodes() async throws {
        let server = StubServer { _ in (try? .fixture("profile")) ?? StubReply(status: 500) }
        let client = await makeClient(server)

        let profile: ProfileDto = try await client.get("/me")

        #expect(profile.displayName == "An")
        let request = try #require(server.requests.first)
        #expect(request.method == "GET")
        #expect(request.path == "/api/v1/me")
        #expect(request.bearer == "access-0")
        #expect(request.headers["Accept"] == "application/json")
    }

    @Test func encodesQueryStringsStrictly() async throws {
        let server = StubServer { _ in .json(200, []) }
        let client = await makeClient(server)

        let _: [UserSearchResultDto] = try await client.get("/users", query: [URLQueryItem(name: "q", value: "a+b@x.com tr\u{1EA7}n&")])

        let url = try #require(server.requests.first?.url.absoluteString)
        #expect(url.hasSuffix("/api/v1/users?q=a%2Bb%40x.com%20tr%E1%BA%A7n%26"))
    }

    @Test func sendsJSONBodiesAndHandlesNoContent() async throws {
        let server = StubServer { _ in .noContent }
        let client = await makeClient(server)

        try await client.sendVoid(.put("/conversations/c1/read", body: ReadPositionRequest(seq: 12)))

        let request = try #require(server.requests.first)
        #expect(request.method == "PUT")
        #expect(request.headers["Content-Type"] == "application/json")
        #expect(request.bodyJSON?["seq"] as? Int == 12)
    }

    @Test func refreshesOnceOn401AndRetriesOnce() async throws {
        let store = InMemoryTokenStore(makeTokens())
        let server = StubServer { request in
            if request.path == supabaseTokenPath { return tokenReply(access: "access-1", refresh: "refresh-1") }
            return request.bearer == "access-1" ? (try! .fixture("profile")) : .json(401, ["error": ["code": "UNAUTHORISED", "message": "expired"]])
        }
        let client = await makeClient(server, store: store)
        var events = client.events.makeAsyncIterator()

        let profile: ProfileDto = try await client.get("/me")

        #expect(profile.id == "11111111-1111-4111-8111-111111111111")
        let calls = server.requests.filter { $0.path == "/api/v1/me" }
        #expect(calls.map(\.bearer) == ["access-0", "access-1"])
        let refreshes = server.requests(path: supabaseTokenPath)
        #expect(refreshes.count == 1)
        #expect(refreshes[0].url.query == "grant_type=refresh_token")
        #expect(refreshes[0].headers["apikey"] == "anon-key")
        #expect(refreshes[0].bodyJSON?["refresh_token"] as? String == "refresh-0")
        #expect(try store.load()?.refreshToken == "refresh-1")
        #expect(await client.currentTokens?.accessToken == "access-1")
        #expect(await events.next() == .refreshStarted)
        if case .refreshed(let tokens)? = await events.next() { #expect(tokens.accessToken == "access-1") } else { Issue.record("expected .refreshed") }
    }

    @Test func threeConcurrent401sShareOneRefresh() async throws {
        let server = StubServer { request in
            if request.path == supabaseTokenPath { return tokenReply(access: "access-1", refresh: "refresh-1").with(delay: 0.3) }
            return request.bearer == "access-1" ? (try! .fixture("profile")) : .json(401, ["error": ["code": "UNAUTHORISED", "message": "expired"]])
        }
        let client = await makeClient(server)

        let results = try await withThrowingTaskGroup(of: String.self) { group in
            for _ in 0..<3 {
                group.addTask { (try await client.get("/me") as ProfileDto).id }
            }
            return try await group.reduce(into: []) { $0.append($1) }
        }

        #expect(results.count == 3)
        #expect(server.requests(path: supabaseTokenPath).count == 1, "concurrent 401s must share one refresh")
        let calls = server.requests.filter { $0.path == "/api/v1/me" }
        #expect(calls.count == 6)
        #expect(calls.filter { $0.bearer == "access-0" }.count == 3)
        #expect(calls.filter { $0.bearer == "access-1" }.count == 3)
    }

    @Test func refreshesBeforeTheTokenExpires() async throws {
        let server = StubServer { request in
            if request.path == supabaseTokenPath { return tokenReply(access: "access-1", refresh: "refresh-1") }
            return try! .fixture("profile")
        }
        let client = await makeClient(server, tokens: makeTokens(expiresIn: 5))

        let _: ProfileDto = try await client.get("/me")

        let calls = server.requests.filter { $0.path == "/api/v1/me" }
        #expect(calls.map(\.bearer) == ["access-1"], "no 401 round trip when the token is about to expire")
        #expect(server.requests(path: supabaseTokenPath).count == 1)
    }

    @Test func a401AfterRefreshEndsTheSession() async throws {
        let store = InMemoryTokenStore(makeTokens())
        let server = StubServer { request in
            if request.path == supabaseTokenPath { return tokenReply(access: "access-1", refresh: "refresh-1") }
            return .json(401, ["error": ["code": "UNAUTHORISED", "message": "no"]])
        }
        let client = await makeClient(server, store: store)

        await #expect(throws: APIError.sessionExpired) { let _: ProfileDto = try await client.get("/me") }

        #expect(server.requests.filter { $0.path == "/api/v1/me" }.count == 2, "retry exactly once")
        #expect(try store.load() == nil)
        #expect(await client.currentTokens == nil)
    }

    @Test func rejectedRefreshEndsTheSession() async throws {
        let store = InMemoryTokenStore(makeTokens())
        let server = StubServer { request in
            if request.path == supabaseTokenPath {
                return .json(400, ["code": 400, "error_code": "refresh_token_not_found", "msg": "Invalid Refresh Token"])
            }
            return .json(401, ["error": ["code": "UNAUTHORISED", "message": "expired"]])
        }
        let client = await makeClient(server, store: store)
        var events = client.events.makeAsyncIterator()

        await #expect(throws: APIError.sessionExpired) { let _: ProfileDto = try await client.get("/me") }

        #expect(try store.load() == nil)
        #expect(await events.next() == .refreshStarted)
        #expect(await events.next() == .sessionLost)
        await #expect(throws: APIError.notSignedIn) { let _: ProfileDto = try await client.get("/me") }
    }

    @Test func transientRefreshFailureKeepsTheSession() async throws {
        let store = InMemoryTokenStore(makeTokens())
        let server = StubServer { request in
            if request.path == supabaseTokenPath { return .json(503, ["msg": "down"]) }
            return .json(401, ["error": ["code": "UNAUTHORISED", "message": "expired"]])
        }
        let client = await makeClient(server, store: store)
        var events = client.events.makeAsyncIterator()

        await #expect(throws: (any Error).self) { let _: ProfileDto = try await client.get("/me") }

        #expect(try store.load()?.refreshToken == "refresh-0")
        #expect(await client.currentTokens?.accessToken == "access-0")
        #expect(await events.next() == .refreshStarted)
        #expect(await events.next() == .refreshFailedTransiently)
    }

    @Test func signedOutClientThrowsWithoutCalling() async throws {
        let server = StubServer { _ in .json(200, [:]) }
        let client = await makeClient(server, tokens: nil)

        await #expect(throws: APIError.notSignedIn) { let _: ProfileDto = try await client.get("/me") }
        #expect(server.requests.isEmpty)
    }

    // MARK: Error mapping

    @Test func mapsTheServerErrorShape() async throws {
        let server = StubServer { _ in (try! .fixture("error-conflict", status: 409)) }
        let client = await makeClient(server)

        do {
            try await client.sendVoid(.post("/admin/users/u1/lock"))
            Issue.record("expected a throw")
        } catch let APIError.server(error) {
            #expect(error.status == 409)
            #expect(error.code == .conflict)
            #expect(error.message == "an admin cannot be locked")
            #expect(error.retryAfter == nil)
        }
    }

    @Test func carriesDetailForBlockedPairs() async throws {
        let server = StubServer { _ in (try! .fixture("error-blocked", status: 403)) }
        let client = await makeClient(server)

        do {
            try await client.sendVoid(.post("/conversations"))
            Issue.record("expected a throw")
        } catch let APIError.server(error) {
            #expect(error.code == .forbidden)
            #expect(error.isBlocked)
        }
    }

    @Test func carries429RetryAfter() async throws {
        let server = StubServer { _ in
            .json(429, ["error": ["code": "RATE_LIMITED", "message": "slow down"]], headers: ["Retry-After": "7"])
        }
        let client = await makeClient(server)

        do {
            let _: ProfileDto = try await client.get("/me")
            Issue.record("expected a throw")
        } catch let APIError.server(error) {
            #expect(error.status == 429)
            #expect(error.code == .unknown("RATE_LIMITED"))
            #expect(error.retryAfter == 7)
        }
    }

    @Test func mapsGatewayShapesThatAreNotOurs() async throws {
        let server = StubServer { _ in .json(429, ["message": "Too Many Requests"], headers: ["Retry-After": "2"]) }
        let client = await makeClient(server)

        do {
            let _: ProfileDto = try await client.get("/me")
            Issue.record("expected a throw")
        } catch let APIError.server(error) {
            #expect(error.status == 429)
            #expect(error.code == .unknown("HTTP_429"))
            #expect(error.message == "Too Many Requests")
            #expect(error.retryAfter == 2)
        }
    }

    @Test func mapsNonJSONBodies() async throws {
        let server = StubServer { _ in StubReply(status: 502, body: Data("<html>bad gateway</html>".utf8)) }
        let client = await makeClient(server)

        do {
            let _: ProfileDto = try await client.get("/me")
            Issue.record("expected a throw")
        } catch let APIError.server(error) {
            #expect(error.status == 502)
            #expect(error.code == .unknown("HTTP_502"))
        }
    }

    @Test func badBodyIsADecodingError() async throws {
        let server = StubServer { _ in .json(200, ["unexpected": true]) }
        let client = await makeClient(server)

        do {
            let _: ProfileDto = try await client.get("/me")
            Issue.record("expected a throw")
        } catch let error as APIError {
            guard case .decoding = error else { Issue.record("got \(error)"); return }
        }
    }

    @Test func retryAfterAcceptsSecondsAndDates() {
        #expect(APIClient.parseRetryAfter("30") == 30)
        #expect(APIClient.parseRetryAfter(" 5 ") == 5)
        #expect(APIClient.parseRetryAfter("-3") == 0)
        #expect(APIClient.parseRetryAfter("Wed, 21 Oct 2015 07:28:00 GMT") == 0)
        #expect(APIClient.parseRetryAfter("soon") == nil)
    }
}

extension StubReply {
    func with(delay: TimeInterval) -> StubReply {
        var copy = self
        copy.delay = delay
        return copy
    }
}

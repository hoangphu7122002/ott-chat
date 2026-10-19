import Foundation
import Testing
@testable import OttAdapters
import OttApplication
import OttDomain
import OttKernel
import OttPlatform

@Suite struct SupabaseAuthTests {
    private func auth(_ server: StubServer) -> SupabaseAuthAdapter {
        SupabaseAuthAdapter(supabaseURL: server.supabaseURL, anonKey: "anon-key", transport: server.transport, time: ManualTimeSource(Date(timeIntervalSince1970: 1_000)))
    }

    @Test func passwordGrant() async throws {
        let server = StubServer { _ in (try! .fixture("supabase-token")) }

        let tokens = try await auth(server).signIn(email: "an@example.com", password: "correct-horse-8")

        let request = try #require(server.requests.first)
        #expect(request.method == "POST")
        #expect(request.path == "/auth/v1/token")
        #expect(request.url.query == "grant_type=password")
        #expect(request.headers["apikey"] == "anon-key")
        #expect(request.bodyJSON?["email"] as? String == "an@example.com")
        #expect(request.bodyJSON?["password"] as? String == "correct-horse-8")
        #expect(tokens.accessToken == "access-1")
        #expect(tokens.refreshToken == "refresh-1")
        #expect(tokens.user == AuthUser(id: "11111111-1111-4111-8111-111111111111", email: "an@example.com"))
        #expect(tokens.expiresAt == Date(timeIntervalSince1970: 1_792_400_000))
    }

    @Test func expiryFallsBackToExpiresIn() async throws {
        let server = StubServer { _ in
            .json(200, ["access_token": "a", "refresh_token": "r", "expires_in": 60, "user": ["id": "u"]])
        }

        let tokens = try await auth(server).signIn(email: "e", password: "p")

        #expect(tokens.expiresAt == Date(timeIntervalSince1970: 1_060))
        #expect(tokens.user.email == nil)
    }

    @Test func refreshGrant() async throws {
        let server = StubServer { _ in (try! .fixture("supabase-token")) }

        _ = try await auth(server).refresh(refreshToken: "refresh-0")

        let request = try #require(server.requests.first)
        #expect(request.url.query == "grant_type=refresh_token")
        #expect(request.bodyJSON?["refresh_token"] as? String == "refresh-0")
    }

    @Test func wrongPasswordIsInvalidCredentials() async throws {
        let server = StubServer { _ in
            .json(400, ["code": 400, "error_code": "invalid_credentials", "msg": "Invalid login credentials"])
        }

        await #expect(throws: AuthError.invalidCredentials("Invalid login credentials")) {
            _ = try await auth(server).signIn(email: "e", password: "bad")
        }
    }

    @Test func deadRefreshTokenEndsTheSession() async throws {
        let server = StubServer { _ in .json(400, ["error": "invalid_grant", "error_description": "Invalid Refresh Token: Already Used"]) }

        do {
            _ = try await auth(server).refresh(refreshToken: "old")
            Issue.record("expected a throw")
        } catch let error as AuthError {
            #expect(error.endsSession)
            #expect(error == .rejected(status: 400, code: "invalid_grant", message: "Invalid Refresh Token: Already Used"))
        }
    }

    @Test func lockedAccountIsRejected() async throws {
        let server = StubServer { _ in .json(403, ["code": 403, "error_code": "user_banned", "msg": "User is banned"]) }

        do {
            _ = try await auth(server).signIn(email: "e", password: "p")
            Issue.record("expected a throw")
        } catch let error as AuthError {
            #expect(error == .rejected(status: 403, code: "user_banned", message: "User is banned"))
        }
    }

    @Test func outagesAreNotSessionEnding() async throws {
        let server = StubServer { _ in .json(503, ["msg": "unavailable"]) }

        do {
            _ = try await auth(server).refresh(refreshToken: "r")
            Issue.record("expected a throw")
        } catch let error as AuthError {
            #expect(!error.endsSession)
            #expect(error == .unavailable(status: 503, message: "unavailable"))
        }
    }

    @Test func rateLimitsAreNotSessionEnding() async throws {
        let server = StubServer { _ in .json(429, ["msg": "slow down"]) }

        do {
            _ = try await auth(server).refresh(refreshToken: "r")
            Issue.record("expected a throw")
        } catch let error as AuthError {
            #expect(!error.endsSession)
        }
    }

    @Test func malformedSuccessBody() async throws {
        let server = StubServer { _ in .json(200, ["nope": 1]) }

        await #expect(throws: AuthError.malformedResponse) { _ = try await auth(server).signIn(email: "e", password: "p") }
    }

    @Test func offlineIsATransportError() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = []
        let auth = SupabaseAuthAdapter(supabaseURL: URL(string: "http://127.0.0.1:1")!, anonKey: "k", transport: HTTPTransport(session: URLSession(configuration: configuration)))

        do {
            _ = try await auth.signIn(email: "e", password: "p")
            Issue.record("expected a throw")
        } catch let error as AuthError {
            guard case .transport = error else { Issue.record("got \(error)"); return }
            #expect(!error.endsSession)
        }
    }
}

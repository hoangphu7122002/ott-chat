import Foundation
import Testing
@testable import OttAdapters
import OttApplication
import OttDomain
import OttKernel

/// F1 (FR-1.17, D-175) and F2 (FR-2.12, D-176): the QR and invite-link ports map to the routes in
/// `services/identity/.../routes.ts` and `services/chat/.../routes.ts`.
@Suite struct InviteRoutingTests {
    private let token = "AbCdEfGhIjKlMnOpQrStUvWxYz012345"

    private func makeClient(_ server: StubServer) async -> APIClient {
        let auth = SupabaseAuthAdapter(supabaseURL: server.supabaseURL, anonKey: "k", transport: server.transport)
        let client = APIClient(config: server.config, auth: auth, tokenStore: InMemoryTokenStore(), transport: server.transport)
        await client.setTokens(makeTokens())
        return client
    }

    private func lastRequest(_ server: StubServer) throws -> RecordedRequest { try #require(server.requests.last) }

    @Test func friendQrRoutes() async throws {
        let server = StubServer { request in
            request.path.hasPrefix("/api/v1/users/by-qr/")
                ? .json(200, ["id": "u1", "displayName": "An", "avatarUrl": NSNull(), "coverUrl": NSNull(), "friendship": "none"])
                : .json(200, ["token": "t1"])
        }
        let qr: any FriendQrAPIPort = await makeClient(server)

        let mine = try await qr.myQr()
        var request = try lastRequest(server)
        #expect(mine.token == "t1")
        #expect(request.method == "GET" && request.path == "/api/v1/me/qr")

        _ = try await qr.rotateMyQr()
        request = try lastRequest(server)
        #expect(request.method == "POST" && request.path == "/api/v1/me/qr/rotate")
        #expect(request.body == nil)

        let profile = try await qr.userByQr(token: token)
        request = try lastRequest(server)
        #expect(profile.id == "u1")
        #expect(request.method == "GET" && request.path == "/api/v1/users/by-qr/\(token)")
    }

    @Test func aTokenCannotChangeThePath() async throws {
        let server = StubServer { _ in .json(404, ["error": ["code": "NOT_FOUND", "message": "profile not found"]]) }
        let qr: any FriendQrAPIPort = await makeClient(server)

        _ = try? await qr.userByQr(token: "a/../b c?x=1#y")
        let request = try lastRequest(server)
        #expect(request.url.absoluteString.hasSuffix("/api/v1/users/by-qr/a%2F..%2Fb%20c%3Fx%3D1%23y"))
        #expect(request.url.query == nil)
    }

    @Test func groupInviteRoutes() async throws {
        let server = StubServer { request -> StubReply in
            let created: [String: Any] = ["token": "tok", "createdAt": "c", "expiresAt": NSNull(), "maxUses": 3, "useCount": 0, "usable": true]
            if request.method == "GET", request.path == "/api/v1/conversations/g1/invite" { return .json(200, ["invite": NSNull()]) }
            if request.method == "POST", request.path == "/api/v1/conversations/g1/invite" { return .json(201, created) }
            if request.method == "DELETE", request.path == "/api/v1/conversations/g1/invite" { return .noContent }
            if request.method == "POST", request.path.hasPrefix("/api/v1/conversations/join/") {
                return .json(200, ["conversationId": "g1", "joined": true])
            }
            return StubReply(status: 404)
        }
        let invites: any GroupInviteAPIPort = await makeClient(server)

        #expect(try await invites.groupInvite(conversationId: "g1").invite == nil)
        var request = try lastRequest(server)
        #expect(request.method == "GET" && request.path == "/api/v1/conversations/g1/invite")

        let made = try await invites.createGroupInvite(conversationId: "g1", CreateGroupInviteRequest(expiry: .never, maxUses: 3))
        request = try lastRequest(server)
        #expect(made.token == "tok" && made.maxUses == 3)
        #expect(request.method == "POST" && request.path == "/api/v1/conversations/g1/invite")
        let body: [String: Any] = try #require(request.bodyJSON)
        #expect(body["expiresInDays"] is NSNull)
        #expect(body["maxUses"] as? Int == 3)

        // the defaults leave both fields out, so the server picks 7 days and unlimited
        _ = try await invites.createGroupInvite(conversationId: "g1", CreateGroupInviteRequest())
        request = try lastRequest(server)
        let defaults: [String: Any] = try #require(request.bodyJSON)
        #expect(defaults.isEmpty)

        try await invites.revokeGroupInvite(conversationId: "g1")
        request = try lastRequest(server)
        #expect(request.method == "DELETE" && request.path == "/api/v1/conversations/g1/invite")

        let joined = try await invites.joinGroup(token: token)
        request = try lastRequest(server)
        #expect(joined == JoinGroupResponse(conversationId: "g1", joined: true))
        #expect(request.method == "POST" && request.path == "/api/v1/conversations/join/\(token)")
    }

    @Test func aRemovedMemberIsRefusedWithItsReason() async throws {
        let server = StubServer { _ in
            .json(403, ["error": ["code": "FORBIDDEN", "message": "removed", "detail": ["reason": "REMOVED_FROM_GROUP"]]])
        }
        let invites: any GroupInviteAPIPort = await makeClient(server)
        do {
            _ = try await invites.joinGroup(token: token)
            Issue.record("expected a throw")
        } catch let error as APIError {
            #expect(error.serverError?.status == 403)
            #expect(InviteMessages.message(error) == InviteMessages.removed)
        }
    }

    @Test func aDeadLinkIsOneSentenceWhateverTheStatus() async throws {
        let server = StubServer { _ in .json(404, ["error": ["code": "NOT_FOUND", "message": "invite not found"]]) }
        let invites: any GroupInviteAPIPort = await makeClient(server)
        do {
            _ = try await invites.joinGroup(token: token)
            Issue.record("expected a throw")
        } catch let error as APIError {
            #expect(InviteMessages.message(error) == InviteMessages.linkInvalid)
        }
    }
}

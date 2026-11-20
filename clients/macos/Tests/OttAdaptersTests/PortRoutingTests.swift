import Foundation
import Testing
@testable import OttAdapters
import OttApplication
import OttDomain
import OttKernel

/// The typed ports map to the routes in `services/*/internal/adapters/inbound/http/routes.ts`.
@Suite struct PortRoutingTests {
    private func makeClient(_ server: StubServer) async -> APIClient {
        let auth = SupabaseAuthAdapter(supabaseURL: server.supabaseURL, anonKey: "k", transport: server.transport)
        let client = APIClient(config: server.config, auth: auth, tokenStore: InMemoryTokenStore(), transport: server.transport)
        await client.setTokens(makeTokens())
        return client
    }

    private func lastRequest(_ server: StubServer) throws -> RecordedRequest { try #require(server.requests.last) }

    @Test func chatRoutes() async throws {
        let server = StubServer { _ in .noContent }
        let chat: any ChatAPIPort = await makeClient(server)

        try await chat.markRead(conversationId: "c1", seq: 9)
        var request = try lastRequest(server)
        #expect(request.method == "PUT")
        #expect(request.path == "/api/v1/conversations/c1/read")
        #expect(request.bodyJSON?["seq"] as? Int == 9)

        try await chat.setReaction(conversationId: "c1", messageId: "m1", code: "like")
        request = try lastRequest(server)
        #expect(request.method == "PUT")
        #expect(request.path == "/api/v1/conversations/c1/messages/m1/reactions")
        #expect(request.bodyJSON?["code"] as? String == "like")

        try await chat.removeReaction(conversationId: "c1", messageId: "m1")
        #expect(try lastRequest(server).method == "DELETE")

        try await chat.removeMember(conversationId: "c1", userId: "u2")
        #expect(try lastRequest(server).path == "/api/v1/conversations/c1/members/u2")
    }

    @Test func friendsOnlineIsAGetWithNoUserIdAndDecodesTheIds() async throws {
        let server = StubServer { _ in .json(200, ["online": ["u2", "u3"]]) }
        let chat: any ChatAPIPort = await makeClient(server)

        let result = try await chat.friendsOnline()

        let request = try lastRequest(server)
        #expect(request.method == "GET")
        #expect(request.path == "/api/v1/presence/friends")
        #expect(request.url.query == nil)
        #expect(result.online == ["u2", "u3"])
    }

    @Test func chatReadsWithQueries() async throws {
        let server = StubServer { request in
            switch request.path {
            case "/api/v1/sync": .json(200, ["items": [], "nextSince": 7, "hasMore": false])
            case "/api/v1/conversations": .json(200, [])
            default: .json(200, ["items": [], "nextBeforeSeq": NSNull()])
            }
        }
        let chat: any ChatAPIPort = await makeClient(server)

        let sync = try await chat.sync(since: 5, limit: 100)
        #expect(sync.nextSince == 7)
        #expect(try lastRequest(server).url.query == "since=5&limit=100")

        _ = try await chat.messages(conversationId: "c1", beforeSeq: nil, limit: 50)
        #expect(try lastRequest(server).url.query == "limit=50")

        _ = try await chat.messages(conversationId: "c1", beforeSeq: 40, limit: nil)
        #expect(try lastRequest(server).url.query == "before=40")

        _ = try await chat.searchMessages(conversationId: "c1", query: "trần", beforeSeq: nil, limit: nil)
        #expect(try lastRequest(server).url.query == "q=tr%E1%BA%A7n")

        _ = try await chat.mediaGallery(conversationId: "c1", kind: .image, beforeSeq: nil, limit: nil)
        #expect(try lastRequest(server).url.query == "kind=image")

        #expect(try await chat.conversations().isEmpty)
    }

    @Test func pollAndLinkPreviewRoutes() async throws {
        let server = StubServer { request in
            request.path == "/api/v1/link-preview"
                ? .json(200, ["preview": NSNull()])
                : .json(200, ["multiple": false, "anonymous": false, "voterCount": 0, "options": [Int]()] as [String: Any])
        }
        let client = await makeClient(server)
        let polls: any PollAPIPort = client
        let previews: any LinkPreviewAPIPort = client

        _ = try await polls.votePoll(conversationId: "c1", messageId: "m1", optionIds: ["o1", "o2"])
        var request = try lastRequest(server)
        #expect(request.method == "PUT")
        #expect(request.path == "/api/v1/conversations/c1/messages/m1/poll/votes")
        #expect(request.bodyJSON?["optionIds"] as? [String] == ["o1", "o2"])

        _ = try await polls.votePoll(conversationId: "c1", messageId: "m1", optionIds: [])
        #expect(try lastRequest(server).bodyJSON?["optionIds"] as? [String] == [])

        _ = try await polls.closePoll(conversationId: "c1", messageId: "m1")
        request = try lastRequest(server)
        #expect(request.method == "POST")
        #expect(request.path == "/api/v1/conversations/c1/messages/m1/poll/close")

        let card = try await previews.linkPreview(url: "https://example.com")
        #expect(card == nil)
        request = try lastRequest(server)
        #expect(request.method == "POST")
        #expect(request.bodyJSON?["url"] as? String == "https://example.com")
    }

    @Test func peopleRoutes() async throws {
        let server = StubServer { _ in .noContent }
        let people: any PeopleAPIPort = await makeClient(server)

        try await people.acceptFriendRequest(id: "f1")
        var request = try lastRequest(server)
        #expect(request.method == "POST")
        #expect(request.path == "/api/v1/friend-requests/f1/accept")
        #expect(request.body == nil)

        try await people.block(userId: "u9")
        request = try lastRequest(server)
        #expect(request.method == "PUT")
        #expect(request.path == "/api/v1/blocks/u9")

        try await people.unfriend(userId: "u9")
        #expect(try lastRequest(server).path == "/api/v1/friends/u9")
    }

    @Test func adminRoutes() async throws {
        let server = StubServer { request in
            request.method == "POST" ? .noContent : .json(200, ["items": [], "nextCursor": NSNull(), "points": []])
        }
        let admin: any AdminAPIPort = await makeClient(server)

        try await admin.lockUser(userId: "u1", reason: "spam")
        var request = try lastRequest(server)
        #expect(request.path == "/api/v1/admin/users/u1/lock")
        #expect(request.bodyJSON?["reason"] as? String == "spam")

        try await admin.unlockUser(userId: "u1")
        #expect(try lastRequest(server).path == "/api/v1/admin/users/u1/unlock")

        _ = try await admin.adminUsers(query: "tran", limit: 50, cursor: "abc")
        request = try lastRequest(server)
        #expect(request.path == "/api/v1/admin/users")
        #expect(request.url.query == "q=tran&limit=50&cursor=abc")

        _ = try await admin.messagesPerDay(from: "2026-10-01", to: nil)
        request = try lastRequest(server)
        #expect(request.path == "/api/v1/analytics/messages-per-day")
        #expect(request.url.query == "from=2026-10-01")

        _ = try await admin.activityByUser(from: nil, to: nil, limit: 20, cursor: nil)
        #expect(try lastRequest(server).path == "/api/v1/analytics/admin/by-user")
    }

    @Test func adminGuardSurfacesA403() async throws {
        let server = StubServer { _ in (try! .fixture("error-blocked", status: 403)) }
        let admin: any AdminAPIPort = await makeClient(server)

        do {
            _ = try await admin.adminMe()
            Issue.record("expected a throw")
        } catch let error as APIError {
            #expect(error.serverError?.status == 403)
        }
    }
}

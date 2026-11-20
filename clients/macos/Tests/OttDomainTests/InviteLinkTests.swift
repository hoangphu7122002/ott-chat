import Foundation
import Testing
@testable import OttDomain

/// F1 (FR-1.17, D-175) and F2 (FR-2.12, D-176): the two links, and the DTOs of the QR and the invite link.
/// The same cases as the web's `invite-link.test.ts`, so the two clients agree about what a link is.
@Suite struct InviteLinkTests {
    private let token = "AbCdEfGhIjKlMnOpQrStUvWxYz012345"

    @Test func buildsTheTwoShapes() {
        #expect(InviteLink.friend(token: token).url(origin: "https://chat.phufamily.com") == "https://chat.phufamily.com/add/\(token)")
        #expect(InviteLink.group(token: token).url(origin: "https://chat.phufamily.com") == "https://chat.phufamily.com/join/\(token)")
        #expect(InviteLink.friend(token: token).url(origin: "https://x.test//") == "https://x.test/add/\(token)")
        #expect(InviteLink.friend(token: token).url() == "https://chat.phufamily.com/add/\(token)")
        #expect(InviteLink.group(token: token).path == "/join/\(token)")
    }

    @Test(arguments: [
        ("https://chat.phufamily.com/add/AbCdEfGhIjKlMnOpQrStUvWxYz012345", true),
        ("  https://chat.phufamily.com/add/AbCdEfGhIjKlMnOpQrStUvWxYz012345  ", true),
        ("https://chat.phufamily.com/add/AbCdEfGhIjKlMnOpQrStUvWxYz012345/", true),
        ("https://chat.phufamily.com/add/AbCdEfGhIjKlMnOpQrStUvWxYz012345?utm=qr#top", true),
        ("HTTPS://CHAT.PHUFAMILY.COM/ADD/AbCdEfGhIjKlMnOpQrStUvWxYz012345", true),
        ("http://localhost:5173/add/AbCdEfGhIjKlMnOpQrStUvWxYz012345", true),
        ("ottchat://add/AbCdEfGhIjKlMnOpQrStUvWxYz012345", true),
        ("/add/AbCdEfGhIjKlMnOpQrStUvWxYz012345", true),
    ])
    func acceptsFriendLinks(input: String, accepted: Bool) {
        #expect((InviteLink.parse(input) == .friend(token: token)) == accepted)
    }

    @Test(arguments: [
        "https://d1234.cloudfront.net/join/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
        "ottchat://join/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
        "/join/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
    ])
    func acceptsGroupLinks(input: String) {
        #expect(InviteLink.parse(input) == .group(token: token))
    }

    @Test(arguments: [
        "",
        "   ",
        "AbCdEfGhIjKlMnOpQrStUvWxYz012345",                                   // a bare token: person or group?
        "add/AbCdEfGhIjKlMnOpQrStUvWxYz012345",                                // no scheme, no leading slash
        "https://chat.phufamily.com/c/AbCdEfGhIjKlMnOpQrStUvWxYz012345",       // a conversation link
        "https://chat.phufamily.com/add/AbCdEfGhIjKlMnOpQrStUvWxYz012345/extra",
        "https://chat.phufamily.com/add/",
        "https://chat.phufamily.com/add/short",
        "https://chat.phufamily.com/add/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "https://chat.phufamily.com/add/AbCdEfGhIjKlMnOpQrSt%20vWxYz012345",
        "javascript:alert(1)//add/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
        "file:///add/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
        "ftp://chat.phufamily.com/add/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
        "https://chat.phufamily.com/adds/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
        "https://chat.phufamily.com/x/add/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
        "https://chat.phufamily.com?x=/add/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
        "see https://chat.phufamily.com/add/AbCdEfGhIjKlMnOpQrStUvWxYz012345 please",
        "https:///add/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
    ])
    func refusesAnythingElse(input: String) {
        #expect(InviteLink.parse(input) == nil)
    }

    @Test func tokenShapeMatchesTheServer() {
        #expect(InviteLink.looksLikeToken(token))
        #expect(InviteLink.looksLikeToken(String(repeating: "a", count: 22)))
        #expect(InviteLink.looksLikeToken(String(repeating: "a", count: 64)))
        #expect(!InviteLink.looksLikeToken(String(repeating: "a", count: 21)))
        #expect(!InviteLink.looksLikeToken(String(repeating: "a", count: 65)))
        #expect(!InviteLink.looksLikeToken(String(repeating: "a", count: 21) + "/"))
        #expect(!InviteLink.looksLikeToken(String(repeating: "é", count: 22)))
    }

    @Test func aBuiltLinkParsesBack() {
        for link in [InviteLink.friend(token: token), .group(token: token)] {
            #expect(InviteLink.parse(link.url(origin: "https://chat.example.com")) == link)
        }
    }

    // MARK: DTOs

    @Test func friendQrDecodes() throws {
        let dto = try TestJSON.decoder().decode(FriendQrDto.self, from: Data(#"{"token":"abc"}"#.utf8))
        #expect(dto.token == "abc")
    }

    @Test func inviteStateDecodesWithAndWithoutALink() throws {
        let some = Data(#"{"invite":{"createdAt":"2026-11-20T10:00:00.000Z","expiresAt":null,"maxUses":5,"useCount":2,"usable":true}}"#.utf8)
        let state = try TestJSON.decoder().decode(GroupInviteStateDto.self, from: some)
        #expect(state.invite == GroupInviteDto(createdAt: "2026-11-20T10:00:00.000Z", expiresAt: nil, maxUses: 5, useCount: 2, usable: true))
        let none = try TestJSON.decoder().decode(GroupInviteStateDto.self, from: Data(#"{"invite":null}"#.utf8))
        #expect(none.invite == nil)
    }

    @Test func createdInviteCarriesTheTokenOnlyOnItsViewNot() throws {
        let data = Data(#"{"token":"tok","createdAt":"c","expiresAt":"e","maxUses":null,"useCount":0,"usable":true}"#.utf8)
        let created = try TestJSON.decoder().decode(CreatedGroupInviteDto.self, from: data)
        #expect(created.token == "tok")
        #expect(created.view == GroupInviteDto(createdAt: "c", expiresAt: "e", maxUses: nil, useCount: 0, usable: true))
        let viewJSON = String(decoding: try TestJSON.encoder().encode(created.view), as: UTF8.self)
        #expect(!viewJSON.contains("tok"))
    }

    @Test func joinResponseDecodes() throws {
        let joined = try TestJSON.decoder().decode(JoinGroupResponse.self, from: Data(#"{"conversationId":"c1","joined":false}"#.utf8))
        #expect(joined == JoinGroupResponse(conversationId: "c1", joined: false))
    }

    /// Absent days is the default (7), `null` is "never", a number is that many: three different wires.
    @Test func createRequestKeepsAbsentNullAndNumberApart() throws {
        func wire(_ request: CreateGroupInviteRequest) throws -> [String: Any] {
            let data = try TestJSON.encoder().encode(request)
            return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        }
        let standard = try wire(CreateGroupInviteRequest())
        #expect(standard["expiresInDays"] == nil && standard["maxUses"] == nil)

        let never = try wire(CreateGroupInviteRequest(expiry: .never, maxUses: 10))
        #expect(never["expiresInDays"] is NSNull)
        #expect(never["maxUses"] as? Int == 10)

        let days = try wire(CreateGroupInviteRequest(expiry: .days(30)))
        #expect(days["expiresInDays"] as? Int == 30)

        for request in [CreateGroupInviteRequest(), .init(expiry: .never), .init(expiry: .days(1), maxUses: 3)] {
            let data = try TestJSON.encoder().encode(request)
            #expect(try TestJSON.decoder().decode(CreateGroupInviteRequest.self, from: data) == request)
        }
    }

    // MARK: The system line

    @Test func memberJoinedIsAKnownSystemEventWithASentence() throws {
        let event = try TestJSON.decoder().decode(SystemEventDto.self, from: Data(#"{"type":"member_joined","actorId":"b"}"#.utf8))
        #expect(event == .memberJoined(actorId: "b"))
        let names = SystemLine.Names(me: "me", names: ["b": "Bo"])
        #expect(SystemLine.text(event, names) == "Bo joined the group with the invite link")
        #expect(SystemLine.text(.memberJoined(actorId: "me"), names) == "You joined the group with the invite link")
        #expect(SystemLine.people(of: event) == ["b"])
        let data = try TestJSON.encoder().encode(event)
        #expect(try TestJSON.decoder().decode(SystemEventDto.self, from: data) == event)
    }
}

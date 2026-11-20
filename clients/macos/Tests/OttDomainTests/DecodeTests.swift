import Foundation
import Testing
import OttDomain
import OttKernel

/// Contract parity: every DTO decodes the JSON the services emit. Fixtures follow
/// `services/*/contract/api/*.ts` (the local stack was down when M1 was written).
@Suite struct DecodeTests {
    // MARK: Parity helper

    /// Decodes a fixture, encodes it again and compares with the original JSON (nulls ignored,
    /// because Swift omits nil). A DTO that silently drops or renames a field fails here, which a
    /// plain decode cannot catch: JSONDecoder ignores keys it does not know.
    private func assertParity<T: Codable>(_ type: T.Type, _ name: String, sourceLocation: SourceLocation = #_sourceLocation) throws -> T {
        let original = try Fixture.data(name)
        let value = try TestJSON.decoder().decode(T.self, from: original)
        let reencoded = try TestJSON.encoder().encode(value)
        let lhs = Self.stripNulls(try JSONSerialization.jsonObject(with: original))
        let rhs = try JSONSerialization.jsonObject(with: reencoded)
        #expect((lhs as? NSObject) == (rhs as? NSObject), "\(name).json lost or renamed a field", sourceLocation: sourceLocation)
        return value
    }

    private static func stripNulls(_ value: Any) -> Any {
        if let dict = value as? [String: Any] {
            return dict.compactMapValues { $0 is NSNull ? nil : stripNulls($0) }
        }
        if let array = value as? [Any] { return array.map(stripNulls) }
        return value
    }

    // MARK: Chat

    @Test func conversationList() throws {
        let list = try assertParity([ConversationDto].self, "conversations")
        #expect(list.count == 2)
        let direct = list[0]
        #expect(direct.kind == .direct)
        #expect(direct.name == nil)
        #expect(direct.peerDisplayName == "Bình")
        #expect(direct.unreadCount == 2)
        #expect(direct.lastMessagePreview == "Chào bạn")
        #expect(OttDates.parse(direct.lastMessageAt!) != nil)
        let group = list[1]
        #expect(group.kind == .group)
        #expect(group.ownerId != nil)
        #expect(group.lastMessageSystem == .membersAdded(actorId: "11111111-1111-4111-8111-111111111111", userIds: ["33333333-3333-4333-8333-333333333333"]))
        #expect(group.lastMessageSystemPeople?.count == 2)
        #expect(group.peerAvatarUrl == nil)
    }

    @Test func messagePage() throws {
        let page = try assertParity(MessagePageDto.self, "messages")
        #expect(page.nextBeforeSeq == 9)
        let kinds = page.items.map(\.kind)
        #expect(kinds == [.text, .image, .video, .document, .system, .text])
        #expect(page.items[0].reactions == [ReactionSummaryDto(code: "like", count: 2, mine: true), ReactionSummaryDto(code: "haha", count: 1, mine: false)])
        #expect(page.items[1].senderDisplayName == nil)
        #expect(page.items[1].media?.sizeBytes == 123456)
        #expect(page.items[2].media?.durationMs == 15000)
        #expect(page.items[2].media?.posterKey != nil)
        #expect(page.items[3].media?.filename == "báo cáo.pdf")
        #expect(page.items[4].system == .renamed(actorId: "11111111-1111-4111-8111-111111111111", name: "Team A"))
        #expect(page.items[4].systemPeople?.first?.displayName == "An")
        #expect(page.items[5].isRetracted)
        #expect(page.items[5].retractedReason == "spam")
        #expect(page.items[5].body.isEmpty)
        #expect(page.items.map(\.seq) == [10, 11, 12, 13, 14, 15])
    }

    @Test func syncPage() throws {
        let page = try assertParity(SyncPageDto.self, "sync")
        #expect(page.nextSince == 42)
        #expect(page.hasMore)
        #expect(page.items.first?.isRetracted == true)
    }

    @Test func memberPage() throws {
        let page = try assertParity(MemberPageDto.self, "members")
        #expect(page.items.map(\.role) == [.owner, .member])
        #expect(page.items[0].id == page.items[0].userId)
        #expect(page.items[1].avatarUrl != nil)
        #expect(page.formerMembers.first?.displayName == "Dũng")
    }

    @Test func presenceAndUrls() throws {
        #expect(try assertParity(PresenceDto.self, "presence").online)
        // FR-3.10, D-181: `GET /presence/friends`
        #expect(try assertParity(FriendsOnlineDto.self, "friends-online").online.count == 2)
        let upload = try assertParity(UploadUrlResponse.self, "upload-url")
        #expect(upload.fields["Content-Type"] == "image/png")
        #expect(upload.key.hasPrefix("uploads/"))
        let view = try assertParity(MediaViewUrlResponse.self, "view-url")
        #expect(OttDates.parse(view.expiresAt) != nil)
    }

    // MARK: Identity

    @Test func profilePrivacyFlagsDefaultToTrueWhenAbsent() throws {
        let json = #"{"id":"u","email":"a@b.c","displayName":"A"}"#
        let profile = try TestJSON.decoder().decode(ProfileDto.self, from: Data(json.utf8))
        #expect(profile.showReadReceipts && profile.showLastSeen)
    }

    @Test func memberReadHiddenAbsentIsFalseAndTrueDecodes() throws {
        let base = #"{"userId":"u","role":"member","joinedAtSeq":1,"lastReadSeq":0"#
        let absent = try TestJSON.decoder().decode(MemberDto.self, from: Data((base + "}").utf8))
        #expect(!absent.readHidden)
        let hidden = try TestJSON.decoder().decode(MemberDto.self, from: Data((base + #","readHidden":true}"#).utf8))
        #expect(hidden.readHidden)
    }

    @Test func updatePrivacyRequestEncodesOnlyTheChangedField() throws {
        let data = try TestJSON.encoder().encode(UpdatePrivacyRequest(showLastSeen: false))
        let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(object.count == 1 && object["showLastSeen"] as? Bool == false)
    }

    @Test func profile() throws {
        let profile = try assertParity(ProfileDto.self, "profile")
        #expect(profile.email == "an@example.com")
        #expect(profile.avatarUrl == nil)
        #expect(profile.showReadReceipts)
        #expect(!profile.showLastSeen)
    }

    @Test func userSearchHidesEmailsOfOthers() throws {
        let results = try assertParity([UserSearchResultDto].self, "user-search")
        #expect(results[0].email == "an@example.com")
        #expect(results[1].email == nil)
    }

    @Test func contactsAllowNamelessPeople() throws {
        let contacts = try assertParity([ContactDto].self, "contacts")
        #expect(contacts[0].id == contacts[0].contactId)
        #expect(contacts[1].displayName == nil)
    }

    @Test func userProfileAndFriendship() throws {
        let profile = try assertParity(UserProfileDto.self, "user-profile")
        #expect(profile.friendship == .blockedByMe)
    }

    @Test func friendRequests() throws {
        let requests = try assertParity([FriendRequestDto].self, "friend-requests")
        #expect(requests.count == 1)
        #expect(requests[0].status == .pending)
        #expect(requests[0].other.displayName == "Bình")
    }

    @Test func blocks() throws {
        let blocks = try assertParity([BlockedUserDto].self, "blocks")
        #expect(blocks[0].displayName == "Cúc")
    }

    // MARK: Admin and analytics

    @Test func adminMeAndUsers() throws {
        #expect(try assertParity(AdminMeDto.self, "admin-me").displayName == "Phu")
        let page = try assertParity(AdminUserPageDto.self, "admin-users")
        #expect(page.nextCursor == "abc123")
        #expect(page.items[0].isAdmin)
        #expect(page.items[0].lockedUntil == nil)
        #expect(page.items[1].lockedUntil != nil)
    }

    @Test func moderationPage() throws {
        let page = try assertParity(ModerationPageDto.self, "admin-moderation")
        #expect(page.nextCursor == nil)
        #expect(page.items[0].conversationName == "Team")
        #expect(page.items[1].conversationName == nil)
        #expect(page.items[1].body == nil)
    }

    @Test func statistics() throws {
        let series = try assertParity(DailySeriesDto.self, "analytics-series")
        #expect(series.points.map(\.count) == [120, 0, 87])
        let kinds = try assertParity(ByKindDto.self, "analytics-by-kind")
        #expect(kinds.kinds.map(\.kind) == [.text, .image, .video, .document, .reaction])
        #expect(try assertParity(ReactionsDto.self, "analytics-reactions").reactions.count == 2)
        #expect(try assertParity(TopGroupsDto.self, "analytics-top-groups").groups[0].messageCount == 321)
        let mine = try assertParity(MyActivityDto.self, "analytics-me")
        #expect(mine.totals.activeDays == 1)
        let byUser = try assertParity(AdminUserActivityPageDto.self, "analytics-admin-by-user")
        #expect(byUser.items[0].messagesSent == 99)
        #expect(byUser.nextCursor == "next-1")
    }

    // MARK: Errors

    @Test func serverErrorBodies() throws {
        let conflict = try assertParity(ServerErrorBody.self, "error-conflict")
        #expect(conflict.error.code == .conflict)
        let blocked = try assertParity(ServerErrorBody.self, "error-blocked")
        #expect(blocked.error.code == .forbidden)
        #expect(blocked.error.detail?["reason"] == .string("BLOCKED"))
        #expect(blocked.error.detail?["attempts"] == .number(2))
        #expect(blocked.error.detail?["flag"] == .bool(true))
    }

    // MARK: Values the server may add later

    private struct Future: Decodable {
        let conversation: ConversationDto
        let message: MessageDto
        let member: MemberDto
        let friendRequest: FriendRequestDto
        let friendship: FriendshipState
        let contentKind: ContentKindCountDto
        let errorCode: ServerErrorBody
    }

    @Test func unknownServerValuesDoNotCrashDecoding() throws {
        let future = try Fixture.decode(Future.self, "future")
        #expect(future.conversation.kind == .unknown("channel"))
        #expect(future.message.kind == .unknown("voice"))
        #expect(future.message.system == .unknown(type: "pinned"))
        #expect(future.member.role == .unknown("guest"))
        #expect(future.friendRequest.status == .unknown("expired"))
        #expect(future.friendship == .unknown("blocked_by_them"))
        #expect(future.contentKind.kind == .unknown("sticker"))
        #expect(future.errorCode.error.code == .unknown("TEAPOT"))
    }

    @Test func unknownValuesSurviveReEncoding() throws {
        let kind = try TestJSON.decoder().decode(MessageKind.self, from: Data("\"voice\"".utf8))
        let data = try TestJSON.encoder().encode(kind)
        #expect(String(decoding: data, as: UTF8.self) == "\"voice\"")
    }

    @Test func knownSystemEventWithBrokenPayloadDegrades() throws {
        let json = Data(#"{"type":"renamed","actorId":"a"}"#.utf8)
        #expect(try TestJSON.decoder().decode(SystemEventDto.self, from: json) == .unknown(type: "renamed"))
    }

    @Test func everySystemEventRoundTrips() throws {
        let events: [SystemEventDto] = [
            .groupCreated(actorId: "a", name: "G"), .membersAdded(actorId: "a", userIds: ["b", "c"]),
            .memberRemoved(actorId: "a", userId: "b"), .memberLeft(actorId: "a"), .memberJoined(actorId: "a"), .renamed(actorId: "a", name: "H"),
            .avatarChanged(actorId: "a"), .ownerTransferred(actorId: "a", userId: "b"),
        ]
        for event in events {
            let data = try TestJSON.encoder().encode(event)
            #expect(try TestJSON.decoder().decode(SystemEventDto.self, from: data) == event)
        }
    }

    // MARK: Requests

    private func json(_ value: some Encodable) throws -> String {
        String(decoding: try TestJSON.encoder().encode(value), as: UTF8.self)
    }

    @Test func requestsEncodeTheWireShape() throws {
        #expect(try json(SendMessageRequest(kind: .text, body: "hi", clientMsgId: "c1")) == #"{"body":"hi","clientMsgId":"c1","kind":"text"}"#)
        let media = MediaDto(key: "uploads/u/a.png", contentType: "image/png", sizeBytes: 10)
        let withMedia = try json(SendMessageRequest(kind: .image, body: "", clientMsgId: "c2", media: media))
        #expect(withMedia.contains(#""media":{"contentType":"image/png","key":"uploads/u/a.png","sizeBytes":10}"#))
        #expect(try json(SetReactionRequest(code: "like")) == #"{"code":"like"}"#)
        #expect(try json(ReadPositionRequest(seq: 5)) == #"{"seq":5}"#)
        #expect(try json(CreateConversationRequest.direct(userId: "u")) == #"{"kind":"direct","userId":"u"}"#)
        #expect(try json(CreateConversationRequest.group(name: "G", memberIds: ["a"])) == #"{"kind":"group","memberIds":["a"],"name":"G"}"#)
        #expect(try json(UpdateGroupRequest(name: "N")) == #"{"name":"N"}"#)
        #expect(try json(UpdateGroupRequest(clearAvatar: true)) == #"{"avatarUrl":null}"#)
        #expect(try json(UpdateProfileRequest(avatarKey: "k")) == #"{"avatarKey":"k"}"#)
        #expect(try json(UpdateProfileRequest(displayName: "D", clearAvatar: true)) == #"{"avatarUrl":null,"displayName":"D"}"#)
        #expect(try json(AdminLockRequest(reason: "spam")) == #"{"reason":"spam"}"#)
        #expect(try json(AdminLockRequest()) == "{}")
        #expect(try json(SendFriendRequest(userId: "u")) == #"{"userId":"u"}"#)
    }

    @Test func createConversationRoundTrips() throws {
        let requests: [CreateConversationRequest] = [.direct(userId: "u"), .group(name: "G", memberIds: ["a", "b"])]
        for request in requests {
            let data = try TestJSON.encoder().encode(request)
            #expect(try TestJSON.decoder().decode(CreateConversationRequest.self, from: data) == request)
        }
    }

    @Test func datesParseWithAndWithoutFraction() {
        #expect(OttDates.parse("2026-10-19T08:30:00.123Z") != nil)
        #expect(OttDates.parse("2026-10-19T08:30:00Z") != nil)
        #expect(OttDates.parse("not a date") == nil)
    }
}

import Foundation
@testable import OttApplication
import OttDomain
import OttKernel
import Testing

// F1 (FR-1.17, D-175) and F2 (FR-2.12, D-176): the stores behind the QR sheet and the group invite sheet.

private func server(_ status: Int, code: ErrorCode = .notFound, message: String = "x", reason: String? = nil) -> APIError {
    .server(ServerError(status: status, code: code, message: message, detail: reason.map { ["reason": .string($0)] }))
}

private struct Unused: Error {}

private let token = "AbCdEfGhIjKlMnOpQrStUvWxYz012345"
private let otherToken = "ZyXwVuTsRqPoNmLkJiHgFeDcBa987654"

final class FakeFriendQr: FriendQrAPIPort, @unchecked Sendable {
    private let lock = NSLock()
    var mine = FriendQrDto(token: token)
    var rotated = FriendQrDto(token: otherToken)
    var rotateError: APIError?
    var loadError: APIError?
    var profile: Result<UserProfileDto, APIError> = .failure(server(404))
    private var _resolved: [String] = []
    private var _rotations = 0
    var resolved: [String] { lock.withLock { _resolved } }
    var rotations: Int { lock.withLock { _rotations } }

    func myQr() async throws -> FriendQrDto {
        if let loadError { throw loadError }
        return mine
    }
    func rotateMyQr() async throws -> FriendQrDto {
        lock.withLock { _rotations += 1 }
        if let rotateError { throw rotateError }
        return rotated
    }
    func userByQr(token: String) async throws -> UserProfileDto {
        lock.withLock { _resolved.append(token) }
        return try profile.get()
    }
}

final class FakeInvites: GroupInviteAPIPort, @unchecked Sendable {
    private let lock = NSLock()
    var state = GroupInviteStateDto(invite: nil)
    var created = CreatedGroupInviteDto(token: token, createdAt: "c", expiresAt: "2026-11-27T10:00:00.000Z", maxUses: nil, useCount: 0, usable: true)
    var joinResult: Result<JoinGroupResponse, APIError> = .success(JoinGroupResponse(conversationId: "g1", joined: true))
    var createError: APIError?
    private var _requests: [CreateGroupInviteRequest] = []
    private var _revoked = 0
    private var _joined: [String] = []
    var requests: [CreateGroupInviteRequest] { lock.withLock { _requests } }
    var revoked: Int { lock.withLock { _revoked } }
    var joinedTokens: [String] { lock.withLock { _joined } }

    func groupInvite(conversationId: String) async throws -> GroupInviteStateDto { state }
    func createGroupInvite(conversationId: String, _ request: CreateGroupInviteRequest) async throws -> CreatedGroupInviteDto {
        lock.withLock { _requests.append(request) }
        if let createError { throw createError }
        return created
    }
    func revokeGroupInvite(conversationId: String) async throws { lock.withLock { _revoked += 1 } }
    func joinGroup(token: String) async throws -> JoinGroupResponse {
        lock.withLock { _joined.append(token) }
        return try joinResult.get()
    }
}

/// Counts friend requests and answers like the server: idempotent, and one the person sent first is accepted.
final class FakeRequestingPeople: PeopleAPIPort, @unchecked Sendable {
    private let lock = NSLock()
    var sendError: APIError?
    var status: FriendRequestStatus = .pending
    private var _sent: [String] = []
    var sent: [String] { lock.withLock { _sent } }

    func sendFriendRequest(userId: String) async throws -> FriendRequestDto {
        lock.withLock { _sent.append(userId) }
        if let sendError { throw sendError }
        return FriendRequestDto(
            id: "r1", fromUserId: "me", toUserId: userId, status: status, createdAt: "t",
            other: FriendRequestPersonDto(id: userId, displayName: "Bo", avatarUrl: nil)
        )
    }
    func me() async throws -> ProfileDto { throw Unused() }
    func updateMe(_ request: UpdateProfileRequest) async throws -> ProfileDto { throw Unused() }
    func profileAvatarUploadUrl(_ request: AvatarUploadUrlRequest) async throws -> UploadUrlResponse { throw Unused() }
    func searchUsers(query: String) async throws -> [UserSearchResultDto] { throw Unused() }
    func userProfile(id: String) async throws -> UserProfileDto { throw Unused() }
    func contacts() async throws -> [ContactDto] { throw Unused() }
    func unfriend(userId: String) async throws { throw Unused() }
    func friendRequests(direction: FriendRequestDirection) async throws -> [FriendRequestDto] { throw Unused() }
    func acceptFriendRequest(id: String) async throws { throw Unused() }
    func declineFriendRequest(id: String) async throws { throw Unused() }
    func cancelFriendRequest(id: String) async throws { throw Unused() }
    func blocks() async throws -> [BlockedUserDto] { throw Unused() }
    func block(userId: String) async throws { throw Unused() }
    func unblock(userId: String) async throws { throw Unused() }
    func updatePrivacy(_ request: UpdatePrivacyRequest) async throws { throw Unused() }
}

private func bo(_ friendship: FriendshipState = .none, id: String = "u2") -> UserProfileDto {
    UserProfileDto(id: id, displayName: "Bo", avatarUrl: nil, friendship: friendship)
}

@MainActor
@Suite struct MyQrStoreTests {
    @Test func loadsTheTokenAndNamesTheLink() async {
        let store = MyQrStore(qr: FakeFriendQr(), origin: "https://chat.example.com")
        #expect(store.link == nil)
        await store.load()
        #expect(store.state == .loaded)
        #expect(store.link == "https://chat.example.com/add/\(token)")
    }

    @Test func aFailedLoadSaysSo() async {
        let qr = FakeFriendQr()
        qr.loadError = .transport("offline")
        let store = MyQrStore(qr: qr)
        await store.load()
        #expect(store.state == .failed("offline"))
        #expect(store.link == nil)
    }

    @Test func regeneratingReplacesTheTokenAndTheOldLinkIsGone() async {
        let qr = FakeFriendQr()
        let store = MyQrStore(qr: qr)
        await store.load()
        let before = store.link
        await store.regenerate()
        #expect(qr.rotations == 1)
        #expect(store.token == otherToken)
        #expect(store.link != before)
        #expect(store.link?.contains(token) == false)
    }

    @Test func aFailedRegenerateKeepsTheOldQrAndSaysWhy() async {
        let qr = FakeFriendQr()
        qr.rotateError = server(429, code: .unknown("RATE_LIMITED"), message: "too many requests; try again in 5s")
        let store = MyQrStore(qr: qr)
        await store.load()
        await store.regenerate()
        #expect(store.token == token)
        #expect(store.regenerateError == "too many requests; try again in 5s")
        qr.rotateError = nil
        await store.regenerate()
        #expect(store.regenerateError == nil)
        #expect(store.token == otherToken)
    }

    @Test func resetForgetsTheTokenForTheNextAccount() async {
        let store = MyQrStore(qr: FakeFriendQr())
        await store.load()
        store.reset()
        #expect(store.token == nil && store.link == nil && store.state == .idle)
    }
}

@MainActor
@Suite struct OpenLinkStoreTests {
    private func make(
        qr: FakeFriendQr = FakeFriendQr(), people: FakeRequestingPeople = FakeRequestingPeople(), invites: FakeInvites = FakeInvites()
    ) -> (OpenLinkStore, FakeFriendQr, FakeRequestingPeople, FakeInvites) {
        (OpenLinkStore(qr: qr, people: people, invites: invites, myUserId: "me"), qr, people, invites)
    }

    @Test func aFriendLinkResolvesToTheProfileWithoutSendingAnything() async {
        let (store, qr, people, _) = make()
        qr.profile = .success(bo())
        await store.open("https://chat.phufamily.com/add/\(token)")
        #expect(store.state == .person(bo(), .none))
        #expect(qr.resolved == [token])
        #expect(people.sent.isEmpty)
    }

    @Test func addFriendIsTheOrdinaryRequest() async {
        let (store, qr, people, _) = make()
        qr.profile = .success(bo())
        await store.open("/add/\(token)")
        await store.addFriend()
        #expect(people.sent == ["u2"])
        #expect(store.state == .person(bo(), .sent(.pending)))
        // a second tap on a finished request sends nothing new
        await store.addFriend()
        #expect(people.sent == ["u2"])
    }

    @Test func aRequestTheyAlreadySentComesBackAccepted() async {
        let (store, qr, people, _) = make()
        people.status = .accepted
        qr.profile = .success(bo(.incoming))
        await store.open("/add/\(token)")
        await store.addFriend()
        #expect(store.state == .person(bo(.incoming), .sent(.accepted)))
    }

    @Test func aBlockIsTheRequestsRefusalAndIsKeptOnTheCard() async {
        let (store, qr, people, _) = make()
        people.sendError = server(403, code: .forbidden, message: "not available between these users", reason: "BLOCKED")
        qr.profile = .success(bo())
        await store.open("/add/\(token)")
        await store.addFriend()
        #expect(store.state == .person(bo(), .failed("You cannot add this person.")))
    }

    @Test func alreadyFriendsOrAskedStartsInThatState() async {
        let (store, qr, _, _) = make()
        qr.profile = .success(bo(.friends))
        await store.open("/add/\(token)")
        #expect(store.state == .person(bo(.friends), .sent(.accepted)))
        qr.profile = .success(bo(.outgoing))
        await store.open("/add/\(token)")
        #expect(store.state == .person(bo(.outgoing), .sent(.pending)))
    }

    @Test func myOwnQrIsMineAndSendsNothing() async {
        let (store, qr, people, _) = make()
        qr.profile = .success(bo(id: "me"))
        await store.open("/add/\(token)")
        #expect(store.isOwnProfile)
        await store.addFriend()
        #expect(people.sent.isEmpty)
    }

    @Test func everyDeadLinkReadsTheSame() async {
        let (store, qr, _, _) = make()
        var messages: [String] = []
        for status in [404, 400] {
            qr.profile = .failure(server(status))
            await store.open("/add/\(token)")
            if case let .failed(message) = store.state { messages.append(message) }
        }
        #expect(messages == [InviteMessages.linkInvalid, InviteMessages.linkInvalid])
    }

    @Test func somethingThatIsNotOurLinkNeverReachesTheNetwork() async {
        let (store, qr, _, invites) = make()
        for text in ["", "hello", token, "https://evil.example/x", "javascript:alert(1)"] {
            await store.open(text)
            #expect(store.state == .failed(InviteMessages.notALink))
        }
        #expect(qr.resolved.isEmpty && invites.joinedTokens.isEmpty)
    }

    @Test func aGroupLinkAsksBeforeJoining() async {
        let (store, _, _, invites) = make()
        await store.open("https://chat.phufamily.com/join/\(token)")
        #expect(store.state == .groupConfirm)
        #expect(invites.joinedTokens.isEmpty) // opening a link never joins
        await store.joinGroup()
        #expect(invites.joinedTokens == [token])
        #expect(store.state == .joined(conversationId: "g1"))
    }

    @Test func joinGroupDoesNothingWithoutAGroupLinkWaiting() async {
        let (store, _, _, invites) = make()
        await store.joinGroup()
        #expect(invites.joinedTokens.isEmpty && store.state == .idle)
    }

    @Test func joiningFailuresAreOneSentenceEach() async {
        let (store, _, _, invites) = make()
        invites.joinResult = .failure(server(404))
        await store.open("/join/\(token)")
        await store.joinGroup()
        #expect(store.state == .failed(InviteMessages.linkInvalid))

        invites.joinResult = .failure(server(403, code: .forbidden, reason: removedFromGroupReason))
        await store.open("/join/\(token)")
        await store.joinGroup()
        #expect(store.state == .failed(InviteMessages.removed))
    }

    @Test func resetForgetsTheWaitingToken() async {
        let (store, _, _, invites) = make()
        await store.open("/join/\(token)")
        store.reset()
        await store.joinGroup()
        #expect(invites.joinedTokens.isEmpty)
    }
}

@MainActor
@Suite struct GroupInviteStoreTests {
    @Test func loadShowsTermsAndNeverAToken() async {
        let invites = FakeInvites()
        invites.state = GroupInviteStateDto(invite: GroupInviteDto(createdAt: "c", expiresAt: nil, maxUses: 5, useCount: 2, usable: true))
        let store = GroupInviteStore(conversationId: "g1", invites: invites)
        await store.load()
        #expect(store.invite?.useCount == 2 && store.invite?.maxUses == 5)
        #expect(store.revealedToken == nil && store.link == nil)
    }

    @Test func creatingShowsTheLinkOnceAndKeepsOnlyTheTermsAfterForgetting() async {
        let invites = FakeInvites()
        let store = GroupInviteStore(conversationId: "g1", invites: invites, origin: "https://chat.example.com")
        await store.load()
        #expect(store.invite == nil)

        await store.create(CreateGroupInviteRequest(expiry: .days(1), maxUses: 10))
        #expect(invites.requests == [CreateGroupInviteRequest(expiry: .days(1), maxUses: 10)])
        #expect(store.link == "https://chat.example.com/join/\(token)")
        #expect(store.invite?.usable == true)

        store.forgetToken()
        #expect(store.link == nil && store.revealedToken == nil)
        #expect(store.invite != nil) // the link still exists; it is just not shown again
    }

    @Test func regeneratingReplacesTheShownToken() async {
        let invites = FakeInvites()
        let store = GroupInviteStore(conversationId: "g1", invites: invites)
        await store.create()
        invites.created = CreatedGroupInviteDto(token: otherToken, createdAt: "c2", expiresAt: nil, maxUses: nil, useCount: 0, usable: true)
        await store.create()
        #expect(store.revealedToken == otherToken)
        #expect(invites.requests.count == 2)
    }

    @Test func revokingClearsTheLinkAndTheShownToken() async {
        let invites = FakeInvites()
        let store = GroupInviteStore(conversationId: "g1", invites: invites)
        await store.create()
        await store.revoke()
        #expect(invites.revoked == 1)
        #expect(store.invite == nil && store.revealedToken == nil)
    }

    @Test func aRefusedCreateKeepsWhatWasThereAndSaysWhy() async {
        let invites = FakeInvites()
        invites.createError = server(403, code: .forbidden, message: "only the owner may manage the invite link")
        let store = GroupInviteStore(conversationId: "g1", invites: invites)
        await store.create()
        #expect(store.actionError == "only the owner may manage the invite link")
        #expect(store.revealedToken == nil)
        invites.createError = nil
        await store.create()
        #expect(store.actionError == nil && store.revealedToken == token)
    }
}

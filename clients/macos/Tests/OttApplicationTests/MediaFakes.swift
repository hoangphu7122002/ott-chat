import Foundation
@testable import OttApplication
import OttDomain

private struct Unexpected: Error {}

/// A chat port that records what media tests care about and refuses the rest.
final class FakeChat: ChatAPIPort, @unchecked Sendable {
    private let lock = NSLock()
    private var _uploadRequests: [MediaUploadUrlRequest] = []
    private var _avatarRequests: [AvatarUploadUrlRequest] = []
    private var _sent: [SendMessageRequest] = []
    private var _updates: [UpdateGroupRequest] = []
    private var _viewRequests: [String] = []
    private var counter = 0

    var sendError: (any Error)?
    var viewExpiresAt = "2099-01-01T00:00:00Z"

    var uploadRequests: [MediaUploadUrlRequest] { lock.withLock { _uploadRequests } }
    var avatarRequests: [AvatarUploadUrlRequest] { lock.withLock { _avatarRequests } }
    var sent: [SendMessageRequest] { lock.withLock { _sent } }
    var updates: [UpdateGroupRequest] { lock.withLock { _updates } }
    var viewRequests: [String] { lock.withLock { _viewRequests } }

    private func nextKey(_ prefix: String) -> String {
        lock.withLock { counter += 1; return "\(prefix)/\(counter)" }
    }

    func mediaUploadUrl(conversationId: String, _ request: MediaUploadUrlRequest) async throws -> UploadUrlResponse {
        lock.withLock { _uploadRequests.append(request) }
        let key = nextKey("uploads/u")
        return UploadUrlResponse(url: "https://s3.example/upload", fields: ["key": key, "policy": "p"], key: key)
    }

    func conversationAvatarUploadUrl(conversationId: String, _ request: AvatarUploadUrlRequest) async throws -> UploadUrlResponse {
        lock.withLock { _avatarRequests.append(request) }
        return UploadUrlResponse(url: "https://s3.example/avatar", fields: ["policy": "p"], key: nextKey("avatars/conversations/c"))
    }

    func sendMessage(conversationId: String, _ request: SendMessageRequest) async throws -> MessageDto {
        if let sendError { throw sendError }
        lock.withLock { _sent.append(request) }
        return MessageDto(
            id: "m-\(request.clientMsgId)", conversationId: conversationId, senderId: "me", kind: .image, body: request.body,
            clientMsgId: request.clientMsgId, seq: 1, createdAt: "2026-10-19T00:00:00Z", media: request.media
        )
    }

    func updateConversation(id: String, _ request: UpdateGroupRequest) async throws {
        lock.withLock { _updates.append(request) }
    }

    func mediaViewUrl(conversationId: String, key: String) async throws -> MediaViewUrlResponse {
        lock.withLock { _viewRequests.append(key) }
        return MediaViewUrlResponse(url: "https://cdn.example/\(key)?sig=1", expiresAt: viewExpiresAt)
    }

    func conversations() async throws -> [ConversationDto] { throw Unexpected() }
    func createConversation(_ request: CreateConversationRequest) async throws -> ConversationDto { throw Unexpected() }
    func messages(conversationId: String, beforeSeq: Int?, limit: Int?) async throws -> MessagePageDto { throw Unexpected() }
    func retractMessage(conversationId: String, messageId: String) async throws -> MessageDto { throw Unexpected() }
    func setReaction(conversationId: String, messageId: String, code: String) async throws { throw Unexpected() }
    func removeReaction(conversationId: String, messageId: String) async throws { throw Unexpected() }
    func markRead(conversationId: String, seq: Int) async throws { throw Unexpected() }
    func searchMessages(conversationId: String, query: String, beforeSeq: Int?, limit: Int?) async throws -> MessageSearchPageDto { throw Unexpected() }
    func updateConversationPreferences(conversationId: String, _ request: UpdateConversationPreferencesRequest) async throws { throw Unexpected() }
    func mediaGallery(conversationId: String, kind: MediaGalleryKind, beforeSeq: Int?, limit: Int?) async throws -> MediaGalleryPageDto { throw Unexpected() }
    func members(conversationId: String) async throws -> MemberPageDto { throw Unexpected() }
    func addMember(conversationId: String, userId: String) async throws { throw Unexpected() }
    func removeMember(conversationId: String, userId: String) async throws { throw Unexpected() }
    func transferOwnership(conversationId: String, to userId: String) async throws { throw Unexpected() }
    func sync(since: Int, limit: Int?) async throws -> SyncPageDto { throw Unexpected() }
    func presence(userId: String) async throws -> PresenceDto { throw Unexpected() }
    func friendsOnline() async throws -> FriendsOnlineDto { throw Unexpected() }
}

final class FakePeople: PeopleAPIPort, @unchecked Sendable {
    private let lock = NSLock()
    private var _updates: [UpdateProfileRequest] = []
    private var _avatarRequests: [AvatarUploadUrlRequest] = []
    var updates: [UpdateProfileRequest] { lock.withLock { _updates } }
    var avatarRequests: [AvatarUploadUrlRequest] { lock.withLock { _avatarRequests } }

    func updateMe(_ request: UpdateProfileRequest) async throws -> ProfileDto {
        lock.withLock { _updates.append(request) }
        return ProfileDto(id: "me", email: "me@example.com", displayName: request.displayName ?? "Me", avatarUrl: request.avatarKey.map { "https://cdn/\($0)" })
    }

    private var _privacy: [UpdatePrivacyRequest] = []
    var privacyUpdates: [UpdatePrivacyRequest] { lock.withLock { _privacy } }
    var privacyError: (any Error)?
    func updatePrivacy(_ request: UpdatePrivacyRequest) async throws {
        if let privacyError { throw privacyError }
        lock.withLock { _privacy.append(request) }
    }

    func profileAvatarUploadUrl(_ request: AvatarUploadUrlRequest) async throws -> UploadUrlResponse {
        lock.withLock { _avatarRequests.append(request) }
        return UploadUrlResponse(url: "https://s3.example/me-avatar", fields: ["policy": "p"], key: "avatars/users/me/\(_avatarRequests.count).jpg")
    }

    var meProfile: ProfileDto?
    func me() async throws -> ProfileDto { if let meProfile { return meProfile }; throw Unexpected() }
    func searchUsers(query: String) async throws -> [UserSearchResultDto] { throw Unexpected() }
    func userProfile(id: String) async throws -> UserProfileDto { throw Unexpected() }
    /// FR-3.10: the friends list; unset means a test that does not read it.
    var contactList: [ContactDto]?
    func contacts() async throws -> [ContactDto] { if let contactList { return contactList }; throw Unexpected() }
    func unfriend(userId: String) async throws { throw Unexpected() }
    func sendFriendRequest(userId: String) async throws -> FriendRequestDto { throw Unexpected() }
    func friendRequests(direction: FriendRequestDirection) async throws -> [FriendRequestDto] { throw Unexpected() }
    func acceptFriendRequest(id: String) async throws { throw Unexpected() }
    func declineFriendRequest(id: String) async throws { throw Unexpected() }
    func cancelFriendRequest(id: String) async throws { throw Unexpected() }
    func blocks() async throws -> [BlockedUserDto] { throw Unexpected() }
    func block(userId: String) async throws { throw Unexpected() }
    func unblock(userId: String) async throws { throw Unexpected() }
}

/// Records every upload; can fail a number of times first (403 to model an expired policy).
final class FakeTransfer: MediaTransferPort, @unchecked Sendable {
    private let lock = NSLock()
    private var _uploads: [(target: UploadUrlResponse, payload: UploadPayload)] = []
    var failuresBeforeSuccess: [Int] = []
    var progress: [Double] = [0.25, 0.75]

    var uploads: [(target: UploadUrlResponse, payload: UploadPayload)] { lock.withLock { _uploads } }

    func upload(target: UploadUrlResponse, payload: UploadPayload, onProgress: @escaping @Sendable (UploadProgress) -> Void) async throws {
        lock.withLock { _uploads.append((target, payload)) }
        for fraction in progress { onProgress(UploadProgress(sentBytes: Int64(fraction * 100), totalBytes: 100)) }
        let failure = lock.withLock { failuresBeforeSuccess.isEmpty ? nil : failuresBeforeSuccess.removeFirst() }
        if let failure { throw UploadError(status: failure) }
    }

    func download(from url: URL, fallbackFilename: String?) async throws -> DownloadedFile {
        DownloadedFile(fileURL: URL(fileURLWithPath: "/tmp/x"), filename: fallbackFilename ?? "x")
    }
}

struct FakeImages: ImageProcessingPort {
    var shrinkTo: ProcessedImage?
    var avatarResult = ProcessedImage(data: Data(repeating: 1, count: 1000), contentType: "image/jpeg", width: 512, height: 512)

    func downscaled(_ data: Data, contentType: String, maxEdge: Int) throws -> ProcessedImage? { shrinkTo }
    func avatar(_ data: Data, panX: Double, panY: Double, maxEdge: Int, maxBytes: Int) throws -> ProcessedImage { avatarResult }
}

struct FakePoster: VideoPosterPort {
    func posterFrame(of fileURL: URL, atSeconds: Double) async throws -> PosterFrame {
        PosterFrame(data: Data([0xFF, 0xD8]), durationMs: 4200)
    }
}

/// Writes a small file under the test's temp dir.
func tempFile(named name: String, bytes: Int = 64) throws -> URL {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("ott-test-" + UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let url = dir.appendingPathComponent(name)
    try Data(repeating: 7, count: bytes).write(to: url)
    return url
}

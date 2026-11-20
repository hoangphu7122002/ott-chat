import Foundation
import OttDomain

/// Chat operations on `/api/v1` (services/chat). Every method throws `APIError`.
public protocol ChatAPIPort: Sendable {
    /// `GET /conversations` (a bare array, newest activity first).
    func conversations() async throws -> [ConversationDto]
    /// `POST /conversations` (201).
    func createConversation(_ request: CreateConversationRequest) async throws -> ConversationDto
    /// `PATCH /conversations/:id` (owner).
    func updateConversation(id: String, _ request: UpdateGroupRequest) async throws

    /// `GET /conversations/:id/messages?before=&limit=`, backwards by `seq`.
    func messages(conversationId: String, beforeSeq: Int?, limit: Int?) async throws -> MessagePageDto
    /// `POST /conversations/:id/messages` (201). Idempotent per `clientMsgId`.
    func sendMessage(conversationId: String, _ request: SendMessageRequest) async throws -> MessageDto
    /// `PATCH /conversations/:id/messages/:messageId` with an empty body: the sender retracts.
    func retractMessage(conversationId: String, messageId: String) async throws -> MessageDto
    /// `PUT /conversations/:id/messages/:messageId/reactions`.
    func setReaction(conversationId: String, messageId: String, code: String) async throws
    /// `DELETE /conversations/:id/messages/:messageId/reactions`.
    func removeReaction(conversationId: String, messageId: String) async throws
    /// `PUT /conversations/:id/read` (204). Debounced, monotonic.
    func markRead(conversationId: String, seq: Int) async throws

    /// `PUT /conversations/:id/preferences` (204): the caller's own archive / mark-unread (FR-2.11).
    func updateConversationPreferences(conversationId: String, _ request: UpdateConversationPreferencesRequest) async throws

    /// `GET /conversations/:id/messages/search?q=&before=&limit=`.
    func searchMessages(conversationId: String, query: String, beforeSeq: Int?, limit: Int?) async throws -> MessageSearchPageDto
    /// `GET /conversations/:id/media?kind=&before=&limit=`.
    func mediaGallery(conversationId: String, kind: MediaGalleryKind, beforeSeq: Int?, limit: Int?) async throws -> MediaGalleryPageDto

    /// `GET /conversations/:id/members`.
    func members(conversationId: String) async throws -> MemberPageDto
    /// `POST /conversations/:id/members` (owner, 201).
    func addMember(conversationId: String, userId: String) async throws
    /// `DELETE /conversations/:id/members/:userId`.
    func removeMember(conversationId: String, userId: String) async throws
    /// `POST /conversations/:id/owner` (owner).
    func transferOwnership(conversationId: String, to userId: String) async throws

    /// `GET /sync?since=&limit=`: everything new or changed after `since`.
    func sync(since: Int, limit: Int?) async throws -> SyncPageDto
    /// `GET /presence/:userId`.
    func presence(userId: String) async throws -> PresenceDto
    /// `GET /presence/friends` (FR-3.10, D-181): the caller's online friends. No user id: the server reads the token.
    func friendsOnline() async throws -> FriendsOnlineDto

    /// `POST /conversations/:id/media/upload-url`: a presigned POST (media never passes through Lambda).
    func mediaUploadUrl(conversationId: String, _ request: MediaUploadUrlRequest) async throws -> UploadUrlResponse
    /// `GET /conversations/:id/media/view-url?key=`: a CloudFront-signed URL, valid 1-2 hours.
    func mediaViewUrl(conversationId: String, key: String) async throws -> MediaViewUrlResponse
    /// `POST /conversations/:id/avatar/upload-url` (owner).
    func conversationAvatarUploadUrl(conversationId: String, _ request: AvatarUploadUrlRequest) async throws -> UploadUrlResponse
}

import Foundation
import OttDomain

/// A group's invite link (F2, FR-2.12, D-176) on `/api/v1` (services/chat). Every method throws `APIError`.
/// Its own port, like `FriendQrAPIPort`: one feature, and the chat port's fakes need not change for it.
public protocol GroupInviteAPIPort: Sendable {
    /// `GET /conversations/:id/invite` (owner): the terms and use count of the current link, never its token.
    func groupInvite(conversationId: String) async throws -> GroupInviteStateDto
    /// `POST /conversations/:id/invite` (owner, 201): makes the link or **regenerates** it (the old one stops at
    /// once). The token is in this answer and nowhere else, ever. 429 when asked too often.
    func createGroupInvite(conversationId: String, _ request: CreateGroupInviteRequest) async throws -> CreatedGroupInviteDto
    /// `DELETE /conversations/:id/invite` (owner, 204): idempotent; nobody is removed.
    func revokeGroupInvite(conversationId: String) async throws
    /// `POST /conversations/join/:token`: joins. One 404 for every link that cannot be used; 403
    /// `REMOVED_FROM_GROUP` for someone the owner removed; 429 when tried too often.
    func joinGroup(token: String) async throws -> JoinGroupResponse
}

import Foundation
import OttDomain

/// Identity operations on `/api/v1` (services/identity): me, people, friends, blocks.
public protocol PeopleAPIPort: Sendable {
    /// `GET /me`.
    func me() async throws -> ProfileDto
    /// `PATCH /me`.
    func updateMe(_ request: UpdateProfileRequest) async throws -> ProfileDto
    /// `PATCH /me { showReadReceipts?, showLastSeen? }` (204).
    func updatePrivacy(_ request: UpdatePrivacyRequest) async throws
    /// `POST /me/avatar/upload-url`.
    func profileAvatarUploadUrl(_ request: AvatarUploadUrlRequest) async throws -> UploadUrlResponse

    /// `GET /users?q=`.
    func searchUsers(query: String) async throws -> [UserSearchResultDto]
    /// `GET /users/:id`.
    func userProfile(id: String) async throws -> UserProfileDto

    /// `GET /contacts`: the friends list.
    func contacts() async throws -> [ContactDto]
    /// `DELETE /friends/:userId`.
    func unfriend(userId: String) async throws

    /// `POST /friend-requests` (201).
    func sendFriendRequest(userId: String) async throws -> FriendRequestDto
    /// `GET /friend-requests?direction=` (pending only).
    func friendRequests(direction: FriendRequestDirection) async throws -> [FriendRequestDto]
    /// `POST /friend-requests/:id/accept` (recipient).
    func acceptFriendRequest(id: String) async throws
    /// `POST /friend-requests/:id/decline` (recipient).
    func declineFriendRequest(id: String) async throws
    /// `POST /friend-requests/:id/cancel` (sender).
    func cancelFriendRequest(id: String) async throws

    /// `GET /blocks`.
    func blocks() async throws -> [BlockedUserDto]
    /// `PUT /blocks/:userId`.
    func block(userId: String) async throws
    /// `DELETE /blocks/:userId`.
    func unblock(userId: String) async throws
}

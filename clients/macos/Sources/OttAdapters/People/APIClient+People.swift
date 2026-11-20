import Foundation
import OttApplication
import OttDomain

extension APIClient: PeopleAPIPort {
    public func me() async throws -> ProfileDto { try await get("/me") }

    public func updateMe(_ request: UpdateProfileRequest) async throws -> ProfileDto {
        try await send(.patch("/me", body: request))
    }

    public func updatePrivacy(_ request: UpdatePrivacyRequest) async throws {
        try await sendVoid(.patch("/me", body: request))
    }

    public func profileAvatarUploadUrl(_ request: AvatarUploadUrlRequest) async throws -> UploadUrlResponse {
        try await send(.post("/me/avatar/upload-url", body: request))
    }

    public func searchUsers(query: String) async throws -> [UserSearchResultDto] {
        try await get("/users", query: [URLQueryItem(name: "q", value: query)])
    }

    public func userProfile(id: String) async throws -> UserProfileDto { try await get("/users/\(id)") }

    public func contacts() async throws -> [ContactDto] { try await get("/contacts") }

    public func unfriend(userId: String) async throws {
        try await sendVoid(.delete("/friends/\(userId)"))
    }

    public func sendFriendRequest(userId: String) async throws -> FriendRequestDto {
        try await send(.post("/friend-requests", body: SendFriendRequest(userId: userId)))
    }

    public func friendRequests(direction: FriendRequestDirection) async throws -> [FriendRequestDto] {
        try await get("/friend-requests", query: [URLQueryItem(name: "direction", value: direction.rawValue)])
    }

    public func acceptFriendRequest(id: String) async throws { try await sendVoid(.post("/friend-requests/\(id)/accept")) }
    public func declineFriendRequest(id: String) async throws { try await sendVoid(.post("/friend-requests/\(id)/decline")) }
    public func cancelFriendRequest(id: String) async throws { try await sendVoid(.post("/friend-requests/\(id)/cancel")) }

    public func blocks() async throws -> [BlockedUserDto] { try await get("/blocks") }
    public func block(userId: String) async throws { try await sendVoid(.put("/blocks/\(userId)")) }
    public func unblock(userId: String) async throws { try await sendVoid(.delete("/blocks/\(userId)")) }
}

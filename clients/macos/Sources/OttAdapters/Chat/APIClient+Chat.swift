import Foundation
import OttApplication
import OttDomain

extension APIClient: ChatAPIPort {
    public func conversations() async throws -> [ConversationDto] {
        try await get("/conversations")
    }

    public func createConversation(_ request: CreateConversationRequest) async throws -> ConversationDto {
        try await send(.post("/conversations", body: request))
    }

    public func updateConversation(id: String, _ request: UpdateGroupRequest) async throws {
        try await sendVoid(.patch("/conversations/\(id)", body: request))
    }

    public func messages(conversationId: String, beforeSeq: Int?, limit: Int?) async throws -> MessagePageDto {
        try await get("/conversations/\(conversationId)/messages", query: APIRequest.items(["before": beforeSeq, "limit": limit]))
    }

    public func sendMessage(conversationId: String, _ request: SendMessageRequest) async throws -> MessageDto {
        try await send(.post("/conversations/\(conversationId)/messages", body: request))
    }

    public func retractMessage(conversationId: String, messageId: String) async throws -> MessageDto {
        try await send(.patch("/conversations/\(conversationId)/messages/\(messageId)", body: [String: String]()))
    }

    public func setReaction(conversationId: String, messageId: String, code: String) async throws {
        try await sendVoid(.put("/conversations/\(conversationId)/messages/\(messageId)/reactions", body: SetReactionRequest(code: code)))
    }

    public func removeReaction(conversationId: String, messageId: String) async throws {
        try await sendVoid(.delete("/conversations/\(conversationId)/messages/\(messageId)/reactions"))
    }

    public func markRead(conversationId: String, seq: Int) async throws {
        try await sendVoid(.put("/conversations/\(conversationId)/read", body: ReadPositionRequest(seq: seq)))
    }

    public func updateConversationPreferences(conversationId: String, _ request: UpdateConversationPreferencesRequest) async throws {
        try await sendVoid(.put("/conversations/\(conversationId)/preferences", body: request))
    }

    public func searchMessages(conversationId: String, query: String, beforeSeq: Int?, limit: Int?) async throws -> MessageSearchPageDto {
        try await get("/conversations/\(conversationId)/messages/search", query: APIRequest.items(["q": query, "before": beforeSeq, "limit": limit]))
    }

    public func mediaGallery(conversationId: String, kind: MediaGalleryKind, beforeSeq: Int?, limit: Int?) async throws -> MediaGalleryPageDto {
        try await get("/conversations/\(conversationId)/media", query: APIRequest.items(["kind": kind.wire, "before": beforeSeq, "limit": limit]))
    }

    public func members(conversationId: String) async throws -> MemberPageDto {
        try await get("/conversations/\(conversationId)/members")
    }

    public func addMember(conversationId: String, userId: String) async throws {
        try await sendVoid(.post("/conversations/\(conversationId)/members", body: UserIdRequest(userId: userId)))
    }

    public func removeMember(conversationId: String, userId: String) async throws {
        try await sendVoid(.delete("/conversations/\(conversationId)/members/\(userId)"))
    }

    public func transferOwnership(conversationId: String, to userId: String) async throws {
        try await sendVoid(.post("/conversations/\(conversationId)/owner", body: UserIdRequest(userId: userId)))
    }

    public func sync(since: Int, limit: Int?) async throws -> SyncPageDto {
        try await get("/sync", query: APIRequest.items(["since": since, "limit": limit]))
    }

    public func presence(userId: String) async throws -> PresenceDto {
        try await get("/presence/\(userId)")
    }

    public func friendsOnline() async throws -> FriendsOnlineDto {
        try await get("/presence/friends")
    }

    public func mediaUploadUrl(conversationId: String, _ request: MediaUploadUrlRequest) async throws -> UploadUrlResponse {
        try await send(.post("/conversations/\(conversationId)/media/upload-url", body: request))
    }

    public func mediaViewUrl(conversationId: String, key: String) async throws -> MediaViewUrlResponse {
        try await get("/conversations/\(conversationId)/media/view-url", query: [URLQueryItem(name: "key", value: key)])
    }

    public func conversationAvatarUploadUrl(conversationId: String, _ request: AvatarUploadUrlRequest) async throws -> UploadUrlResponse {
        try await send(.post("/conversations/\(conversationId)/avatar/upload-url", body: request))
    }
}

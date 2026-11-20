import Foundation
import OttApplication
import OttDomain
import OttKernel

// Fake ports for the snapshot tool (L7) and previews. They live beside the views, not in a test
// target, because the SnapshotTool executable must be able to build every view state.

/// Never touches the network. Behaviour is set before use; the type is only used on the main actor.
final class FixtureChatPort: ChatAPIPort, @unchecked Sendable {
    enum SendMode { case succeed, hang, fail(APIError) }

    var conversationsResult: Result<[ConversationDto], APIError> = .success([])
    var messagesResult: Result<MessagePageDto, APIError> = .success(MessagePageDto(items: [], nextBeforeSeq: nil))
    var membersResult: Result<MemberPageDto, APIError> = .success(MemberPageDto(items: [], formerMembers: []))
    var sendMode: SendMode = .succeed
    var hangLoading = false

    private func unsupported<T>() throws -> T { throw APIError.invalidResponse }

    func conversations() async throws -> [ConversationDto] {
        if hangLoading { try await Task.sleep(for: .seconds(3600)) }
        return try conversationsResult.get()
    }
    func messages(conversationId: String, beforeSeq: Int?, limit: Int?) async throws -> MessagePageDto {
        if hangLoading { try await Task.sleep(for: .seconds(3600)) }
        return try messagesResult.get()
    }
    func members(conversationId: String) async throws -> MemberPageDto { try membersResult.get() }

    func sendMessage(conversationId: String, _ request: SendMessageRequest) async throws -> MessageDto {
        switch sendMode {
        case .hang: try await Task.sleep(for: .seconds(3600))
        case let .fail(error): throw error
        case .succeed: break
        }
        return MessageDto(
            id: "srv-\(request.clientMsgId)", conversationId: conversationId, senderId: Fixture.me.id, kind: .text,
            body: request.body, clientMsgId: request.clientMsgId, seq: 1000, createdAt: Fixture.iso(Date())
        )
    }
    func retractMessage(conversationId: String, messageId: String) async throws -> MessageDto { try unsupported() }
    func setReaction(conversationId: String, messageId: String, code: String) async throws {}
    func removeReaction(conversationId: String, messageId: String) async throws {}
    func markRead(conversationId: String, seq: Int) async throws {}

    func createConversation(_ request: CreateConversationRequest) async throws -> ConversationDto { try unsupported() }
    func updateConversation(id: String, _ request: UpdateGroupRequest) async throws {}
    func searchMessages(conversationId: String, query: String, beforeSeq: Int?, limit: Int?) async throws -> MessageSearchPageDto { try unsupported() }
    func updateConversationPreferences(conversationId: String, _ request: UpdateConversationPreferencesRequest) async throws {}
    func mediaGallery(conversationId: String, kind: MediaGalleryKind, beforeSeq: Int?, limit: Int?) async throws -> MediaGalleryPageDto { try unsupported() }
    func addMember(conversationId: String, userId: String) async throws {}
    func removeMember(conversationId: String, userId: String) async throws {}
    func transferOwnership(conversationId: String, to userId: String) async throws {}
    func sync(since: Int, limit: Int?) async throws -> SyncPageDto { try unsupported() }
    func presence(userId: String) async throws -> PresenceDto { try unsupported() }
    func friendsOnline() async throws -> FriendsOnlineDto { try unsupported() }
    func mediaUploadUrl(conversationId: String, _ request: MediaUploadUrlRequest) async throws -> UploadUrlResponse { try unsupported() }
    func mediaViewUrl(conversationId: String, key: String) async throws -> MediaViewUrlResponse { try unsupported() }
    func conversationAvatarUploadUrl(conversationId: String, _ request: AvatarUploadUrlRequest) async throws -> UploadUrlResponse { try unsupported() }
}

final class FixtureAuthPort: AuthPort, @unchecked Sendable {
    enum Mode { case succeed, hang, fail(AuthError) }
    var mode: Mode = .succeed

    func signIn(email: String, password: String) async throws -> AuthTokens {
        switch mode {
        case .hang: try await Task.sleep(for: .seconds(3600))
        case let .fail(error): throw error
        case .succeed: break
        }
        return AuthTokens(accessToken: "a", refreshToken: "r", expiresAt: Date().addingTimeInterval(3600), user: Fixture.me)
    }
    func refresh(refreshToken: String) async throws -> AuthTokens { throw AuthError.malformedResponse }
}

final class FixtureTokenStore: TokenStorePort, @unchecked Sendable {
    func load() throws -> AuthTokens? { nil }
    func save(_ tokens: AuthTokens) throws {}
    func clear() throws {}
}

final class FixtureGateway: SessionGatewayPort, @unchecked Sendable {
    let events = AsyncStream<SessionEvent> { _ in }
    func setTokens(_ tokens: AuthTokens?) async {}
    func refreshNow() async throws -> AuthTokens { throw APIError.notSignedIn }
}

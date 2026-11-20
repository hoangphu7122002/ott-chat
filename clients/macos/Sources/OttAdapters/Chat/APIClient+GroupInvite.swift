import Foundation
import OttApplication
import OttDomain

extension APIClient: GroupInviteAPIPort {
    public func groupInvite(conversationId: String) async throws -> GroupInviteStateDto {
        try await get("/conversations/\(conversationId)/invite")
    }

    public func createGroupInvite(conversationId: String, _ request: CreateGroupInviteRequest) async throws -> CreatedGroupInviteDto {
        try await send(.post("/conversations/\(conversationId)/invite", body: request))
    }

    public func revokeGroupInvite(conversationId: String) async throws {
        try await sendVoid(.delete("/conversations/\(conversationId)/invite"))
    }

    public func joinGroup(token: String) async throws -> JoinGroupResponse {
        try await send(.post("/conversations/join/\(InviteTokenPath.component(token))"))
    }
}

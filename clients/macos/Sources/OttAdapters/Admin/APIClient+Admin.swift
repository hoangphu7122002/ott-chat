import Foundation
import OttApplication
import OttDomain

extension APIClient: AdminAPIPort {
    public func adminMe() async throws -> AdminMeDto { try await get("/admin/me") }

    public func adminUsers(query: String?, limit: Int?, cursor: String?) async throws -> AdminUserPageDto {
        try await get("/admin/users", query: APIRequest.items(["q": query, "limit": limit, "cursor": cursor]))
    }

    public func lockUser(userId: String, reason: String?) async throws {
        try await sendVoid(.post("/admin/users/\(userId)/lock", body: AdminLockRequest(reason: reason)))
    }

    public func unlockUser(userId: String) async throws {
        try await sendVoid(.post("/admin/users/\(userId)/unlock"))
    }

    public func moderation(limit: Int?, cursor: String?) async throws -> ModerationPageDto {
        try await get("/admin/moderation", query: APIRequest.items(["limit": limit, "cursor": cursor]))
    }

    public func messagesPerDay(from: String?, to: String?) async throws -> MessagesPerDayDto {
        try await get("/analytics/messages-per-day", query: APIRequest.items(["from": from, "to": to]))
    }

    public func dailyActiveUsers(from: String?, to: String?) async throws -> DauDto {
        try await get("/analytics/dau", query: APIRequest.items(["from": from, "to": to]))
    }

    public func byKind(from: String?, to: String?) async throws -> ByKindDto {
        try await get("/analytics/by-kind", query: APIRequest.items(["from": from, "to": to]))
    }

    public func reactionTotals(from: String?, to: String?) async throws -> ReactionsDto {
        try await get("/analytics/reactions", query: APIRequest.items(["from": from, "to": to]))
    }

    public func topGroups(from: String?, to: String?) async throws -> TopGroupsDto {
        try await get("/analytics/top-groups", query: APIRequest.items(["from": from, "to": to]))
    }

    public func registrationsPerDay(from: String?, to: String?) async throws -> RegistrationsPerDayDto {
        try await get("/analytics/registrations-per-day", query: APIRequest.items(["from": from, "to": to]))
    }

    public func activityByUser(from: String?, to: String?, limit: Int?, cursor: String?) async throws -> AdminUserActivityPageDto {
        try await get("/analytics/admin/by-user", query: APIRequest.items(["from": from, "to": to, "limit": limit, "cursor": cursor]))
    }
}

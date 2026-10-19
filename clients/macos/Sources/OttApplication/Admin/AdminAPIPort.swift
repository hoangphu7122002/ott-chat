import Foundation
import OttDomain

/// The admin app's operations on `/api/v1`: the admin guard, accounts, moderation and statistics.
/// `from` and `to` are UTC `YYYY-MM-DD`, inclusive; nil falls back to the last 30 days.
public protocol AdminAPIPort: Sendable {
    /// `GET /admin/me`. Throws `APIError.server` with status 403 for a signed-in non-admin.
    func adminMe() async throws -> AdminMeDto
    /// `GET /admin/users?q=&limit=&cursor=`.
    func adminUsers(query: String?, limit: Int?, cursor: String?) async throws -> AdminUserPageDto
    /// `POST /admin/users/:userId/lock` (204). 409 for an admin or yourself.
    func lockUser(userId: String, reason: String?) async throws
    /// `POST /admin/users/:userId/unlock` (204).
    func unlockUser(userId: String) async throws
    /// `GET /admin/moderation?limit=&cursor=`.
    func moderation(limit: Int?, cursor: String?) async throws -> ModerationPageDto

    /// `GET /analytics/messages-per-day`.
    func messagesPerDay(from: String?, to: String?) async throws -> MessagesPerDayDto
    /// `GET /analytics/dau`.
    func dailyActiveUsers(from: String?, to: String?) async throws -> DauDto
    /// `GET /analytics/by-kind`.
    func byKind(from: String?, to: String?) async throws -> ByKindDto
    /// `GET /analytics/reactions`.
    func reactionTotals(from: String?, to: String?) async throws -> ReactionsDto
    /// `GET /analytics/top-groups`.
    func topGroups(from: String?, to: String?) async throws -> TopGroupsDto
    /// `GET /analytics/registrations-per-day`.
    func registrationsPerDay(from: String?, to: String?) async throws -> RegistrationsPerDayDto
    /// `GET /analytics/admin/by-user?from=&to=&limit=&cursor=`.
    func activityByUser(from: String?, to: String?, limit: Int?, cursor: String?) async throws -> AdminUserActivityPageDto
}

import Foundation
import OttApplication
import OttDomain

/// Fake ports for rendering. A closure per call, so a scenario says what each request does:
/// answer, fail, or hang (a `loading` screen).
final class FakeAdmin: AdminAPIPort, @unchecked Sendable {
    var me: @Sendable () async throws -> AdminMeDto = { Fixtures.me }
    var users: @Sendable (String?, String?) async throws -> AdminUserPageDto = { _, cursor in Fixtures.accountsPage(cursor: cursor) }
    var lock: @Sendable (String, String?) async throws -> Void = { _, _ in }
    var unlock: @Sendable (String) async throws -> Void = { _ in }
    var moderation: @Sendable (String?) async throws -> ModerationPageDto = { cursor in Fixtures.moderationPage(cursor: cursor) }
    var messages: @Sendable () async throws -> DailySeriesDto = { Fixtures.series(base: 420, swing: 160, days: 60, seed: 3) }
    var dau: @Sendable () async throws -> DailySeriesDto = { Fixtures.series(base: 38, swing: 14, days: 60, seed: 5) }
    var registrations: @Sendable () async throws -> DailySeriesDto = { Fixtures.series(base: 4, swing: 3, days: 60, seed: 9) }
    var byKindResult: @Sendable () async throws -> ByKindDto = { Fixtures.byKind }
    var reactionsResult: @Sendable () async throws -> ReactionsDto = { Fixtures.reactions }
    var topGroupsResult: @Sendable () async throws -> TopGroupsDto = { Fixtures.topGroups }
    var byUser: @Sendable (String?) async throws -> AdminUserActivityPageDto = { cursor in Fixtures.activityPage(cursor: cursor) }

    func adminMe() async throws -> AdminMeDto { try await me() }
    func adminUsers(query: String?, limit: Int?, cursor: String?) async throws -> AdminUserPageDto { try await users(query, cursor) }
    func lockUser(userId: String, reason: String?) async throws { try await lock(userId, reason) }
    func unlockUser(userId: String) async throws { try await unlock(userId) }
    func moderation(limit: Int?, cursor: String?) async throws -> ModerationPageDto { try await moderation(cursor) }
    func messagesPerDay(from: String?, to: String?) async throws -> MessagesPerDayDto { try await messages() }
    func dailyActiveUsers(from: String?, to: String?) async throws -> DauDto { try await dau() }
    func byKind(from: String?, to: String?) async throws -> ByKindDto { try await byKindResult() }
    func reactionTotals(from: String?, to: String?) async throws -> ReactionsDto { try await reactionsResult() }
    func topGroups(from: String?, to: String?) async throws -> TopGroupsDto { try await topGroupsResult() }
    func registrationsPerDay(from: String?, to: String?) async throws -> RegistrationsPerDayDto { try await registrations() }
    func activityByUser(from: String?, to: String?, limit: Int?, cursor: String?) async throws -> AdminUserActivityPageDto { try await byUser(cursor) }
}

/// Never answers: the request stays in flight, so the store stays in `loading` / `working`.
func hang<T: Sendable>(_ type: T.Type = T.self) async throws -> T {
    try await Task.sleep(for: .seconds(3600))
    throw CancellationError()
}

func serverFailure(_ status: Int, _ message: String) -> APIError {
    .server(ServerError(status: status, code: .unknown("ERR"), message: message))
}

// MARK: - Session fakes

final class FakeAuth: AuthPort, @unchecked Sendable {
    var onSignIn: @Sendable () async throws -> AuthTokens = { Fixtures.tokens }
    func signIn(email: String, password: String) async throws -> AuthTokens { try await onSignIn() }
    func refresh(refreshToken: String) async throws -> AuthTokens { try await onSignIn() }
}

final class MemoryTokens: TokenStorePort, @unchecked Sendable {
    func load() throws -> AuthTokens? { nil }
    func save(_ tokens: AuthTokens) throws {}
    func clear() throws {}
}

final class IdleGateway: SessionGatewayPort, @unchecked Sendable {
    let events = AsyncStream<SessionEvent> { _ in }
    func setTokens(_ tokens: AuthTokens?) async {}
    func refreshNow() async throws -> AuthTokens { throw APIError.notSignedIn }
}

@MainActor
func makeSession(_ auth: FakeAuth = FakeAuth()) -> SessionStore {
    SessionStore(gateway: IdleGateway(), auth: auth, tokenStore: MemoryTokens())
}

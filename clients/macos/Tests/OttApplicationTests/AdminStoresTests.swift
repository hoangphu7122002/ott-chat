import Foundation
@testable import OttApplication
import OttDomain
import OttKernel
import Testing

// Admin stores against a fake port, no network (plan A1): guard, paging, lock rules, 409.

final class FakeAdminPort: AdminAPIPort, @unchecked Sendable {
    private let lock = NSLock()
    private var _calls: [String] = []
    private var _lockReasons: [String?] = []
    private var _userQueries: [String?] = []

    var me: @Sendable () async throws -> AdminMeDto = { AdminMeDto(userId: "me", email: "me@x.com", displayName: "Me") }
    var users: @Sendable (String?, String?) async throws -> AdminUserPageDto = { _, _ in AdminUserPageDto(items: [], nextCursor: nil) }
    var lockResult: @Sendable (String) async throws -> Void = { _ in }
    var unlockResult: @Sendable (String) async throws -> Void = { _ in }
    var moderationResult: @Sendable (String?) async throws -> ModerationPageDto = { _ in ModerationPageDto(items: [], nextCursor: nil) }
    var series: @Sendable (String?, String?) async throws -> DailySeriesDto = { _, _ in DailySeriesDto(points: []) }
    var byUserResult: @Sendable (String?) async throws -> AdminUserActivityPageDto = { _ in AdminUserActivityPageDto(items: [], nextCursor: nil) }
    var kindsResult: @Sendable () async throws -> ByKindDto = { ByKindDto(kinds: []) }
    var reactionsResult: @Sendable () async throws -> ReactionsDto = { ReactionsDto(reactions: []) }
    var groupsResult: @Sendable () async throws -> TopGroupsDto = { TopGroupsDto(groups: []) }

    var calls: [String] { lock.withLock { _calls } }
    var lockReasons: [String?] { lock.withLock { _lockReasons } }
    var userQueries: [String?] { lock.withLock { _userQueries } }
    private func record(_ name: String) { lock.withLock { _calls.append(name) } }

    func adminMe() async throws -> AdminMeDto { record("me"); return try await me() }
    func adminUsers(query: String?, limit: Int?, cursor: String?) async throws -> AdminUserPageDto {
        record("users"); lock.withLock { _userQueries.append(query) }
        return try await users(query, cursor)
    }
    func lockUser(userId: String, reason: String?) async throws {
        record("lock:\(userId)"); lock.withLock { _lockReasons.append(reason) }
        try await lockResult(userId)
    }
    func unlockUser(userId: String) async throws { record("unlock:\(userId)"); try await unlockResult(userId) }
    func moderation(limit: Int?, cursor: String?) async throws -> ModerationPageDto { record("moderation"); return try await moderationResult(cursor) }
    func messagesPerDay(from: String?, to: String?) async throws -> MessagesPerDayDto { try await series(from, to) }
    func dailyActiveUsers(from: String?, to: String?) async throws -> DauDto { try await series(from, to) }
    func byKind(from: String?, to: String?) async throws -> ByKindDto { try await kindsResult() }
    func reactionTotals(from: String?, to: String?) async throws -> ReactionsDto { try await reactionsResult() }
    func topGroups(from: String?, to: String?) async throws -> TopGroupsDto { try await groupsResult() }
    func registrationsPerDay(from: String?, to: String?) async throws -> RegistrationsPerDayDto { try await series(from, to) }
    func activityByUser(from: String?, to: String?, limit: Int?, cursor: String?) async throws -> AdminUserActivityPageDto { try await byUserResult(cursor) }
}

private func server(_ status: Int) -> APIError {
    .server(ServerError(status: status, code: .unknown("E"), message: "m"))
}

private func account(_ id: String, locked: String? = nil, deleted: Bool = false, admin: Bool = false) -> AdminUserDto {
    AdminUserDto(userId: id, email: "\(id)@x.com", displayName: id.uppercased(), createdAt: "2026-01-01T00:00:00.000Z", lockedUntil: locked, deleted: deleted, isAdmin: admin)
}

private func pageOf(_ ids: [String], next: String?) -> PageResult<AdminUserDto> {
    PageResult(items: ids.map { account($0) }, nextCursor: next)
}

private func seriesPoints(_ days: Int, value: (Int) -> Int) -> DailySeriesDto {
    DailySeriesDto(points: UtcDays.days(days, endingAt: now).enumerated().map { DailyCountDto(day: $1, count: value($0)) })
}

private func entry(_ id: String) -> ModerationEntryDto {
    ModerationEntryDto(messageId: id, conversationId: "c", conversationName: nil, senderId: "s", senderName: "S", body: nil, reason: "r", sentAt: "2026-10-18T00:00:00.000Z", retractedAt: "2026-10-18T00:00:00.000Z")
}

private let now = Date(timeIntervalSince1970: 1_792_411_200) // 2026-10-19T12:00:00Z
private let clock = ManualTimeSource(now)

@MainActor
@Suite struct AdminAccessStoreTests {
    @Test func adminPassesAndGetsAWorkspace() async {
        let port = FakeAdminPort()
        let store = AdminAccessStore(admin: port, time: clock)
        await store.check()
        #expect(store.state == .admin(AdminMeDto(userId: "me", email: "me@x.com", displayName: "Me")))
        #expect(store.workspace?.me.userId == "me")
    }

    @Test func a403IsNotAdminAndHasNoWorkspace() async {
        let port = FakeAdminPort()
        port.me = { throw server(403) }
        let store = AdminAccessStore(admin: port, time: clock)
        await store.check()
        #expect(store.state == .notAdmin)
        #expect(store.workspace == nil)
    }

    @Test func otherFailuresAreRetryableNotNotAdmin() async {
        let port = FakeAdminPort()
        port.me = { throw APIError.transport("offline") }
        let store = AdminAccessStore(admin: port, time: clock)
        await store.check()
        #expect(store.state == .failed("offline"))

        port.me = { throw server(500) }
        await store.check()
        if case .failed = store.state {} else { Issue.record("expected failed, got \(store.state)") }

        port.me = { AdminMeDto(userId: "me", email: "me@x.com", displayName: "Me") }
        await store.check()
        if case .admin = store.state {} else { Issue.record("retry should pass, got \(store.state)") }
    }

    @Test func resetForgetsTheResult() async {
        let store = AdminAccessStore(admin: FakeAdminPort(), time: clock)
        await store.check()
        store.reset()
        #expect(store.state == .idle)
        #expect(store.workspace == nil)
    }
}

@MainActor
@Suite struct PagedListStoreTests {
    @Test func firstPageThenLoadMoreAppendsAndEnds() async {
        let store = PagedListStore<AdminUserDto>()
        await store.load { cursor in cursor == nil ? pageOf(["a", "b"], next: "c1") : pageOf(["c"], next: nil) }
        #expect(store.state == .loaded)
        #expect(store.items.map(\.userId) == ["a", "b"])
        #expect(store.hasMore)
        await store.loadMore()
        #expect(store.items.map(\.userId) == ["a", "b", "c"])
        #expect(!store.hasMore)
        await store.loadMore() // nothing left: a no-op
        #expect(store.items.count == 3)
    }

    @Test func duplicateRowsAreDroppedFirstWins() async {
        let store = PagedListStore<AdminUserDto>()
        await store.load { cursor in cursor == nil ? pageOf(["a", "b"], next: "c1") : pageOf(["b", "c"], next: nil) }
        await store.loadMore()
        #expect(store.items.map(\.userId) == ["a", "b", "c"])
    }

    @Test func emptyFirstPageIsEmptyNotFailed() async {
        let store = PagedListStore<AdminUserDto>()
        await store.load { _ in pageOf([], next: nil) }
        #expect(store.isEmpty)
    }

    @Test func firstPageFailureShowsFailed() async {
        let store = PagedListStore<AdminUserDto>()
        await store.load { _ in throw APIError.transport("down") }
        #expect(store.state == .failed("down"))
        #expect(store.items.isEmpty)
    }

    @Test func aFailedNextPageKeepsRowsAndCanRetry() async {
        let store = PagedListStore<AdminUserDto>()
        let attempts = Counter()
        await store.load { cursor in
            if cursor == nil { return pageOf(["a"], next: "c1") }
            if attempts.next() == 1 { throw APIError.transport("flaky") }
            return pageOf(["b"], next: nil)
        }
        await store.loadMore()
        #expect(store.items.map(\.userId) == ["a"])
        #expect(store.moreState == .failed("flaky"))
        #expect(store.state == .loaded)
        await store.loadMore()
        #expect(store.items.map(\.userId) == ["a", "b"])
        #expect(store.moreState == .idle)
    }

    @Test func refreshRereadsEveryLoadedPageWithoutClearing() async {
        let store = PagedListStore<AdminUserDto>()
        let version = Counter()
        await store.load { cursor in
            let tag = version.value
            return cursor == nil ? pageOf(["a\(tag)"], next: "c1") : pageOf(["b\(tag)"], next: nil)
        }
        await store.loadMore()
        _ = version.next()
        await store.refresh()
        #expect(store.items.map(\.userId) == ["a1", "b1"])
        #expect(!store.hasMore)
    }

    @Test func aNewLoadSupersedesASlowOne() async {
        let store = PagedListStore<AdminUserDto>()
        let slow = Task { await store.load { _ in try await Task.sleep(for: .milliseconds(150)); return pageOf(["old"], next: nil) } }
        try? await Task.sleep(for: .milliseconds(20))
        await store.load { _ in pageOf(["new"], next: nil) }
        await slow.value
        #expect(store.items.map(\.userId) == ["new"])
    }
}

final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0
    var value: Int { lock.withLock { count } }
    func next() -> Int { lock.withLock { count += 1; return count } }
}

@MainActor
@Suite struct AccountsStoreTests {
    private func store(_ port: FakeAdminPort, rows: [AdminUserDto]) async -> AccountsStore {
        port.users = { _, _ in AdminUserPageDto(items: rows, nextCursor: nil) }
        let store = AccountsStore(admin: port, myUserId: "me", time: clock)
        await store.load()
        return store
    }

    @Test func noActionForAdminsYourselfOrDeletedAccounts() async {
        let rows = [
            account("boss", admin: true), account("me"), account("gone", deleted: true),
            account("plain"), account("locked", locked: "2026-10-22T09:00:00.000Z"),
            account("expired", locked: "2026-10-01T09:00:00.000Z"),
        ]
        let store = await store(FakeAdminPort(), rows: rows)
        let byId = Dictionary(uniqueKeysWithValues: rows.map { ($0.userId, $0) })
        #expect(store.action(for: byId["boss"]!) == nil)
        #expect(store.action(for: byId["me"]!) == nil)
        #expect(store.action(for: byId["gone"]!) == nil)
        #expect(store.action(for: byId["plain"]!) == .lock)
        #expect(store.action(for: byId["locked"]!) == .unlock)
        #expect(store.action(for: byId["expired"]!) == .lock) // a lock in the past is over
    }

    @Test func requestIsRefusedWhenTheRowOffersNoAction() async {
        let store = await store(FakeAdminPort(), rows: [account("boss", admin: true), account("me")])
        store.request(account("boss", admin: true))
        #expect(store.pending == nil)
        store.request(account("me"))
        #expect(store.pending == nil)
    }

    @Test func lockSendsTrimmedReasonThenRefreshesAndNotes() async {
        let port = FakeAdminPort()
        let store = await store(port, rows: [account("u1")])
        store.request(account("u1"))
        #expect(store.pending == PendingAccountAction(user: account("u1"), action: .lock))
        await store.confirm(reason: "  spam  ")
        #expect(port.calls.contains("lock:u1"))
        #expect(port.lockReasons == ["spam"])
        #expect(store.pending == nil)
        #expect(store.actionState == .idle)
        #expect(store.notice == "Locked: U1")
        #expect(port.calls.filter { $0 == "users" }.count == 2) // initial load + refresh
    }

    @Test func blankReasonIsOmitted() async {
        let port = FakeAdminPort()
        let store = await store(port, rows: [account("u1")])
        store.request(account("u1"))
        await store.confirm(reason: "   ")
        #expect(port.lockReasons == [nil])
    }

    @Test func unlockIsAPlainConfirm() async {
        let port = FakeAdminPort()
        let locked = account("u2", locked: "2026-10-22T09:00:00.000Z")
        let store = await store(port, rows: [locked])
        store.request(locked)
        #expect(store.pending?.action == .unlock)
        await store.confirm()
        #expect(port.calls.contains("unlock:u2"))
        #expect(store.notice == "Unlocked: U2")
    }

    @Test func a409KeepsTheDialogWithTheConflictMessage() async {
        let port = FakeAdminPort()
        port.lockResult = { _ in throw server(409) }
        let store = await store(port, rows: [account("u1")])
        store.request(account("u1"))
        await store.confirm(reason: "x")
        #expect(store.actionState == .failed(.conflict))
        #expect(AccountActionFailure.conflict.message == "You cannot lock yourself or another admin.")
        #expect(store.pending != nil)
        #expect(store.notice == nil)
        #expect(port.calls.filter { $0 == "users" }.count == 1) // no refresh after a failure
    }

    @Test func a404AndOtherFailuresMapToTheirMessages() async {
        let port = FakeAdminPort()
        let store = await store(port, rows: [account("u1")])
        port.lockResult = { _ in throw server(404) }
        store.request(account("u1"))
        await store.confirm()
        #expect(store.actionState == .failed(.notFound))
        port.lockResult = { _ in throw APIError.transport("x") }
        await store.confirm()
        #expect(store.actionState == .failed(.generic))
    }

    @Test func cancelClosesTheDialogAndIsIgnoredWhileWorking() async {
        let port = FakeAdminPort()
        let store = await store(port, rows: [account("u1")])
        store.request(account("u1"))
        store.cancel()
        #expect(store.pending == nil)

        port.lockResult = { _ in try await Task.sleep(for: .milliseconds(200)) }
        store.request(account("u1"))
        let working = Task { await store.confirm() }
        try? await Task.sleep(for: .milliseconds(40))
        #expect(store.actionState == .working)
        store.cancel()
        #expect(store.pending != nil)
        await working.value
        #expect(store.pending == nil)
    }

    @Test func searchTextIsTrimmedAndEmptyMeansEveryone() async {
        let port = FakeAdminPort()
        let store = await store(port, rows: [])
        await store.load(search: "  lan ")
        await store.load(search: "   ")
        #expect(port.userQueries == [nil, "lan", nil])
    }
}

@MainActor
@Suite struct UserActivityAndModerationTests {
    @Test func userActivityPagesAndResetsOnRangeChange() async {
        let port = FakeAdminPort()
        port.byUserResult = { cursor in
            let id = cursor == nil ? "a" : "b"
            return AdminUserActivityPageDto(
                items: [AdminUserActivityDto(userId: id, displayName: "", email: "\(id)@x.com", messagesSent: 1, reactionsGiven: 1, activeDays: 1)],
                nextCursor: cursor == nil ? "c1" : nil
            )
        }
        let store = UserActivityStore(admin: port, time: clock)
        await store.load()
        await store.loadMore()
        #expect(store.list.items.map(\.userId) == ["a", "b"])
        await store.select(.days7)
        #expect(store.window == .days7)
        #expect(store.list.items.map(\.userId) == ["a"]) // first page again
    }

    @Test func moderationPagesAndFailureStates() async {
        let port = FakeAdminPort()
        port.moderationResult = { cursor in
            ModerationPageDto(items: [entry(cursor == nil ? "m1" : "m2")], nextCursor: cursor == nil ? "c1" : nil)
        }
        let store = ModerationStore(admin: port)
        await store.load()
        await store.loadMore()
        #expect(store.list.items.map(\.messageId) == ["m1", "m2"])

        port.moderationResult = { _ in throw server(500) }
        await store.load()
        if case .failed = store.list.state {} else { Issue.record("expected failed") }
    }
}

@MainActor
@Suite struct DashboardStoreTests {
    @Test func loadsAllSixFiguresAndSplitsTheWindowFromThePrevious() async {
        let port = FakeAdminPort()
        port.series = { from, to in
            // 60 days requested for a 30-day window: the first 30 are the previous window.
            seriesPoints(60) { $0 < 30 ? 1 : 2 }
        }
        port.kindsResult = { ByKindDto(kinds: [ContentKindCountDto(kind: .text, count: 5)]) }
        port.reactionsResult = { ReactionsDto(reactions: [ReactionCountDto(code: "heart", count: 2)]) }
        port.groupsResult = { TopGroupsDto(groups: (1...7).map { TopGroupDto(conversationId: "g\($0)", name: "G\($0)", messageCount: $0) }) }
        let store = DashboardStore(admin: port, time: clock)
        await store.load()

        let messages = store.messages.value
        #expect(messages?.points.count == 30)
        #expect(messages?.total == 60)
        #expect(messages?.previousTotal == 30)
        #expect(store.dau.value?.peak?.count == 2)
        #expect(store.registrations.value?.total == 60)
        #expect(store.byKind.value?.first?.count == 5)
        #expect(store.reactions.value?.first?.code == "heart")
        #expect(store.topGroups.value?.count == StatisticsRules.topGroupsLimit)
        #expect(store.range == UtcDays.range(days: 30, endingAt: now))
    }

    @Test func oneFailureDoesNotBlankTheOthers() async {
        let port = FakeAdminPort()
        port.kindsResult = { throw server(500) }
        let store = DashboardStore(admin: port, time: clock)
        await store.load()
        #expect(store.byKind.failure != nil)
        #expect(store.messages.value != nil)
        #expect(store.topGroups.value != nil)
    }

    @Test func selectingAnotherWindowReloads() async {
        let store = DashboardStore(admin: FakeAdminPort(), time: clock)
        await store.load()
        await store.select(.days90)
        #expect(store.window == .days90)
        #expect(store.range == UtcDays.range(days: 90, endingAt: now))
        #expect(store.messages.value?.points.count == 90) // gaps filled with zeros
    }
}

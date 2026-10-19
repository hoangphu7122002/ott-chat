import Foundation
import OttDomain
import Testing

@Suite struct AdminRulesTests {
    private let now = Date(timeIntervalSince1970: 1_792_411_200) // 2026-10-19T12:00:00Z

    private func user(locked: String? = nil, deleted: Bool = false, admin: Bool = false, name: String = "N") -> AdminUserDto {
        AdminUserDto(userId: "u", email: "u@x.com", displayName: name, createdAt: "2026-01-01T00:00:00.000Z", lockedUntil: locked, deleted: deleted, isAdmin: admin)
    }

    @Test func deletedWinsOverLockedAndAdminIsABadge() {
        let status = AccountRules.status(of: user(locked: "2026-12-01T00:00:00.000Z", deleted: true, admin: true), now: now)
        #expect(status.state == .deleted)
        #expect(status.isAdmin)
    }

    @Test func aFutureLockIsLockedAPastOneIsOver() {
        if case .locked = AccountRules.status(of: user(locked: "2026-12-01T00:00:00.000Z"), now: now).state {} else { Issue.record("expected locked") }
        #expect(AccountRules.status(of: user(locked: "2026-01-01T00:00:00.000Z"), now: now).state == .active)
        #expect(AccountRules.status(of: user(locked: "garbage"), now: now).state == .active)
    }

    @Test func actionRules() {
        #expect(AccountRules.action(for: user(), myUserId: "me", now: now) == .lock)
        #expect(AccountRules.action(for: user(locked: "2026-12-01T00:00:00.000Z"), myUserId: "me", now: now) == .unlock)
        #expect(AccountRules.action(for: user(admin: true), myUserId: "me", now: now) == nil)
        #expect(AccountRules.action(for: user(), myUserId: "u", now: now) == nil)
        #expect(AccountRules.action(for: user(deleted: true), myUserId: "me", now: now) == nil)
    }

    @Test func labelsAndParams() {
        #expect(AccountRules.label(of: user(name: "  ")) == "u@x.com")
        #expect(AccountRules.label(of: user(name: "Lan")) == "Lan")
        #expect(AccountRules.searchParam("  ") == nil)
        #expect(AccountRules.searchParam(" lan ") == "lan")
        #expect(AccountRules.reasonParam("\n ") == nil)
        #expect(AccountRules.reasonParam(" spam ") == "spam")
    }

    @Test func moderationClamp() {
        #expect(!ModerationRules.isLongText(nil))
        #expect(!ModerationRules.isLongText("short"))
        #expect(ModerationRules.isLongText(String(repeating: "x", count: 161)))
        #expect(ModerationRules.isLongText("a\nb\nc\nd"))
        #expect(!ModerationRules.isLongText("a\nb\nc"))
    }

    @Test func utcRangesAreInclusiveAndGapFilled() {
        let range = UtcDays.range(days: 30, endingAt: now)
        #expect(range.to == "2026-10-19")
        #expect(range.from == "2026-09-20")
        let filled = UtcDays.fillGaps([DailyCountDto(day: "2026-10-18", count: 4)], days: 3, endingAt: now)
        #expect(filled.map(\.day) == ["2026-10-17", "2026-10-18", "2026-10-19"])
        #expect(filled.map(\.count) == [0, 4, 0])
    }

    @Test func seriesSplitTotalsAndPeakTiesGoToTheEarliest() {
        let counts = [1, 1, 1, 5, 2, 5]
        let points = counts.enumerated().map { DailyCountDto(day: "d\($0.offset)", count: $0.element) }
        let series = DailySeries.split(points, days: 3)
        #expect(series.total == 12)
        #expect(series.previousTotal == 3)
        #expect(series.peak?.day == "d3")
        #expect(StatisticsRules.percentChange(current: 12, previous: 3) == 300)
        #expect(StatisticsRules.percentChange(current: 5, previous: 0) == nil)
    }

    @Test func reactionLabels() {
        #expect(StatisticsRules.describeReaction(code: "heart").label == "Love")
        let unknown = StatisticsRules.describeReaction(code: "heart-01a0e446-cda7-769f-b003-b174e6227fae")
        #expect(!unknown.isKnown)
        #expect(unknown.label == "…227fae")
    }
}

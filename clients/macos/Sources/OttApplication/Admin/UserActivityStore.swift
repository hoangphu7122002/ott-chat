import Foundation
import Observation
import OttDomain
import OttKernel

/// Who was busiest in the window (D-125): one row per active user, most messages first, a page at a
/// time. Changing the range starts again from the first page.
@MainActor
@Observable
public final class UserActivityStore {
    public static let pageSize = 50

    public private(set) var window: StatisticsWindow = .default
    public let list = PagedListStore<AdminUserActivityDto>()

    @ObservationIgnored private let admin: any AdminAPIPort
    @ObservationIgnored private let time: any TimeSource

    public init(admin: any AdminAPIPort, time: any TimeSource = SystemTimeSource()) {
        self.admin = admin; self.time = time
    }

    public func load() async {
        let range = UtcDays.range(days: window.days, endingAt: time.now())
        let admin = admin
        await list.load { cursor in
            let page = try await admin.activityByUser(from: range.from, to: range.to, limit: Self.pageSize, cursor: cursor)
            return PageResult(items: page.items, nextCursor: page.nextCursor)
        }
    }

    public func select(_ next: StatisticsWindow) async {
        guard next != window else { return }
        window = next
        await load()
    }

    public func loadMore() async { await list.loadMore() }
}

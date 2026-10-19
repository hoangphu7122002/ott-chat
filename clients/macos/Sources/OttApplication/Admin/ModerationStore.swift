import Foundation
import Observation
import OttDomain

/// The messages moderation retracted (FR-7.2), newest first, a page at a time.
@MainActor
@Observable
public final class ModerationStore {
    public static let pageSize = 50

    public let list = PagedListStore<ModerationEntryDto>()
    @ObservationIgnored private let admin: any AdminAPIPort

    public init(admin: any AdminAPIPort) { self.admin = admin }

    public func load() async {
        let admin = admin
        await list.load { cursor in
            let page = try await admin.moderation(limit: Self.pageSize, cursor: cursor)
            return PageResult(items: page.items, nextCursor: page.nextCursor)
        }
    }

    public func loadMore() async { await list.loadMore() }
}

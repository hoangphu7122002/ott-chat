import Foundation
import Observation

/// One request's outcome, as an explicit enum (plan L10).
public enum Loadable<Value: Sendable>: Sendable {
    case idle
    case loading
    case loaded(Value)
    case failed(String)

    public var value: Value? {
        if case let .loaded(value) = self { return value }
        return nil
    }
    public var isLoading: Bool {
        if case .loading = self { return true }
        return false
    }
    public var failure: String? {
        if case let .failed(message) = self { return message }
        return nil
    }
}

extension Loadable: Equatable where Value: Equatable {}

/// First-page state of a paged list.
public enum PagedState: Sendable, Equatable {
    case idle
    case loading
    case loaded
    case failed(String)
}

/// State of the "Load more" request. Separate from `PagedState` so a failed next page keeps the rows.
public enum MoreState: Sendable, Equatable {
    case idle
    case loading
    case failed(String)
}

/// One page of a cursor-paged list. `nextCursor == nil` is the last page.
public struct PageResult<Item: Sendable>: Sendable {
    public let items: [Item]
    public let nextCursor: String?
    public init(items: [Item], nextCursor: String?) { self.items = items; self.nextCursor = nextCursor }
}

/// A cursor-paged list: first page, "Load more", refresh. Rows are de-duplicated by id (first
/// occurrence wins), so a refetch never duplicates a row. A new `load` supersedes any request in flight.
@MainActor
@Observable
public final class PagedListStore<Item: Identifiable & Sendable> where Item.ID: Sendable {
    public typealias Fetch = @Sendable (_ cursor: String?) async throws -> PageResult<Item>

    public private(set) var items: [Item] = []
    public private(set) var nextCursor: String?
    public private(set) var state: PagedState = .idle
    public private(set) var moreState: MoreState = .idle

    @ObservationIgnored private var fetch: Fetch?
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var pagesLoaded = 0

    public init() {}

    public var hasMore: Bool { nextCursor != nil }
    public var isEmpty: Bool { state == .loaded && items.isEmpty }

    /// Starts again from the first page with `fetch`. Rows are cleared, so the screen shows "loading".
    public func load(_ fetch: @escaping Fetch) async {
        generation += 1
        let mine = generation
        self.fetch = fetch
        items = []; nextCursor = nil; pagesLoaded = 0
        state = .loading; moreState = .idle
        do {
            let page = try await fetch(nil)
            guard mine == generation else { return }
            items = Self.merge([], page.items)
            nextCursor = page.nextCursor
            pagesLoaded = 1
            state = .loaded
        } catch {
            guard mine == generation else { return }
            state = .failed(Self.message(error))
        }
    }

    /// Loads the page after the last one. A failure keeps the rows and shows in `moreState`.
    public func loadMore() async {
        guard state == .loaded, moreState != .loading, let cursor = nextCursor, let fetch else { return }
        let mine = generation
        moreState = .loading
        do {
            let page = try await fetch(cursor)
            guard mine == generation else { return }
            items = Self.merge(items, page.items)
            nextCursor = page.nextCursor
            pagesLoaded += 1
            moreState = .idle
        } catch {
            guard mine == generation else { return }
            moreState = .failed(Self.message(error))
        }
    }

    /// Re-reads every page loaded so far without clearing the rows (after a lock or unlock). On a
    /// failure the old rows stay.
    public func refresh() async {
        guard let fetch, state == .loaded else { return }
        generation += 1
        let mine = generation
        let wanted = max(pagesLoaded, 1)
        do {
            var fresh: [Item] = []
            var cursor: String?
            var count = 0
            repeat {
                let page = try await fetch(cursor)
                fresh = Self.merge(fresh, page.items)
                cursor = page.nextCursor
                count += 1
            } while cursor != nil && count < wanted
            guard mine == generation else { return }
            items = fresh; nextCursor = cursor; pagesLoaded = count
            moreState = .idle
        } catch {
            guard mine == generation else { return }
            // Keep what is on screen; the next explicit load shows the error.
        }
    }

    private static func merge(_ current: [Item], _ more: [Item]) -> [Item] {
        var seen = Set(current.map(\.id))
        var result = current
        for item in more where seen.insert(item.id).inserted { result.append(item) }
        return result
    }

    private static func message(_ error: any Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}

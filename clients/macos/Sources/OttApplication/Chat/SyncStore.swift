import Foundation
import Observation
import OttDomain

/// What a sync run brought, for whoever holds messages in memory.
public enum SyncUpdate: Sendable, Equatable {
    /// Changed or new messages of one conversation, ready for `MessageMerge.merge` (a changed
    /// message replaces its copy by `id`).
    case messages(conversationId: String, [ChatMessage])
    /// The server's current conversation list.
    case conversations([ConversationDto])
    /// Conversations the user is no longer in; their messages are gone from the cache.
    case dropped([String])
}

public enum SyncStatus: Sendable, Equatable {
    case idle
    case syncing
    /// The last run failed; the cursor stayed where it was and the next trigger retries.
    case failed(String)
}

/// Delta sync (FR-9.3, D-19, D-119), the I/O half; the rules are `SyncRules`. Runs after a restore,
/// on socket reconnect and on app activation (the composition root wires the triggers).
///
/// **The cursor** moves only from a page's `nextSince`, never from a `seq` seen on the socket or a
/// history page: those say a message arrived, nothing about a *change* (a retraction, a reaction)
/// with a lower mark that has not reached the client. It is saved after the page's messages are,
/// so it never runs ahead of the cache.
///
/// **The first sync on a device** (no saved cursor) starts at the highest `seq` the cache holds. A
/// cache that holds nothing does nothing: syncing from 0 would page through the whole history.
///
/// Never two runs at once: a request while one is running is remembered and runs once more when
/// it finishes.
@MainActor
@Observable
public final class SyncStore {
    public private(set) var status: SyncStatus = .idle

    public static let defaultPageSize = 100

    @ObservationIgnored private let chat: any ChatAPIPort
    @ObservationIgnored private let cache: any CachePort
    @ObservationIgnored private let pageSize: Int
    @ObservationIgnored private var handlers: [(token: HandlerToken, call: @MainActor (SyncUpdate) -> Void)] = []
    @ObservationIgnored private var nextHandlerId = 0
    @ObservationIgnored private var current: Task<Void, Never>?
    @ObservationIgnored private var again = false
    /// Bumped by `stop`. A run from an older generation writes nothing more (sign-out: a late page
    /// must not land in the next user's cache).
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var stopped = false

    public init(chat: any ChatAPIPort, cache: any CachePort, pageSize: Int = SyncStore.defaultPageSize) {
        self.chat = chat; self.cache = cache; self.pageSize = pageSize
    }

    @discardableResult
    public func addUpdateHandler(_ handler: @escaping @MainActor (SyncUpdate) -> Void) -> HandlerToken {
        nextHandlerId += 1
        let token = HandlerToken(id: nextHandlerId)
        handlers.append((token, handler))
        return token
    }

    public func removeUpdateHandler(_ token: HandlerToken) {
        handlers.removeAll { $0.token == token }
    }

    /// Allows runs again (a user signed in).
    public func start() {
        stopped = false
    }

    /// No further runs start and one in flight writes nothing more.
    public func stop() {
        stopped = true
        generation += 1
        again = false
        current = nil
    }

    /// Asks for a sync. Resolves once the running sync, and the one rerun it may have queued, are done.
    public func request() async {
        guard !stopped else { return }
        if let running = current {
            again = true
            await running.value
            return
        }
        let task = Task { await self.cycle() }
        current = task
        await task.value
    }

    private func cycle() async {
        let mine = generation
        repeat {
            again = false
            status = .syncing
            do {
                try await syncOnce(generation: mine)
                if mine == generation { status = .idle }
            } catch is CancellationError {
                break
            } catch {
                if mine == generation { status = .failed(String(describing: error)) }
            }
        } while again && !stopped && mine == generation
        if mine == generation { current = nil }
    }

    private func syncOnce(generation mine: Int) async throws {
        func alive() -> Bool { mine == generation && !stopped }

        let saved = try await cache.syncCursor()
        let seeded = saved == nil ? SyncRules.seedCursor(highestSeq: try await cache.highestSeq()) : nil
        guard alive(), var since = saved ?? seeded else { return }

        while true {
            let page = try await chat.sync(since: since, limit: pageSize)
            guard alive() else { return }

            let updates = SyncRules.foldSyncPage(page)
            for conversationId in updates.keys.sorted() {
                let messages = updates[conversationId] ?? []
                try await cache.saveMessages(conversationId: conversationId, messages.compactMap(\.sentMessage))
                guard alive() else { return }
                emit(.messages(conversationId: conversationId, messages))
            }

            // Saved only after this page's messages are.
            try await cache.saveSyncCursor(page.nextSince)
            guard SyncRules.shouldFetchNextPage(since: since, page: page) else { break }
            since = page.nextSince
        }

        try await dropConversationsNoLongerListed(alive: alive)
    }

    /// Removed from a group, or left, while away: the list is refreshed once and whatever the
    /// cache holds for a conversation missing from it goes.
    private func dropConversationsNoLongerListed(alive: () -> Bool) async throws {
        let listed = try await chat.conversations()
        guard alive() else { return }
        try await cache.replaceConversations(listed)
        guard alive() else { return }
        emit(.conversations(listed))

        let held = try await cache.heldConversationIds()
        let dropped = SyncRules.conversationsToDrop(held: held, listed: listed)
        guard !dropped.isEmpty, alive() else { return }
        for id in dropped { try await cache.dropConversation(id: id) }
        emit(.dropped(dropped))
    }

    func emit(_ update: SyncUpdate) {
        for handler in handlers { handler.call(update) }
    }
}

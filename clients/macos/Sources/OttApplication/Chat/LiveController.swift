import Foundation
import Observation
import OttDomain

/// Ties one signed-in session to the socket, the sync and the cache. The composition root builds
/// one and calls `bind(to:)`; after that sign-in, restore and sign-out need no further calls.
///
/// - A user appears (sign-in or restore): open that user's cache, start the socket, sync.
/// - The socket reopens after a drop, or the app activates: sync.
/// - A `message` frame arrives: write it through to the cache.
/// - Sign-out: `signOut()` (registered as a `SessionStore` sign-out hook) stops everything and
///   deletes the user's cache file before the session reports `signedOut`.
///
/// The views read through the stores (`SocketStore.state`, `SyncStore.status`) and the handlers
/// they add (`SocketStore.addEventHandler`, `SyncStore.addUpdateHandler`).
@MainActor
public final class LiveController {
    public let socket: SocketStore
    public let sync: SyncStore
    private let cache: any CachePort

    public private(set) var activeUserId: String?
    private var session: SessionStore?
    private var generation = 0

    public init(socket: SocketStore, sync: SyncStore, cache: any CachePort) {
        self.socket = socket; self.sync = sync; self.cache = cache
        socket.addEventHandler { [weak self] event in self?.handle(event) }
    }

    // MARK: - Session

    /// Follows `session.state`: when a user appears, `begin`. The way out is `signOut()`, which the
    /// composition root registers as a sign-out hook (`SessionStore` runs the hooks for a sign-out
    /// and for a lost session alike).
    public func bind(to session: SessionStore) {
        self.session = session
        observe()
    }

    private func observe() {
        guard let session else { return }
        let userId = withObservationTracking {
            session.state.user?.id
        } onChange: { [weak self] in
            Task { @MainActor in self?.observe() }
        }
        if let userId, userId != activeUserId {
            Task { await begin(userId: userId) }
        }
    }

    /// Opens the user's cache, starts the socket and runs a first sync. Idempotent per user.
    public func begin(userId: String) async {
        guard activeUserId != userId else { return }
        activeUserId = userId
        generation += 1
        let mine = generation
        do { try await cache.open(userId: userId) } catch {
            // No cache: the app still works online. Sync needs the cache, so it stays stopped.
            if mine == generation { socket.start() }
            return
        }
        guard mine == generation else { return }
        sync.start()
        socket.start()
        await sync.request()
    }

    /// The sign-out hook: stop the socket and the sync, then delete the cache file.
    public func signOut() async {
        let userId = activeUserId
        activeUserId = nil
        generation += 1
        sync.stop()
        await socket.stop()
        await cache.close()
        if let userId { try? await cache.wipe(userId: userId) }
    }

    // MARK: - For the views (M3)

    // Every call names the user it is for. A store of the previous account can still be awaiting the
    // network when the next one signs in; its answer must not reach (or read) the new user's cache.

    /// What the cache holds, to paint before the network answers.
    public func cachedConversations(for userId: String) async -> [ConversationDto] {
        guard activeUserId == userId else { return [] }
        return (try? await cache.conversations()) ?? []
    }

    /// Oldest first.
    public func cachedMessages(conversationId: String, for userId: String) async -> [MessageDto] {
        guard activeUserId == userId else { return [] }
        return (try? await cache.messages(conversationId: conversationId)) ?? []
    }

    /// Write-through after the views load the list from the API. Best effort.
    public func remember(conversations: [ConversationDto], for userId: String) async {
        guard activeUserId == userId else { return }
        try? await cache.replaceConversations(conversations)
    }

    /// Write-through after the views load a history page, or after an acknowledged send. Best effort.
    public func remember(messages: [MessageDto], conversationId: String, for userId: String) async {
        guard activeUserId == userId else { return }
        try? await cache.saveMessages(conversationId: conversationId, messages)
    }

    // MARK: - Internals

    private func handle(_ event: SocketEvent) {
        switch event {
        case let .frame(.message(message)):
            let mine = generation
            Task { if mine == generation { try? await cache.saveMessages(conversationId: message.conversationId, [message]) } }
        case .frame:
            break
        case let .opened(isReconnect):
            if isReconnect { Task { await sync.request() } }
        case .activated:
            Task { await sync.request() }
        }
    }
}

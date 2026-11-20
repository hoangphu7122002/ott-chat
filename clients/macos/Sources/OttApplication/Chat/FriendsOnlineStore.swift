import Foundation
import Observation
import OttDomain
import OttKernel

/// One friend who is online, for the sidebar's *Online* section.
public struct OnlineFriend: Identifiable, Sendable, Equatable {
    public let id: String
    public let displayName: String
    public init(id: String, displayName: String) { self.id = id; self.displayName = displayName }
}

/// Friends online (FR-3.10, D-181): the initial list by pull (`GET /presence/friends`), then kept
/// current by the `presence` frame on the socket, with a 60-second re-pull as the safety net
/// (`$disconnect` can lag after an app is killed, and a push can be missed).
///
/// - **Only friends, and only people the caller may see.** The list is the server's answer; a
///   friend who is hidden, blocked or offline is simply absent, and this store does not try to tell
///   them apart. Names come from the contacts list (`GET /contacts`), read in the same refresh, so a
///   friend added a minute ago has a name by the next pull.
/// - **A frame sets a state.** Online adds the person, offline removes them, and the same frame
///   twice changes nothing. A frame that arrives before the first pull is dropped: the pull will
///   include that person, and inventing a list from one frame would show everyone else offline.
/// - **The timer is paused while the app is inactive** (`isActive`, the socket store's own flag):
///   a Mac that is not being looked at asks for nothing, and *activation* pulls at once.
/// - **A reconnect pulls again**: frames sent while the socket was down are gone.
/// - A failed refresh keeps the last list; one request that did not land must not flip everyone
///   offline.
///
/// One per signed-in user; `reset` on sign-out so the next account never sees this one's friends.
@MainActor
@Observable
public final class FriendsOnlineStore {
    public enum LoadState: Sendable, Equatable { case idle, loading, loaded, failed }

    public private(set) var state: LoadState = .idle
    /// Online friends by name, A to Z (accents and case ignored).
    public private(set) var friends: [OnlineFriend] = []

    public static let refreshInterval: Duration = .seconds(60)

    @ObservationIgnored private let chat: any ChatAPIPort
    @ObservationIgnored private let people: any PeopleAPIPort
    @ObservationIgnored private let sleeper: any Sleeper
    @ObservationIgnored private let interval: Duration
    /// Whether the app is the active one. Defaults to "yes" for a store with no socket (previews, tests).
    @ObservationIgnored private let isActive: @MainActor () -> Bool

    @ObservationIgnored private var online: Set<String> = []
    @ObservationIgnored private var names: [String: String] = [:]
    @ObservationIgnored private var timer: Task<Void, Never>?
    @ObservationIgnored private var subscription: (socket: SocketStore, token: HandlerToken)?
    /// Bumped by `reset`: a refresh that finishes after it writes nothing (sign-out).
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var refreshing = false

    public init(
        chat: any ChatAPIPort, people: any PeopleAPIPort,
        sleeper: any Sleeper = SystemSleeper(), interval: Duration = FriendsOnlineStore.refreshInterval,
        isActive: @escaping @MainActor () -> Bool = { true }
    ) {
        self.chat = chat; self.people = people; self.sleeper = sleeper; self.interval = interval
        self.isActive = isActive
    }

    // MARK: - Lifecycle

    /// Listens to the socket (frames, reconnects, activation) until `reset`. Replaces an earlier subscription.
    public func attach(to socket: SocketStore) {
        detach()
        subscription = (socket, socket.addEventHandler { [weak self] event in self?.handle(event) })
    }

    private func detach() {
        guard let subscription else { return }
        subscription.socket.removeEventHandler(subscription.token)
        self.subscription = nil
    }

    /// Pulls now and then every minute while the app is active. Idempotent.
    public func start() {
        guard timer == nil else { return }
        timer = Task { [weak self] in
            await self?.refresh()
            while !Task.isCancelled {
                guard let self else { return }
                do { try await self.sleeper.sleep(for: self.interval) } catch { return }
                // Paused while inactive: skip the pull; activation pulls at once.
                if self.isActive() { await self.refresh() }
            }
        }
    }

    /// Stops the timer. The last list stays.
    public func stop() {
        timer?.cancel(); timer = nil
    }

    /// Sign-out: nothing of this user's friends survives.
    public func reset() {
        stop(); detach()
        generation += 1
        online = []; names = [:]; friends = []; state = .idle
    }

    // MARK: - Pull

    /// `GET /presence/friends` and `GET /contacts`. Never two at once; a failure keeps what is shown.
    public func refresh() async {
        guard !refreshing else { return }
        refreshing = true
        let mine = generation
        if state == .idle { state = .loading }
        defer { refreshing = false }

        async let contacts = try? people.contacts()
        let pulled = try? await chat.friendsOnline()
        let contactList = await contacts
        guard mine == generation else { return }

        if let contactList {
            names = Dictionary(contactList.compactMap { contact in contact.displayName.map { (contact.contactId, $0) } },
                               uniquingKeysWith: { first, _ in first })
        }
        guard let pulled else {
            // The first pull failing leaves `failed`; a later one failing keeps the list and `loaded`.
            if state != .loaded { state = .failed }
            return
        }
        online = Set(pulled.online)
        state = .loaded
        rebuild()
    }

    // MARK: - Push

    func handle(_ event: SocketEvent) {
        switch event {
        case let .frame(.presence(userId, isOnline)):
            apply(userId: userId, online: isOnline)
        case .opened(let isReconnect) where isReconnect:
            Task { await refresh() }
        case .activated:
            Task { await refresh() }
        default:
            break
        }
    }

    /// One `presence` frame. A state, so idempotent; dropped before the first pull.
    func apply(userId: String, online isOnline: Bool) {
        guard state == .loaded else { return }
        let changed = isOnline ? online.insert(userId).inserted : online.remove(userId) != nil
        if changed { rebuild() }
    }

    private func rebuild() {
        friends = online
            .map { OnlineFriend(id: $0, displayName: names[$0] ?? "Unknown") }
            .sorted { lhs, rhs in
                let order = lhs.displayName.compare(rhs.displayName, options: [.caseInsensitive, .diacriticInsensitive])
                return order == .orderedSame ? lhs.id < rhs.id : order == .orderedAscending
            }
    }
}

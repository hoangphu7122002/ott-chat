import Foundation
import Observation
import OttDomain
import OttKernel

/// The chat feature's root store: the conversation list, the selection and one `ThreadStore`
/// per opened conversation. Views talk to this and to nothing below it.
///
/// ## Live sources
/// `ingest(from:)` subscribes to a `LiveController`: socket frames and sync updates then reach the
/// same `ingest` / `ingestReactions` doors REST uses, the first paint comes from the cache and
/// REST loads are written back to it. Without a controller (previews, tests) REST is the only source.
///
/// ## Hooks for the shell (set by the composition root)
/// - `onListChanged`: the conversation list changed (Dock badge)
/// - `onIncomingMessage`: a live message from somebody else arrived over the socket (banner)
/// - `onConversationRead`: a conversation was opened or read (remove its banners)
/// - `onSelectionChanged`: the selection moved (shared with `NavigationStore`)
@MainActor
@Observable
public final class ChatStore {
    public let list: ConversationListStore
    public private(set) var selectedId: String?
    public let myUserId: String

    @ObservationIgnored public var onListChanged: (@MainActor ([ConversationDto]) -> Void)? {
        didSet { list.onChange = onListChanged }
    }
    @ObservationIgnored public var onIncomingMessage: (@MainActor (MessageDto) -> Void)?
    @ObservationIgnored public var onConversationRead: (@MainActor (String) -> Void)?
    @ObservationIgnored public var onSelectionChanged: (@MainActor (String?) -> Void)?

    @ObservationIgnored private let chat: any ChatAPIPort
    @ObservationIgnored private let live: LiveController?
    @ObservationIgnored private let time: any TimeSource
    @ObservationIgnored private let polls: (any PollAPIPort)?
    /// One cache of link cards for every thread of this user.
    public let linkPreviews: LinkPreviewStore?
    @ObservationIgnored private var threads: [String: ThreadStore] = [:]
    /// The live handlers `ingest(from:)` added; `reset` removes them so a signed-out store goes quiet.
    @ObservationIgnored private var liveSubscription: (live: LiveController, socket: HandlerToken, sync: HandlerToken)?

    public init(chat: any ChatAPIPort, myUserId: String, live: LiveController? = nil, time: any TimeSource = SystemTimeSource(),
                polls: (any PollAPIPort)? = nil, linkPreviews: LinkPreviewStore? = nil) {
        self.chat = chat; self.myUserId = myUserId; self.live = live; self.time = time
        self.polls = polls; self.linkPreviews = linkPreviews
        list = ConversationListStore(chat: chat)
    }

    /// The person can see the conversation: it is selected and the app is the active one.
    private func isReading(_ conversationId: String) -> Bool {
        selectedId == conversationId && (live?.socket.isActive ?? true)
    }

    public var selectedThread: ThreadStore? { selectedId.map(thread(for:)) }
    public var selectedConversation: ConversationDto? { selectedId.flatMap { list.conversation(id: $0) } }

    public func thread(for conversationId: String) -> ThreadStore {
        if let existing = threads[conversationId] { return existing }
        let store = ThreadStore(conversationId: conversationId, myUserId: myUserId, chat: chat, live: live, time: time, polls: polls, linkPreviews: linkPreviews)
        store.connect(
            onActivity: { [weak self] message, unread in self?.list.apply(message, countsAsUnread: unread) },
            onRead: { [weak self] id in
                self?.list.markRead(conversationId: id)
                self?.onConversationRead?(id)
            },
            isReading: { [weak self] in self?.isReading(conversationId) ?? false }
        )
        threads[conversationId] = store
        return store
    }

    /// Selects a conversation and loads it the first time.
    public func select(_ conversationId: String?) async {
        let changed = selectedId != conversationId
        selectedId = conversationId
        if changed { onSelectionChanged?(conversationId) }
        guard let conversationId else { return }
        // FR-2.11: opening a conversation marked unread by hand clears the flag.
        if list.conversation(id: conversationId)?.markedUnreadAt != nil {
            await list.setMarkedUnread(conversationId, false)
        }
        let store = thread(for: conversationId)
        if store.load != .loaded || store.isStale {
            await store.open()
        } else if isReading(conversationId) {
            list.markRead(conversationId: conversationId)
            onConversationRead?(conversationId)
        }
    }

    /// The shared-media panel of one conversation (FR-5.15): Photos/Videos, Files, Links.
    public func sharedMedia(for conversationId: String) -> SharedMediaStore {
        SharedMediaStore(conversationId: conversationId, chat: chat)
    }

    /// Paints the list from the cache, then loads it and writes it back.
    public func start() async {
        if let live { list.seed(await live.cachedConversations(for: myUserId)) }
        await reloadList()
    }

    public func reloadList() async {
        await list.load()
        if let live, list.state == .loaded { await live.remember(conversations: list.conversations, for: myUserId) }
    }

    // MARK: Live

    /// Subscribes to the socket and the sync until `reset`. Replaces an earlier subscription.
    public func ingest(from live: LiveController) {
        unsubscribe()
        liveSubscription = (
            live,
            live.socket.addEventHandler { [weak self] event in self?.handle(event) },
            live.sync.addUpdateHandler { [weak self] update in self?.handle(update) }
        )
    }

    private func unsubscribe() {
        guard let subscription = liveSubscription else { return }
        subscription.live.socket.removeEventHandler(subscription.socket)
        subscription.live.sync.removeUpdateHandler(subscription.sync)
        liveSubscription = nil
    }

    private func handle(_ event: SocketEvent) {
        switch event {
        case let .frame(.message(message)):
            if list.conversation(id: message.conversationId) == nil { Task { await reloadList() } }
            ingest([message])
            if message.senderId != myUserId { onIncomingMessage?(message) }
        case let .frame(.reaction(conversationId, messageId, reactions)):
            ingestReactions(messageId: messageId, conversationId: conversationId, reactions: reactions)
        case let .frame(.poll(conversationId, messageId, poll)):
            threads[conversationId]?.ingestPoll(messageId: messageId, poll: poll)
        case let .frame(.read(conversationId, userId, _)):
            if userId != myUserId, let thread = threads[conversationId] { Task { await thread.reloadMembers() } }
        case .frame:
            break
        case let .opened(isReconnect):
            if isReconnect {
                Task { await reloadList() }
                // The thread on screen was painted from the cache when the network failed: try again.
                if let thread = selectedThread, thread.isStale { Task { await thread.open() } }
            }
        case .activated:
            // Whatever arrived while the app was inactive is seen now.
            if let selectedId, let thread = threads[selectedId] {
                Task { await thread.markReadIfReading() }
            }
        }
    }

    private func handle(_ update: SyncUpdate) {
        switch update {
        case let .messages(conversationId, messages):
            threads[conversationId]?.ingest(messages.compactMap(\.sentMessage))
        case let .conversations(conversations):
            list.replace(conversations)
        case let .dropped(ids):
            list.remove(ids: ids)
            for id in ids { threads[id] = nil }
            if let selectedId, ids.contains(selectedId) { self.selectedId = nil; onSelectionChanged?(nil) }
        }
    }

    // MARK: Ingest

    public func ingest(_ messages: [MessageDto]) {
        for message in messages {
            let open = isReading(message.conversationId)
            if let store = threads[message.conversationId] { store.ingest([message]) }
            let mine = message.senderId == myUserId
            list.apply(message, countsAsUnread: !mine && !open)
        }
    }

    public func ingestReactions(messageId: String, conversationId: String, reactions: [ReactionSummaryDto]) {
        threads[conversationId]?.ingestReactions(messageId: messageId, reactions: reactions)
    }

    /// Forget everything: runs on sign-out so the next account never sees this one's chats.
    public func reset() {
        unsubscribe()
        selectedId = nil; threads = [:]; list.reset(); linkPreviews?.reset()
        onSelectionChanged?(nil)
    }
}

import Foundation
import Observation
import OttDomain
import OttKernel

/// The chat feature's root store: the conversation list, the selection and one `ThreadStore`
/// per opened conversation. Views talk to this and to nothing below it.
///
/// ## M2 HOOK: where SyncStore and SocketStore plug in
/// Live sources call exactly these, from the main actor, and the UI updates itself:
/// - `ingest(_ messages: [MessageDto])`  new or changed messages (socket frame, `/sync` page)
/// - `ingestReactions(messageId:conversationId:reactions:)`  a reaction frame
/// - `reloadList()`  after a reconnect or a sync that touched conversations
/// REST is the only source wired today (open, page older, send).
@MainActor
@Observable
public final class ChatStore {
    public let list: ConversationListStore
    public private(set) var selectedId: String?
    public let myUserId: String

    @ObservationIgnored private let chat: any ChatAPIPort
    @ObservationIgnored private let time: any TimeSource
    @ObservationIgnored private var threads: [String: ThreadStore] = [:]

    public init(chat: any ChatAPIPort, myUserId: String, time: any TimeSource = SystemTimeSource()) {
        self.chat = chat; self.myUserId = myUserId; self.time = time
        list = ConversationListStore(chat: chat)
    }

    public var selectedThread: ThreadStore? { selectedId.map(thread(for:)) }
    public var selectedConversation: ConversationDto? { selectedId.flatMap { list.conversation(id: $0) } }

    public func thread(for conversationId: String) -> ThreadStore {
        if let existing = threads[conversationId] { return existing }
        let store = ThreadStore(conversationId: conversationId, myUserId: myUserId, chat: chat, time: time)
        store.connect(
            onActivity: { [weak self] message, unread in self?.list.apply(message, countsAsUnread: unread) },
            onRead: { [weak self] id in self?.list.markRead(conversationId: id) }
        )
        threads[conversationId] = store
        return store
    }

    /// Selects a conversation and loads it the first time.
    public func select(_ conversationId: String?) async {
        selectedId = conversationId
        guard let conversationId else { return }
        let store = thread(for: conversationId)
        if store.load != .loaded { await store.open() } else { list.markRead(conversationId: conversationId) }
    }

    public func start() async { await list.load() }
    public func reloadList() async { await list.load() }

    // MARK: M2 hook

    public func ingest(_ messages: [MessageDto]) {
        for message in messages {
            let open = message.conversationId == selectedId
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
        selectedId = nil; threads = [:]; list.reset()
    }
}

import Foundation
import Observation
import OttDomain

/// The sidebar: conversations from `GET /conversations`, with search (L10: one explicit enum).
@MainActor
@Observable
public final class ConversationListStore {
    public enum State: Equatable, Sendable {
        case idle
        case loading
        case loaded
        case failed(String)
    }

    public private(set) var state: State = .idle
    public private(set) var conversations: [ConversationDto] = []
    public var query: String = ""

    @ObservationIgnored private let chat: any ChatAPIPort
    /// Told after every change to `conversations` (the Dock badge follows the unread total).
    @ObservationIgnored public var onChange: (@MainActor ([ConversationDto]) -> Void)?

    public init(chat: any ChatAPIPort) { self.chat = chat }

    /// The rows to draw: search applied, newest activity first.
    public var visible: [ConversationDto] {
        ConversationDisplay.sorted(conversations).filter { ConversationDisplay.matches($0, query: query) }
    }

    public var isSearching: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }
    public var unreadTotal: Int { conversations.reduce(0) { $0 + $1.unreadCount } }

    public func conversation(id: String) -> ConversationDto? { conversations.first { $0.id == id } }

    /// First load shows the spinner; a reload keeps the rows on screen.
    public func load() async {
        if conversations.isEmpty { state = .loading }
        do {
            conversations = try await chat.conversations()
            state = .loaded
            changed()
        } catch {
            if Task.isCancelled { return }
            if conversations.isEmpty { state = .failed(Self.message(error)) } else { state = .loaded }
        }
    }

    /// Paints rows held locally (the cache) before the network answers. Never overwrites rows already shown.
    public func seed(_ cached: [ConversationDto]) {
        guard conversations.isEmpty, !cached.isEmpty else { return }
        conversations = cached
        state = .loaded
        changed()
    }

    /// The server's current list from a sync run.
    public func replace(_ list: [ConversationDto]) {
        conversations = list
        if state != .loaded { state = .loaded }
        changed()
    }

    /// Conversations the user is no longer in.
    public func remove(ids: [String]) {
        let gone = Set(ids)
        guard conversations.contains(where: { gone.contains($0.id) }) else { return }
        conversations.removeAll { gone.contains($0.id) }
        changed()
    }

    private func changed() { onChange?(conversations) }

    /// Updates one row from a message that just arrived or was sent, without a refetch.
    /// `unread` is true when somebody else wrote it in a thread that is not open.
    public func apply(_ message: MessageDto, countsAsUnread: Bool) {
        guard let index = conversations.firstIndex(where: { $0.id == message.conversationId }) else { return }
        let c = conversations[index]
        if let last = c.lastMessageAt, last > message.createdAt { return }
        conversations[index] = ConversationDto(
            id: c.id, kind: c.kind, name: c.name, avatarUrl: c.avatarUrl, ownerId: c.ownerId, createdAt: c.createdAt,
            lastMessageAt: message.createdAt, lastMessagePreview: message.isRetracted ? "Message retracted" : Self.previewText(message),
            lastMessageSenderId: message.senderId, lastMessageSenderDisplayName: message.senderDisplayName,
            lastMessageSystem: message.system, lastMessageSystemPeople: message.systemPeople,
            unreadCount: countsAsUnread ? c.unreadCount + 1 : c.unreadCount,
            peerUserId: c.peerUserId, peerDisplayName: c.peerDisplayName, peerAvatarUrl: c.peerAvatarUrl
        )
        changed()
    }

    public func markRead(conversationId: String) {
        guard let index = conversations.firstIndex(where: { $0.id == conversationId }), conversations[index].unreadCount > 0 else { return }
        let c = conversations[index]
        conversations[index] = ConversationDto(
            id: c.id, kind: c.kind, name: c.name, avatarUrl: c.avatarUrl, ownerId: c.ownerId, createdAt: c.createdAt,
            lastMessageAt: c.lastMessageAt, lastMessagePreview: c.lastMessagePreview,
            lastMessageSenderId: c.lastMessageSenderId, lastMessageSenderDisplayName: c.lastMessageSenderDisplayName,
            lastMessageSystem: c.lastMessageSystem, lastMessageSystemPeople: c.lastMessageSystemPeople,
            unreadCount: 0, peerUserId: c.peerUserId, peerDisplayName: c.peerDisplayName, peerAvatarUrl: c.peerAvatarUrl
        )
        changed()
    }

    public func reset() {
        state = .idle; conversations = []; query = ""
        changed()
    }

    static func message(_ error: any Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }

    /// A poll shows its question (the body); a kind this client does not know shows a neutral line.
    static func previewText(_ message: MessageDto) -> String {
        if case .unknown = message.kind, message.body.isEmpty { return "Unsupported message" }
        return message.body
    }
}

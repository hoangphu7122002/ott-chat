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
        } catch {
            if Task.isCancelled { return }
            if conversations.isEmpty { state = .failed(Self.message(error)) } else { state = .loaded }
        }
    }

    /// Updates one row from a message that just arrived or was sent, without a refetch.
    /// `unread` is true when somebody else wrote it in a thread that is not open.
    public func apply(_ message: MessageDto, countsAsUnread: Bool) {
        guard let index = conversations.firstIndex(where: { $0.id == message.conversationId }) else { return }
        let c = conversations[index]
        if let last = c.lastMessageAt, last > message.createdAt { return }
        conversations[index] = ConversationDto(
            id: c.id, kind: c.kind, name: c.name, avatarUrl: c.avatarUrl, ownerId: c.ownerId, createdAt: c.createdAt,
            lastMessageAt: message.createdAt, lastMessagePreview: message.isRetracted ? "Message retracted" : message.body,
            lastMessageSenderId: message.senderId, lastMessageSenderDisplayName: message.senderDisplayName,
            lastMessageSystem: message.system, lastMessageSystemPeople: message.systemPeople,
            unreadCount: countsAsUnread ? c.unreadCount + 1 : c.unreadCount,
            peerUserId: c.peerUserId, peerDisplayName: c.peerDisplayName, peerAvatarUrl: c.peerAvatarUrl
        )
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
    }

    public func reset() {
        state = .idle; conversations = []; query = ""
    }

    static func message(_ error: any Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}

import Foundation
import OttDomain

/// The local cache (D-119 idea): conversations, the newest messages of each, and the sync cursor.
/// One store per signed-in user. It is a cache, never the system of record: losing it costs a
/// refetch, keeping it past sign-out leaks one person's chats to the next.
public protocol CachePort: Sendable {
    /// Opens (creating when new) the store of `userId`, closing any other one first.
    func open(userId: String) async throws
    /// Closes the open store. The data stays on disk.
    func close() async
    /// Closes and deletes the store of `userId` from disk, open or not. Idempotent.
    func wipe(userId: String) async throws

    /// Conversations in the order they were saved (newest activity first, as the server lists them).
    func conversations() async throws -> [ConversationDto]
    /// Replaces the saved list.
    func replaceConversations(_ conversations: [ConversationDto]) async throws

    /// Messages of one conversation, oldest first.
    func messages(conversationId: String) async throws -> [MessageDto]
    /// Upserts by message `id` (a changed message replaces its copy), then keeps only the newest
    /// `CacheLimits.messagesPerConversation` by `seq`.
    func saveMessages(conversationId: String, _ messages: [MessageDto]) async throws
    /// Removes a conversation and its messages.
    func dropConversation(id: String) async throws
    /// Every conversation id the cache holds anything for (listed, or with messages).
    func heldConversationIds() async throws -> [String]
    /// The highest `seq` held across every conversation; nil when there are no messages.
    func highestSeq() async throws -> Int?

    /// The `nextSince` of the last page that was fully stored. Nil on a fresh store.
    func syncCursor() async throws -> Int?
    func saveSyncCursor(_ cursor: Int) async throws
}

public enum CacheLimits {
    /// Messages kept per conversation.
    public static let messagesPerConversation = 200
}

public enum CacheError: Error, Sendable, Equatable {
    /// A call before `open`, or after `close` / `wipe`.
    case notOpen
    /// A user id that cannot name a file (empty, or path characters).
    case invalidUserId
    case storage(String)
}

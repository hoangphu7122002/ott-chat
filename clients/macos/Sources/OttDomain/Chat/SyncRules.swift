import Foundation

/// The pure half of delta sync (FR-9.3, D-19, D-119). A port of
/// `clients/web/src/modules/chat/model/sync.ts`; the I/O half is `SyncStore`.
public enum SyncRules {
    /// Folds one `GET /sync` page into per-conversation updates, each ready for `MessageMerge`. A
    /// changed message (retracted, reactions changed) comes back whole, so it replaces its copy by
    /// `id`. Going through `merge` here too means a page that names the same message twice keeps
    /// only the later one: items are oldest change first.
    public static func foldSyncPage(_ page: SyncPageDto) -> [String: [ChatMessage]] {
        var byConversation: [String: [ChatMessage]] = [:]
        for item in page.items {
            byConversation[item.conversationId] = MessageMerge.merge(byConversation[item.conversationId] ?? [], [ChatMessage(sent: item)])
        }
        return byConversation
    }

    /// Where the first sync of a device starts when no `nextSince` was ever saved: the highest
    /// `seq` held. `seq` is one counter across every conversation (D-48). Nil, never 0, when
    /// nothing is held: syncing from 0 is the full refetch D-119 exists to avoid.
    public static func seedCursor(_ messageLists: [[ChatMessage]]) -> Int? {
        seedCursor(highestSeq: messageLists.reduce(0) { max($0, MessageMerge.highestKnownSeq($1)) })
    }

    /// Same rule, for a caller that already knows the highest held `seq` (the SQLite cache does).
    public static func seedCursor(highestSeq: Int?) -> Int? {
        guard let highestSeq, highestSeq > 0 else { return nil }
        return highestSeq
    }

    /// Whether to ask for another page. `hasMore` alone would spin forever on a server that said
    /// `hasMore` without moving `nextSince`; the cursor must move forward.
    public static func shouldFetchNextPage(since: Int, page: SyncPageDto) -> Bool {
        page.hasMore && page.nextSince > since
    }

    /// Conversations the client holds something for that the server's list no longer has (removed
    /// from a group, or left, while away). Their messages must not outlive the membership.
    public static func conversationsToDrop(held: [String], listed: [ConversationDto]) -> [String] {
        let listedIds = Set(listed.map(\.id))
        var seen = Set<String>()
        return held.filter { seen.insert($0).inserted && !listedIds.contains($0) }
    }
}

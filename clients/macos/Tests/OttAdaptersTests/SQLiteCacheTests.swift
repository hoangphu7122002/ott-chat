import Foundation
import Testing
@testable import OttAdapters
import OttApplication
import OttDomain

/// The real SQLite adapter against a temp directory. Nothing here touches Application Support.
@Suite final class SQLiteCacheTests {
    private let directory: URL
    private let cache: SQLiteCacheAdapter

    init() {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("ott-cache-\(UUID().uuidString)", isDirectory: true)
        cache = SQLiteCacheAdapter(directory: directory)
    }

    deinit { try? FileManager.default.removeItem(at: directory) }

    private func message(_ id: String, in conversationId: String = "c1", seq: Int, body: String = "hi", retractedAt: String? = nil) -> MessageDto {
        MessageDto(
            id: id, conversationId: conversationId, senderId: "u1", senderDisplayName: "An", kind: .text, body: body,
            clientMsgId: "cm-\(id)", seq: seq, createdAt: "2026-09-28T00:00:00.000Z",
            reactions: [ReactionSummaryDto(code: "like", count: 1, mine: true)], retractedAt: retractedAt
        )
    }

    private func conversation(_ id: String, unread: Int = 0) -> ConversationDto {
        ConversationDto(id: id, kind: .group, name: "Group \(id)", createdAt: "2026-09-28T00:00:00.000Z", lastMessagePreview: "xin chào", unreadCount: unread)
    }

    private func files() -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []).sorted()
    }

    // MARK: round trip

    @Test func conversationsRoundTripInTheOrderSaved() async throws {
        try await cache.open(userId: "user-1")
        let list = [conversation("b", unread: 3), conversation("a"), conversation("c")]
        try await cache.replaceConversations(list)
        #expect(try await cache.conversations() == list)

        try await cache.replaceConversations([conversation("z")])
        #expect(try await cache.conversations().map(\.id) == ["z"])
    }

    @Test func messagesRoundTripOldestFirstWithEveryFieldIntact() async throws {
        try await cache.open(userId: "user-1")
        let later = message("m2", seq: 20)
        let earlier = message("m1", seq: 10)
        try await cache.saveMessages(conversationId: "c1", [later, earlier])
        #expect(try await cache.messages(conversationId: "c1") == [earlier, later])
        #expect(try await cache.messages(conversationId: "other").isEmpty)
    }

    @Test func savingTheSameIdAgainReplacesItAChangedMessageArrivesWhole() async throws {
        try await cache.open(userId: "user-1")
        try await cache.saveMessages(conversationId: "c1", [message("m1", seq: 1), message("m2", seq: 2)])
        let retracted = message("m1", seq: 1, body: "", retractedAt: "2026-09-28T01:00:00.000Z")
        try await cache.saveMessages(conversationId: "c1", [retracted])
        let stored = try await cache.messages(conversationId: "c1")
        #expect(stored.count == 2)
        #expect(stored.first == retracted)
    }

    @Test func keepsOnlyTheNewest200PerConversation() async throws {
        try await cache.open(userId: "user-1")
        let limit = CacheLimits.messagesPerConversation
        #expect(limit == 200)
        let batch = (1...(limit + 50)).map { message("m\($0)", seq: $0) }
        try await cache.saveMessages(conversationId: "c1", batch)
        try await cache.saveMessages(conversationId: "c2", [message("x1", in: "c2", seq: 1)])

        let kept = try await cache.messages(conversationId: "c1")
        #expect(kept.count == limit)
        #expect(kept.first?.seq == 51)
        #expect(kept.last?.seq == limit + 50)
        #expect(try await cache.messages(conversationId: "c2").count == 1)

        // A later page trims again, and an older message that falls outside the window is not kept.
        try await cache.saveMessages(conversationId: "c1", [message("m251", seq: 251), message("old", seq: 3)])
        let after = try await cache.messages(conversationId: "c1")
        #expect(after.count == limit)
        #expect(after.last?.seq == 251)
        #expect(!after.contains { $0.id == "old" })
    }

    @Test func highestSeqSpansEveryConversation() async throws {
        try await cache.open(userId: "user-1")
        #expect(try await cache.highestSeq() == nil)
        try await cache.saveMessages(conversationId: "c1", [message("m1", seq: 12)])
        try await cache.saveMessages(conversationId: "c2", [message("m2", in: "c2", seq: 40)])
        #expect(try await cache.highestSeq() == 40)
    }

    @Test func syncCursorRoundTrips() async throws {
        try await cache.open(userId: "user-1")
        #expect(try await cache.syncCursor() == nil)
        try await cache.saveSyncCursor(30)
        try await cache.saveSyncCursor(45)
        #expect(try await cache.syncCursor() == 45)
    }

    @Test func dropConversationRemovesItsMessagesAndItsListRow() async throws {
        try await cache.open(userId: "user-1")
        try await cache.replaceConversations([conversation("a"), conversation("b")])
        try await cache.saveMessages(conversationId: "b", [message("m1", in: "b", seq: 1)])
        try await cache.saveMessages(conversationId: "c", [message("m2", in: "c", seq: 2)])
        #expect(Set(try await cache.heldConversationIds()) == ["a", "b", "c"])

        try await cache.dropConversation(id: "b")
        #expect(try await cache.messages(conversationId: "b").isEmpty)
        #expect(Set(try await cache.heldConversationIds()) == ["a", "c"])
    }

    // MARK: persistence and isolation

    @Test func dataSurvivesCloseAndReopenAndAFreshAdapter() async throws {
        try await cache.open(userId: "user-1")
        try await cache.replaceConversations([conversation("a")])
        try await cache.saveMessages(conversationId: "a", [message("m1", in: "a", seq: 5)])
        try await cache.saveSyncCursor(5)
        await cache.close()

        let again = SQLiteCacheAdapter(directory: directory)
        try await again.open(userId: "user-1")
        #expect(try await again.conversations().map(\.id) == ["a"])
        #expect(try await again.messages(conversationId: "a").map(\.id) == ["m1"])
        #expect(try await again.syncCursor() == 5)
    }

    @Test func eachUserHasTheirOwnFileAndSeesNothingOfTheOthers() async throws {
        try await cache.open(userId: "user-1")
        try await cache.saveMessages(conversationId: "c1", [message("m1", seq: 1)])
        try await cache.saveSyncCursor(1)

        try await cache.open(userId: "user-2")
        #expect(try await cache.messages(conversationId: "c1").isEmpty)
        #expect(try await cache.syncCursor() == nil)
        #expect(files().filter { $0.hasSuffix(".sqlite") } == ["user-1.sqlite", "user-2.sqlite"])
    }

    @Test func theFileIsPrivateToTheUser() async throws {
        try await cache.open(userId: "user-1")
        let attributes = try FileManager.default.attributesOfItem(atPath: try #require(cache.fileURL(userId: "user-1")).path)
        #expect((attributes[.posixPermissions] as? Int) == 0o600)
        let dir = try FileManager.default.attributesOfItem(atPath: directory.path)
        #expect((dir[.posixPermissions] as? Int) == 0o700)
    }

    // MARK: wipe

    @Test func wipeDeletesTheUsersFileAndItsWalAndLeavesOthersAlone() async throws {
        try await cache.open(userId: "user-2")
        try await cache.saveMessages(conversationId: "c1", [message("m9", seq: 9)])
        try await cache.open(userId: "user-1")
        try await cache.saveMessages(conversationId: "c1", [message("m1", seq: 1)])
        #expect(files().contains("user-1.sqlite"))

        try await cache.wipe(userId: "user-1")
        #expect(files().filter { $0.hasPrefix("user-1") }.isEmpty)
        #expect(files().contains("user-2.sqlite"))

        // The wiped store is closed...
        await #expect(throws: CacheError.notOpen) { try await self.cache.messages(conversationId: "c1") }

        // ...and a fresh open of the same user starts empty.
        try await cache.open(userId: "user-1")
        #expect(try await cache.messages(conversationId: "c1").isEmpty)
        #expect(try await cache.syncCursor() == nil)
    }

    @Test func wipeWorksWhenTheStoreIsNotOpenAndIsIdempotent() async throws {
        try await cache.open(userId: "user-1")
        try await cache.saveSyncCursor(3)
        await cache.close()
        try await cache.wipe(userId: "user-1")
        try await cache.wipe(userId: "user-1")
        try await cache.wipe(userId: "never-existed")
        #expect(files().filter { $0.hasPrefix("user-1") }.isEmpty)
    }

    // MARK: guards

    @Test func callsBeforeOpenThrowNotOpen() async {
        await #expect(throws: CacheError.notOpen) { try await self.cache.conversations() }
        await #expect(throws: CacheError.notOpen) { try await self.cache.saveSyncCursor(1) }
        await cache.close()
        await #expect(throws: CacheError.notOpen) { try await self.cache.highestSeq() }
    }

    @Test func aUserIdThatCouldEscapeTheDirectoryIsRefused() async {
        for bad in ["", "..", ".", "../x", "a/b", "a\\b", "ü", String(repeating: "a", count: 129)] {
            await #expect(throws: CacheError.invalidUserId, "\(bad)") { try await self.cache.open(userId: bad) }
            await #expect(throws: CacheError.invalidUserId, "\(bad)") { try await self.cache.wipe(userId: bad) }
        }
        #expect(cache.fileURL(userId: "d9e1c5b0-6a1d-4f6e-8c1a-0b2f3a4b5c6d") != nil)
    }

    @Test func aCacheOfAnUnknownSchemaVersionIsRebuiltNotTrusted() async throws {
        try await cache.open(userId: "user-1")
        try await cache.saveSyncCursor(77)
        await cache.close()

        // Another build wrote a different schema version.
        let path = try #require(cache.fileURL(userId: "user-1")).path
        #expect(rewriteUserVersion(path, to: 99))

        try await cache.open(userId: "user-1")
        #expect(try await cache.syncCursor() == nil)
        try await cache.saveSyncCursor(1)
        #expect(try await cache.syncCursor() == 1)
    }
}

import SQLite3

private func rewriteUserVersion(_ path: String, to version: Int) -> Bool {
    var db: OpaquePointer?
    guard sqlite3_open_v2(path, &db, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK else { return false }
    defer { sqlite3_close(db) }
    return sqlite3_exec(db, "PRAGMA user_version = \(version)", nil, nil, nil) == SQLITE_OK
}

import Foundation
import Testing
@testable import OttApplication
import OttDomain
import OttKernel

/// Holds a fake API call open so a test can act in the middle of a sync.
private final class Gate: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<Void, Never>?
    private var opened = false
    private var _waiting = false

    var waiting: Bool { lock.withLock { _waiting } }

    func wait() async {
        await withCheckedContinuation { (next: CheckedContinuation<Void, Never>) in
            let now = lock.withLock { () -> Bool in
                if opened { return true }
                continuation = next; _waiting = true
                return false
            }
            if now { next.resume() }
        }
    }

    func open() {
        let next = lock.withLock { () -> CheckedContinuation<Void, Never>? in
            opened = true
            defer { continuation = nil }
            return continuation
        }
        next?.resume()
    }
}

private func page(_ items: [MessageDto], nextSince: Int, hasMore: Bool) -> SyncPageDto {
    SyncPageDto(items: items, nextSince: nextSince, hasMore: hasMore)
}

@MainActor
@Suite struct SyncStoreTests {
    private let chat = FakeChatAPI()
    private let cache = FakeCache()
    private let store: SyncStore

    init() {
        store = SyncStore(chat: chat, cache: cache, pageSize: 100)
    }

    // MARK: where it starts

    @Test func aCacheThatHoldsNothingDoesNothing() async {
        await store.request()
        #expect(chat.syncCalls.isEmpty)
        #expect(cache.cursor == nil)
        #expect(store.status == .idle)
    }

    @Test func theFirstSyncSeedsFromTheHighestSeqHeldAndDoesNotSaveTheSeed() async {
        cache.seed(conversationId: "c1", [message("m1", seq: 12), message("m2", seq: 40)])
        cache.seed(conversationId: "c2", [message("m3", in: "c2", seq: 7)])
        chat.onSync = { _ in SyncPageDto(items: [], nextSince: 40, hasMore: false) }
        await store.request()
        #expect(chat.syncCalls == [40])
        #expect(cache.log.filter { $0.hasPrefix("cursor:") } == ["cursor:40"]) // the page's nextSince, not the seed
    }

    @Test func aSavedCursorBeatsTheSeed() async {
        cache.seed(conversationId: "c1", [message("m1", seq: 99)])
        cache.seed(cursor: 25)
        await store.request()
        #expect(chat.syncCalls == [25])
    }

    // MARK: paging and the cursor

    @Test func loopsWhileHasMoreAndSavesEachPagesMessagesBeforeItsCursor() async {
        cache.seed(cursor: 10)
        chat.onConversations = { [conversation("c1"), conversation("c2")] }
        chat.onSync = { since in
            switch since {
            case 10: page([message("m11", seq: 11), message("m12", in: "c2", seq: 12)], nextSince: 20, hasMore: true)
            default: page([message("m21", seq: 21)], nextSince: 30, hasMore: false)
            }
        }
        await store.request()

        #expect(chat.syncCalls == [10, 20])
        #expect(cache.cursor == 30)
        let writes = cache.log.filter { $0.hasPrefix("messages:") || $0.hasPrefix("cursor:") }
        #expect(writes == ["messages:c1:1", "messages:c2:1", "cursor:20", "messages:c1:1", "cursor:30"])
        #expect(cache.storedMessages("c1").map(\.id) == ["m11", "m21"])
    }

    @Test func theCursorMovesOnlyFromNextSinceNeverFromAMessageSeq() async {
        cache.seed(cursor: 10)
        chat.onSync = { _ in page([message("m1", seq: 999)], nextSince: 50, hasMore: false) }
        await store.request()
        #expect(cache.cursor == 50)
    }

    @Test func stopsRatherThanSpinWhenHasMoreDoesNotMoveTheCursor() async {
        cache.seed(cursor: 10)
        chat.onSync = { _ in page([], nextSince: 10, hasMore: true) }
        await store.request()
        #expect(chat.syncCalls == [10])
    }

    @Test func aFailedPageLeavesTheCursorAtTheLastGoodPage() async {
        cache.seed(cursor: 10)
        chat.onSync = { since in
            if since == 10 { return page([message("m11", seq: 11)], nextSince: 20, hasMore: true) }
            throw APIError.transport("offline")
        }
        await store.request()
        #expect(cache.cursor == 20)
        guard case .failed = store.status else { Issue.record("expected failed, got \(store.status)"); return }

        // The next trigger retries from there.
        chat.onSync = { _ in page([], nextSince: 20, hasMore: false) }
        await store.request()
        #expect(chat.syncCalls == [10, 20, 20])
        #expect(store.status == .idle)
    }

    @Test func aFailedCacheWriteDoesNotAdvanceTheCursor() async {
        cache.seed(cursor: 10)
        cache.failSaveMessages = true
        chat.onSync = { _ in page([message("m11", seq: 11)], nextSince: 20, hasMore: false) }
        await store.request()
        #expect(cache.cursor == 10)
        guard case .failed = store.status else { Issue.record("expected failed"); return }
    }

    // MARK: what it tells the views

    @Test func updatesCarryTheChangedMessagesTheListAndTheDrops() async {
        cache.seed(cursor: 10)
        cache.seed(conversationId: "gone", [message("g1", in: "gone", seq: 3)])
        cache.seed(conversations: [conversation("a"), conversation("gone")])
        chat.onSync = { _ in page([message("m1", in: "a", seq: 11, body: "", retractedAt: "2026-09-28T01:00:00.000Z")], nextSince: 11, hasMore: false) }
        chat.onConversations = { [conversation("a")] }

        var updates: [SyncUpdate] = []
        store.addUpdateHandler { updates.append($0) }
        await store.request()

        #expect(updates == [
            .messages(conversationId: "a", [ChatMessage(sent: message("m1", in: "a", seq: 11, body: "", retractedAt: "2026-09-28T01:00:00.000Z"))]),
            .conversations([conversation("a")]),
            .dropped(["gone"]),
        ])
        #expect(cache.storedMessages("gone").isEmpty)
        #expect(try! await cache.heldConversationIds().contains("gone") == false)
    }

    @Test func listsConversationsAfterEverySyncThatRan() async {
        cache.seed(cursor: 5)
        chat.onConversations = { [conversation("a"), conversation("b")] }
        await store.request()
        #expect(try! await cache.conversations().map(\.id) == ["a", "b"])
    }

    // MARK: one at a time

    @Test func requestsWhileRunningCoalesceIntoOneRerun() async {
        cache.seed(cursor: 10)
        let gate = Gate()
        chat.onSync = { since in
            await gate.wait()
            return SyncPageDto(items: [], nextSince: since, hasMore: false)
        }

        async let first: Void = store.request()
        #expect(await waitUntil { gate.waiting })
        async let second: Void = store.request()
        async let third: Void = store.request()
        async let fourth: Void = store.request()
        try? await Task.sleep(for: .milliseconds(30))
        gate.open()
        _ = await (first, second, third, fourth)

        #expect(chat.syncCalls.count == 2) // the running sync, and one rerun for all three late requests
        #expect(store.status == .idle)
    }

    // MARK: sign-out

    @Test func stopMakesARunInFlightWriteNothingMore() async {
        cache.seed(cursor: 10)
        let gate = Gate()
        chat.onSync = { _ in
            await gate.wait()
            return page([message("m11", seq: 11)], nextSince: 20, hasMore: false)
        }
        async let running: Void = store.request()
        #expect(await waitUntil { gate.waiting })

        store.stop()
        gate.open()
        await running

        #expect(cache.cursor == 10)
        #expect(cache.storedMessages("c1").isEmpty)
    }

    @Test func noRunStartsAfterStopUntilStartIsCalled() async {
        cache.seed(cursor: 10)
        store.stop()
        await store.request()
        #expect(chat.syncCalls.isEmpty)

        store.start()
        await store.request()
        #expect(chat.syncCalls == [10])
    }

    @Test func aRequestAfterStopAndStartRunsEvenIfTheOldRunIsStillDraining() async {
        cache.seed(cursor: 10)
        let gate = Gate()
        let chat = self.chat
        chat.onSync = { since in
            if chat.syncCalls.count == 1 { await gate.wait() } // only the first call is held
            return SyncPageDto(items: [], nextSince: since, hasMore: false)
        }
        async let old: Void = store.request()
        #expect(await waitUntil { gate.waiting })
        store.stop(); store.start()
        await store.request()
        gate.open()
        await old
        #expect(chat.syncCalls.count == 2)
    }
}

import Foundation
@testable import OttApplication
import OttDomain
import OttKernel
import Testing

/// M3 stores wired to M2's `LiveController`: cache first paint, write-through, socket frames,
/// sync updates, and the shell hooks.
@MainActor
@Suite struct ChatStoreLiveTests {
    private let realtime = FakeRealtime()
    private let signals = FakeSignals()
    private let cache = FakeCache()
    private let port = FakeChatPort()
    private let live: LiveController
    private let chat: ChatStore

    init() async {
        let socket = SocketStore(
            realtime: realtime, tokenProvider: FakeTokenProvider(), signals: signals,
            sleeper: FakeSleeper(), random: { 0 }, heartbeatInterval: nil
        )
        live = LiveController(socket: socket, sync: SyncStore(chat: FakeChatAPI(), cache: cache), cache: cache)
        chat = ChatStore(chat: port, myUserId: "me", live: live)
        chat.ingest(from: live)
        await live.begin(userId: "me")
        _ = await waitUntil { !realtime.connectTokens.isEmpty }
        realtime.emit(.opened)
        _ = await waitUntil { socket.state == .open }
    }

    @Test func listPaintsFromTheCacheThenRefreshesAndWritesBack() async throws {
        cache.seed(conversations: [convo("c1", name: "Cached")])
        port.conversationsResult = .success([convo("c1", name: "Fresh"), convo("c2", name: "Second")])
        await chat.start()
        #expect(chat.list.conversations.map(\.name) == ["Fresh", "Second"])
        #expect(try await cache.conversations().map(\.id) == ["c1", "c2"])
    }

    @Test func cachedListShowsWhenTheNetworkFails() async {
        cache.seed(conversations: [convo("c1", name: "Cached")])
        port.conversationsResult = .failure(.transport("offline"))
        await chat.start()
        #expect(chat.list.conversations.map(\.name) == ["Cached"])
        #expect(chat.list.state == .loaded)
    }

    @Test func threadPaintsFromTheCacheAndKeepsItOnAFailedLoad() async {
        cache.seed(conversationId: "c1", [dto(seq: 1), dto(seq: 2)])
        port.pageError = .transport("offline")
        let thread = chat.thread(for: "c1")
        await thread.open()
        #expect(thread.messages.map(\.seq) == [1, 2])
        #expect(thread.load == .loaded)
    }

    @Test func restLoadAndAcknowledgedSendWriteThrough() async {
        port.pages[nil] = MessagePageDto(items: [dto(seq: 2), dto(seq: 1)], nextBeforeSeq: nil)
        let thread = chat.thread(for: "c1")
        await thread.open()
        #expect(cache.storedMessages("c1").count == 2)
        await thread.send("hello")
        #expect(cache.storedMessages("c1").count == 3)
    }

    @Test func aSocketMessageReachesTheOpenThreadAndTheShellHook() async {
        port.conversationsResult = .success([convo("c1", name: "One")])
        await chat.start()
        var arrived: [String] = []
        chat.onIncomingMessage = { arrived.append($0.id) }
        await chat.select("c1")
        realtime.emit(.frame(.message(dto(seq: 7))))
        #expect(await waitUntil { chat.selectedThread?.messages.last?.seq == 7 })
        #expect(arrived == ["m7"])
    }

    @Test func myOwnSocketMessageDoesNotRaiseABanner() async {
        port.conversationsResult = .success([convo("c1", name: "One")])
        await chat.start()
        var arrived = 0
        chat.onIncomingMessage = { _ in arrived += 1 }
        await chat.select("c1")
        realtime.emit(.frame(.message(dto(seq: 8, sender: "me"))))
        #expect(await waitUntil { chat.selectedThread?.messages.last?.seq == 8 })
        #expect(arrived == 0)
    }

    @Test func aMessageInAClosedConversationBumpsItsUnreadCountAndTheBadgeHook() async {
        port.conversationsResult = .success([convo("c1", name: "One", at: "2026-10-01T00:00:00.000Z")])
        await chat.start()
        var totals: [Int] = []
        chat.onListChanged = { totals.append(BadgeRules.total($0)) }
        realtime.emit(.frame(.message(dto(seq: 9))))
        #expect(await waitUntil { chat.list.conversation(id: "c1")?.unreadCount == 1 })
        #expect(totals.last == 1)
    }

    @Test func aReactionFrameUpdatesTheThread() async {
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1)], nextBeforeSeq: nil)
        await chat.select("c1")
        realtime.emit(.frame(.reaction(conversationId: "c1", messageId: "m1", reactions: [ReactionSummaryDto(code: "like", count: 1, mine: false)])))
        #expect(await waitUntil { chat.selectedThread?.messages.first?.reactions.count == 1 })
    }

    @Test func aPollFrameUpdatesTheThread() async {
        let first = PollDto(multiple: false, anonymous: false, options: [PollOptionDto(id: "o1", text: "A", count: 0, mine: false)], voterCount: 0)
        let message = MessageDto(id: "m1", conversationId: "c1", senderId: "other", kind: .poll, body: "Q", clientMsgId: "cm1", seq: 1, createdAt: "2026-10-19T09:00:00.000Z", poll: first)
        port.pages[nil] = MessagePageDto(items: [message], nextBeforeSeq: nil)
        await chat.select("c1")
        let next = PollDto(multiple: false, anonymous: false, options: [PollOptionDto(id: "o1", text: "A", count: 1, mine: false)], voterCount: 1)
        realtime.emit(.frame(.poll(conversationId: "c1", messageId: "m1", poll: next)))
        #expect(await waitUntil { chat.selectedThread?.messages.first?.poll == next })
    }

    @Test func syncUpdatesFlowIn() async {
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1)], nextBeforeSeq: nil)
        await chat.select("c1")
        live.sync.emit(.messages(conversationId: "c1", [ChatMessage(sent: dto(seq: 5))]))
        #expect(chat.selectedThread?.messages.map(\.seq) == [1, 5])
        live.sync.emit(.conversations([convo("c1", name: "Synced")]))
        #expect(chat.list.conversations.map(\.name) == ["Synced"])
        live.sync.emit(.dropped(["c1"]))
        #expect(chat.list.conversations.isEmpty)
        #expect(chat.selectedId == nil)
    }

    @Test func selectionAndReadHooksFire() async {
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1)], nextBeforeSeq: nil)
        var selected: [String?] = []
        var read: [String] = []
        chat.onSelectionChanged = { selected.append($0) }
        chat.onConversationRead = { read.append($0) }
        await chat.select("c1")
        #expect(selected == ["c1"])
        #expect(read.contains("c1"))
    }

    // MARK: - Read marks only while the person can see the thread

    @Test func aMessageInAThreadThatIsOpenButNotSelectedStaysUnread() async {
        port.conversationsResult = .success([convo("c1", name: "One", at: "2026-10-01T00:00:00.000Z"), convo("c2", name: "Two")])
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1)], nextBeforeSeq: nil)
        await chat.start()
        await chat.select("c1")
        await chat.select("c2")
        let reads = port.reads
        realtime.emit(.frame(.message(dto(seq: 2))))
        #expect(await waitUntil { chat.list.conversation(id: "c1")?.unreadCount == 1 })
        try? await Task.sleep(for: .milliseconds(50))
        #expect(port.reads == reads)
        #expect(chat.list.conversation(id: "c1")?.unreadCount == 1)
    }

    @Test func aMessageWhileTheAppIsInactiveIsReadWhenItBecomesActive() async {
        port.conversationsResult = .success([convo("c1", name: "One", at: "2026-10-01T00:00:00.000Z")])
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1)], nextBeforeSeq: nil)
        await chat.start()
        await chat.select("c1")
        signals.emit(.deactivated)
        #expect(await waitUntil { !live.socket.isActive })
        realtime.emit(.frame(.message(dto(seq: 2))))
        #expect(await waitUntil { chat.list.conversation(id: "c1")?.unreadCount == 1 })
        try? await Task.sleep(for: .milliseconds(50))
        #expect(port.reads == [1])
        var read: [String] = []
        chat.onConversationRead = { read.append($0) }
        signals.emit(.activated)
        #expect(await waitUntil { port.reads == [1, 2] })
        #expect(read == ["c1"])
    }

    @Test func aMessageInTheSelectedThreadOfTheActiveAppIsReadAtOnce() async {
        port.conversationsResult = .success([convo("c1", name: "One", at: "2026-10-01T00:00:00.000Z")])
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1)], nextBeforeSeq: nil)
        await chat.start()
        await chat.select("c1")
        realtime.emit(.frame(.message(dto(seq: 2))))
        #expect(await waitUntil { port.reads == [1, 2] })
        #expect(chat.list.conversation(id: "c1")?.unreadCount == 0)
    }

    // MARK: - A failed load behind a cache paint

    @Test func aFailedLoadBehindTheCacheIsStaleCanPageBackAndRetriesOnSelect() async {
        cache.seed(conversationId: "c1", [dto(seq: 5), dto(seq: 6)])
        port.pageError = .transport("offline")
        await chat.select("c1")
        let thread = chat.thread(for: "c1")
        #expect(thread.load == .loaded)
        #expect(thread.isStale)
        #expect(thread.nextBeforeSeq == 5)
        port.pageError = nil
        port.pages[5] = MessagePageDto(items: [dto(seq: 4)], nextBeforeSeq: nil)
        await thread.loadOlder()
        #expect(thread.messages.map(\.seq) == [4, 5, 6])

        port.pages[nil] = MessagePageDto(items: [dto(seq: 6), dto(seq: 5)], nextBeforeSeq: 5)
        await chat.select("c1")
        #expect(!thread.isStale)
    }

    @Test func aSocketReconnectRetriesTheStaleSelectedThread() async {
        cache.seed(conversationId: "c1", [dto(seq: 5)])
        port.pageError = .transport("offline")
        await chat.select("c1")
        let thread = chat.thread(for: "c1")
        #expect(thread.isStale)
        port.pageError = nil
        port.pages[nil] = MessagePageDto(items: [dto(seq: 5)], nextBeforeSeq: nil)
        realtime.emit(.closed(reason: nil))
        #expect(await waitUntil { live.socket.state == .backoff(attempt: 0) })
        signals.emit(.networkUp)
        #expect(await waitUntil { realtime.connectTokens.count == 2 })
        realtime.emit(.opened)
        #expect(await waitUntil { !thread.isStale })
        #expect(!thread.hasMore)
    }

    // MARK: - Sign-out

    @Test func resetUnsubscribesFromTheLiveSources() async {
        port.conversationsResult = .success([convo("c1", name: "One", at: "2026-10-01T00:00:00.000Z")])
        await chat.start()
        chat.reset()
        realtime.emit(.frame(.message(dto(seq: 9))))
        try? await Task.sleep(for: .milliseconds(50))
        #expect(chat.list.conversations.isEmpty)
        live.sync.emit(.conversations([convo("c1", name: "Synced")]))
        #expect(chat.list.conversations.isEmpty)
    }
}

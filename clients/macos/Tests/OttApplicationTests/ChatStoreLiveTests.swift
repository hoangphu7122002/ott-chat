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
    private let cache = FakeCache()
    private let port = FakeChatPort()
    private let live: LiveController
    private let chat: ChatStore

    init() async {
        let socket = SocketStore(
            realtime: realtime, tokenProvider: FakeTokenProvider(), signals: FakeSignals(),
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
}

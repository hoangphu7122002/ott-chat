import Foundation
@testable import OttApplication
import OttDomain
import OttKernel
import Testing

// MARK: - Fake port

final class FakeChatPort: ChatAPIPort, @unchecked Sendable {
    private let lock = NSLock()
    var conversationsResult: Result<[ConversationDto], APIError> = .success([])
    var pages: [Int?: MessagePageDto] = [:]               // keyed by beforeSeq
    var pageError: APIError?
    /// Runs after a history request is made and before it answers: the window a socket frame can land in.
    var pageGate: (@Sendable () async -> Void)?
    var membersResult: MemberPageDto?
    var sendError: APIError?
    var sendGate: (@Sendable () async -> Void)?
    var reactionError: APIError?
    var retractError: APIError?
    private var _sent: [SendMessageRequest] = []
    private var _reads: [Int] = []
    private var _reactionCalls: [String] = []
    private var _retracted: [String] = []
    private var _preferenceCalls: [(String, UpdateConversationPreferencesRequest)] = []
    /// `mediaGallery` answers by `"<kind wire>:<beforeSeq or nil>"`; anything else is an empty page.
    var galleryPages: [String: MessagePageDto] = [:]
    var preferenceError: APIError?

    var sent: [SendMessageRequest] { lock.withLock { _sent } }
    var reads: [Int] { lock.withLock { _reads } }
    var reactionCalls: [String] { lock.withLock { _reactionCalls } }
    var retracted: [String] { lock.withLock { _retracted } }
    var preferenceCalls: [(String, UpdateConversationPreferencesRequest)] { lock.withLock { _preferenceCalls } }

    func conversations() async throws -> [ConversationDto] { try conversationsResult.get() }
    func messages(conversationId: String, beforeSeq: Int?, limit: Int?) async throws -> MessagePageDto {
        await pageGate?()
        if let pageError { throw pageError }
        return pages[beforeSeq] ?? MessagePageDto(items: [], nextBeforeSeq: nil)
    }
    func members(conversationId: String) async throws -> MemberPageDto {
        guard let membersResult else { throw APIError.transport("no members") }
        return membersResult
    }
    func sendMessage(conversationId: String, _ request: SendMessageRequest) async throws -> MessageDto {
        lock.withLock { _sent.append(request) }
        await sendGate?()
        if let sendError { throw sendError }
        return dto(seq: 100 + sent.count, sender: "me", body: request.body, clientMsgId: request.clientMsgId)
    }
    func retractMessage(conversationId: String, messageId: String) async throws -> MessageDto {
        lock.withLock { _retracted.append(messageId) }
        if let retractError { throw retractError }
        return MessageDto(id: messageId, conversationId: conversationId, senderId: "me", kind: .text, body: "", clientMsgId: "cm-\(messageId)", seq: 1, createdAt: "2026-10-19T09:00:00.000Z", retractedAt: "2026-10-19T09:05:00.000Z")
    }
    func setReaction(conversationId: String, messageId: String, code: String) async throws {
        lock.withLock { _reactionCalls.append("set:\(code)") }
        if let reactionError { throw reactionError }
    }
    func removeReaction(conversationId: String, messageId: String) async throws {
        lock.withLock { _reactionCalls.append("remove") }
        if let reactionError { throw reactionError }
    }
    func markRead(conversationId: String, seq: Int) async throws { lock.withLock { _reads.append(seq) } }

    func createConversation(_ request: CreateConversationRequest) async throws -> ConversationDto { throw APIError.invalidResponse }
    func updateConversation(id: String, _ request: UpdateGroupRequest) async throws {}
    func searchMessages(conversationId: String, query: String, beforeSeq: Int?, limit: Int?) async throws -> MessageSearchPageDto { throw APIError.invalidResponse }
    func updateConversationPreferences(conversationId: String, _ request: UpdateConversationPreferencesRequest) async throws {
        lock.withLock { _preferenceCalls.append((conversationId, request)) }
        if let preferenceError { throw preferenceError }
    }
    func mediaGallery(conversationId: String, kind: MediaGalleryKind, beforeSeq: Int?, limit: Int?) async throws -> MediaGalleryPageDto {
        galleryPages["\(kind.wire):\(beforeSeq.map(String.init) ?? "nil")"] ?? MessagePageDto(items: [], nextBeforeSeq: nil)
    }
    func addMember(conversationId: String, userId: String) async throws {}
    func removeMember(conversationId: String, userId: String) async throws {}
    func transferOwnership(conversationId: String, to userId: String) async throws {}
    func sync(since: Int, limit: Int?) async throws -> SyncPageDto { throw APIError.invalidResponse }
    func presence(userId: String) async throws -> PresenceDto { throw APIError.invalidResponse }
    /// FR-3.10: what `GET /presence/friends` answers, and how often it was asked.
    var friendsOnlineResult: Result<FriendsOnlineDto, APIError> = .success(FriendsOnlineDto(online: []))
    private var _friendsOnlineCalls = 0
    var friendsOnlineCalls: Int { lock.withLock { _friendsOnlineCalls } }
    func friendsOnline() async throws -> FriendsOnlineDto {
        lock.withLock { _friendsOnlineCalls += 1 }
        return try friendsOnlineResult.get()
    }
    func mediaUploadUrl(conversationId: String, _ request: MediaUploadUrlRequest) async throws -> UploadUrlResponse { throw APIError.invalidResponse }
    func mediaViewUrl(conversationId: String, key: String) async throws -> MediaViewUrlResponse { throw APIError.invalidResponse }
    func conversationAvatarUploadUrl(conversationId: String, _ request: AvatarUploadUrlRequest) async throws -> UploadUrlResponse { throw APIError.invalidResponse }
}

func dto(seq: Int, sender: String = "other", body: String = "hi", clientMsgId: String? = nil, conversation: String = "c1",
         reactions: [ReactionSummaryDto]? = nil) -> MessageDto {
    MessageDto(
        id: "m\(seq)", conversationId: conversation, senderId: sender, senderDisplayName: sender, kind: .text, body: body,
        clientMsgId: clientMsgId ?? "cm\(seq)", seq: seq, createdAt: String(format: "2026-10-19T09:%02d:00.000Z", seq % 60), reactions: reactions
    )
}

func convo(_ id: String, name: String, preview: String? = nil, at time: String? = nil, unread: Int = 0) -> ConversationDto {
    ConversationDto(id: id, kind: .group, name: name, createdAt: "2026-10-01T00:00:00.000Z", lastMessageAt: time, lastMessagePreview: preview, unreadCount: unread)
}

// MARK: - Thread store

@MainActor
@Suite struct ThreadStoreTests {
    private func store(_ port: FakeChatPort) -> ThreadStore {
        ThreadStore(conversationId: "c1", myUserId: "me", chat: port)
    }

    @Test func openLoadsFirstPageAndMarksRead() async {
        let port = FakeChatPort()
        port.pages[nil] = MessagePageDto(items: [dto(seq: 3), dto(seq: 2)], nextBeforeSeq: 2)
        let thread = store(port)
        await thread.open()
        #expect(thread.load == .loaded)
        #expect(thread.messages.map(\.seq) == [2, 3])
        #expect(thread.hasMore)
        #expect(port.reads == [3])
    }

    @Test func aReactionFrameDuringTheRequestSurvivesTheOlderPage() async {
        let port = FakeChatPort()
        let thread = store(port)
        let like = [ReactionSummaryDto(code: "like", count: 1, mine: false)]
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1)], nextBeforeSeq: nil)
        // Not held yet: the frame finds no row, yet its summary must beat the page that predates it.
        port.pageGate = { await MainActor.run { thread.ingestReactions(messageId: "m1", reactions: like) } }
        await thread.open()
        #expect(thread.messages.first?.reactions == like)
        // Held now: a second load whose page predates a newer frame keeps the frame's summary too.
        let love = [ReactionSummaryDto(code: "love", count: 2, mine: true)]
        port.pageGate = { await MainActor.run { thread.ingestReactions(messageId: "m1", reactions: love) } }
        await thread.open()
        #expect(thread.messages.first?.reactions == love)
    }

    @Test func aPageThatBeganAfterTheFrameWins() async {
        let port = FakeChatPort()
        let thread = store(port)
        thread.ingestReactions(messageId: "m1", reactions: [ReactionSummaryDto(code: "like", count: 1, mine: false)])
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1, reactions: [])], nextBeforeSeq: nil)
        await thread.open()
        #expect(thread.messages.first?.reactions.isEmpty == true)
    }

    @Test func openFailureShowsErrorAndRetryRecovers() async {
        let port = FakeChatPort()
        port.pageError = .transport("offline")
        let thread = store(port)
        await thread.open()
        #expect(thread.load == .failed("offline"))
        port.pageError = nil
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1)], nextBeforeSeq: nil)
        await thread.open()
        #expect(thread.load == .loaded)
        #expect(!thread.hasMore)
    }

    @Test func loadOlderPagesBackwardsAndStopsAtTheStart() async {
        let port = FakeChatPort()
        port.pages[nil] = MessagePageDto(items: [dto(seq: 3)], nextBeforeSeq: 3)
        port.pages[3] = MessagePageDto(items: [dto(seq: 2), dto(seq: 1)], nextBeforeSeq: nil)
        let thread = store(port)
        await thread.open()
        await thread.loadOlder()
        #expect(thread.messages.map(\.seq) == [1, 2, 3])
        #expect(!thread.hasMore)
        await thread.loadOlder()   // nothing more: no change, no error
        #expect(thread.olderError == nil)
    }

    @Test func loadOlderFailureKeepsMessagesAndCursor() async {
        let port = FakeChatPort()
        port.pages[nil] = MessagePageDto(items: [dto(seq: 3)], nextBeforeSeq: 3)
        let thread = store(port)
        await thread.open()
        port.pageError = .transport("offline")
        await thread.loadOlder()
        #expect(thread.olderError == "offline")
        #expect(thread.hasMore)
        #expect(thread.messages.count == 1)
    }

    @Test func sendIsOptimisticThenSent() async {
        let port = FakeChatPort()
        let gate = AsyncGate()
        port.sendGate = { await gate.wait() }
        let thread = store(port)
        await thread.open()

        let task = Task { await thread.send("  hello  ") }
        #expect(await waitUntil { thread.messages.first?.status == .sending })
        #expect(thread.messages[0].body == "hello")
        #expect(thread.messages[0].seq == nil)

        await gate.open()
        await task.value
        #expect(thread.messages.count == 1)
        #expect(thread.messages[0].isSent)
        #expect(port.sent.count == 1)
        #expect(port.sent[0].clientMsgId == thread.messages[0].clientMsgId)
    }

    @Test func blankSendDoesNothing() async {
        let port = FakeChatPort()
        let thread = store(port)
        #expect(await thread.send("   \n") == nil)
        #expect(port.sent.isEmpty)
    }

    @Test func failedSendCanRetryWithTheSameClientMsgId() async {
        let port = FakeChatPort()
        port.sendError = .transport("offline")
        let thread = store(port)
        let id = await thread.send("hello")!
        #expect(thread.messages[0].status == .failed(reason: "Failed to send", retryable: true))

        port.sendError = nil
        await thread.retry(clientMsgId: id)
        #expect(thread.messages.count == 1)
        #expect(thread.messages[0].isSent)
        #expect(port.sent.map(\.clientMsgId) == [id, id])
    }

    @Test func refusedSendIsNotRetryable() async {
        let port = FakeChatPort()
        port.sendError = .server(ServerError(status: 403, code: .forbidden, message: "Message blocked by moderation"))
        let thread = store(port)
        let id = await thread.send("bad")!
        #expect(thread.messages[0].status == .failed(reason: "Message blocked by moderation", retryable: false))
        await thread.retry(clientMsgId: id)
        #expect(port.sent.count == 1)    // no second request: it would only be refused again
    }

    @Test func discardRemovesAFailedMessageButNeverASentOne() async {
        let port = FakeChatPort()
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1)], nextBeforeSeq: nil)
        port.sendError = .transport("offline")
        let thread = store(port)
        await thread.open()
        let id = await thread.send("x")!
        thread.discard(clientMsgId: id)
        thread.discard(clientMsgId: "cm1")
        #expect(thread.messages.map(\.clientMsgId) == ["cm1"])
    }

    @Test func ingestMergesOnceAndIgnoresOtherConversations() async {
        let port = FakeChatPort()
        let thread = store(port)
        await thread.open()
        thread.ingest([dto(seq: 1), dto(seq: 1), dto(seq: 2, conversation: "other")])
        #expect(thread.messages.count == 1)
    }

    @Test func ingestedAckReplacesPendingCopy() async {
        let port = FakeChatPort()
        let gate = AsyncGate()
        port.sendGate = { await gate.wait() }
        let thread = store(port)
        await thread.open()
        let task = Task { await thread.send("hello") }
        #expect(await waitUntil { thread.messages.count == 1 })
        let id = thread.messages[0].clientMsgId
        thread.ingest([dto(seq: 101, sender: "me", body: "hello", clientMsgId: id)])   // the socket beat the HTTP response: same message, same id
        #expect(thread.messages.count == 1)
        #expect(thread.messages[0].isSent)
        await gate.open()
        await task.value
        #expect(thread.messages.count == 1)
    }

    @Test func reactionIsOptimisticAndRollsBackOnFailure() async {
        let port = FakeChatPort()
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1)], nextBeforeSeq: nil)
        let thread = store(port)
        await thread.open()

        await thread.toggleReaction(clientMsgId: "cm1", code: "like")
        #expect(thread.messages[0].reactions == [ReactionSummaryDto(code: "like", count: 1, mine: true)])
        #expect(port.reactionCalls == ["set:like"])

        await thread.toggleReaction(clientMsgId: "cm1", code: "like")   // same code again removes it
        #expect(thread.messages[0].reactions.isEmpty)
        #expect(port.reactionCalls == ["set:like", "remove"])

        port.reactionError = .transport("offline")
        await thread.toggleReaction(clientMsgId: "cm1", code: "heart")
        #expect(thread.messages[0].reactions.isEmpty)   // rolled back
        #expect(thread.actionError != nil)
    }

    @Test func retractReplacesTheRowAndRefusesOthersMessages() async {
        let port = FakeChatPort()
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1, sender: "me"), dto(seq: 2, sender: "other")], nextBeforeSeq: nil)
        let thread = store(port)
        await thread.open()
        await thread.retract(clientMsgId: "cm2")
        #expect(port.retracted.isEmpty)
        await thread.retract(clientMsgId: "cm1")
        #expect(port.retracted == ["m1"])
        #expect(thread.messages[0].isRetracted)
    }

    @Test func readMarkOnlyMovesForward() async {
        let port = FakeChatPort()
        port.pages[nil] = MessagePageDto(items: [dto(seq: 3)], nextBeforeSeq: nil)
        let thread = store(port)
        await thread.open()
        thread.ingest([dto(seq: 2)])      // older: no new mark
        thread.ingest([dto(seq: 4)])
        #expect(await waitUntil { port.reads == [3, 4] })
    }
}

// MARK: - List store

@MainActor
@Suite struct ConversationListStoreTests {
    @Test func loadsAndSortsNewestFirst() async {
        let port = FakeChatPort()
        port.conversationsResult = .success([
            convo("a", name: "Old", at: "2026-10-01T00:00:00.000Z"),
            convo("b", name: "New", at: "2026-10-05T00:00:00.000Z"),
        ])
        let list = ConversationListStore(chat: port)
        #expect(list.state == .idle)
        await list.load()
        #expect(list.state == .loaded)
        #expect(list.visible.map(\.id) == ["b", "a"])
    }

    @Test func failureThenReloadRecovers() async {
        let port = FakeChatPort()
        port.conversationsResult = .failure(.transport("offline"))
        let list = ConversationListStore(chat: port)
        await list.load()
        #expect(list.state == .failed("offline"))
        port.conversationsResult = .success([])
        await list.load()
        #expect(list.state == .loaded)
        #expect(list.conversations.isEmpty)
    }

    @Test func aFailedReloadKeepsTheRowsOnScreen() async {
        let port = FakeChatPort()
        port.conversationsResult = .success([convo("a", name: "A")])
        let list = ConversationListStore(chat: port)
        await list.load()
        port.conversationsResult = .failure(.transport("offline"))
        await list.load()
        #expect(list.state == .loaded)
        #expect(list.conversations.count == 1)
    }

    @Test func searchFiltersWithoutRefetching() async {
        let port = FakeChatPort()
        port.conversationsResult = .success([convo("a", name: "Design"), convo("b", name: "Lunch", preview: "pizza?")])
        let list = ConversationListStore(chat: port)
        await list.load()
        list.query = "design"
        #expect(list.visible.map(\.id) == ["a"])
        list.query = "pizza"
        #expect(list.visible.map(\.id) == ["b"])
        list.query = "zzz"
        #expect(list.visible.isEmpty)
        #expect(list.isSearching)
    }

    @Test func applyUpdatesPreviewAndUnread() async {
        let port = FakeChatPort()
        port.conversationsResult = .success([convo("c1", name: "A", preview: "old", at: "2026-10-01T00:00:00.000Z")])
        let list = ConversationListStore(chat: port)
        await list.load()
        list.apply(dto(seq: 1, body: "fresh"), countsAsUnread: true)
        #expect(list.conversations[0].lastMessagePreview == "fresh")
        #expect(list.unreadTotal == 1)
        list.markRead(conversationId: "c1")
        #expect(list.unreadTotal == 0)
    }
}

// MARK: - Archive, mark unread, shared media (FR-2.11, FR-5.15)

@MainActor
@Suite struct ArchiveAndSharedMediaTests {
    @Test func archivingSendsOnlyArchivedMovesTheRowToTheArchiveAndLeavesTheBadge() async {
        let port = FakeChatPort()
        let rows = [convo("a", name: "A", unread: 3), convo("b", name: "B", unread: 1)]
        port.conversationsResult = .success(rows)
        let list = ConversationListStore(chat: port)
        await list.load()
        // The server's answer after the change: a is archived.
        var archived = rows[0]; archived.archivedAt = "2026-11-20T00:00:00.000Z"
        port.conversationsResult = .success([archived, rows[1]])

        await list.setArchived("a", true)

        #expect(port.preferenceCalls.map(\.0) == ["a"])
        #expect(port.preferenceCalls.first?.1 == UpdateConversationPreferencesRequest(archived: true))
        #expect(list.visibleMain.map(\.id) == ["b"])
        #expect(list.visibleArchived.map(\.id) == ["a"])
        #expect(list.unreadTotal == 1)
    }

    @Test func aRefusedChangeRollsBack() async {
        let port = FakeChatPort()
        port.conversationsResult = .success([convo("a", name: "A")])
        let list = ConversationListStore(chat: port)
        await list.load()
        port.preferenceError = .invalidResponse

        await list.setMarkedUnread("a", true)

        #expect(list.conversations[0].markedUnreadAt == nil)
    }

    @Test func aNewMessageUnarchivesAndKeepsTheManualFlag() async {
        let port = FakeChatPort()
        var c = convo("c1", name: "A", at: "2026-10-01T00:00:00.000Z")
        c.archivedAt = "2026-10-02T00:00:00.000Z"; c.markedUnreadAt = "2026-10-02T00:00:00.000Z"
        port.conversationsResult = .success([c])
        let list = ConversationListStore(chat: port)
        await list.load()

        list.apply(dto(seq: 1, body: "hello"), countsAsUnread: true)

        #expect(list.conversations[0].archivedAt == nil)
        #expect(list.conversations[0].markedUnreadAt != nil)
        #expect(ConversationDisplay.hasUnread(list.conversations[0]))
    }

    @Test func openingAConversationMarkedUnreadClearsTheFlag() async {
        let port = FakeChatPort()
        var c = convo("c1", name: "A")
        c.markedUnreadAt = "2026-10-02T00:00:00.000Z"
        port.conversationsResult = .success([c])
        let chat = ChatStore(chat: port, myUserId: "me")
        await chat.start()

        await chat.select("c1")

        #expect(port.preferenceCalls.first?.1 == UpdateConversationPreferencesRequest(markedUnread: false))
    }

    @Test func linkTabMergesPagesBackwardsAndStopsAtTheEnd() async {
        let port = FakeChatPort()
        port.galleryPages["link:nil"] = MessagePageDto(items: [dto(seq: 9, body: "https://a.example"), dto(seq: 7, body: "see https://b.example")], nextBeforeSeq: 7)
        port.galleryPages["link:7"] = MessagePageDto(items: [dto(seq: 3, body: "https://c.example")], nextBeforeSeq: nil)
        let store = SharedMediaStore(conversationId: "c1", chat: port)

        await store.select(.links)
        #expect(store.items.map(\.seq) == [9, 7])
        #expect(!store.isExhausted)
        await store.loadMore()
        #expect(store.items.map(\.seq) == [9, 7, 3])
        #expect(store.isExhausted)
        #expect(store.state == .loaded)
    }

    @Test func photosAndVideosShareOneNewestFirstList() async {
        let port = FakeChatPort()
        port.galleryPages["image:nil"] = MessagePageDto(items: [dto(seq: 5), dto(seq: 2)], nextBeforeSeq: nil)
        port.galleryPages["video:nil"] = MessagePageDto(items: [dto(seq: 4)], nextBeforeSeq: nil)
        let store = SharedMediaStore(conversationId: "c1", chat: port)

        await store.select(.media)

        #expect(store.items.map(\.seq) == [5, 4, 2])
        #expect(store.isExhausted)
    }
}

// MARK: - Chat store

@MainActor
@Suite struct ChatStoreTests {
    @Test func selectOpensTheThreadOnce() async {
        let port = FakeChatPort()
        port.conversationsResult = .success([convo("c1", name: "A", unread: 2)])
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1)], nextBeforeSeq: nil)
        let chat = ChatStore(chat: port, myUserId: "me")
        await chat.start()
        await chat.select("c1")
        #expect(chat.selectedThread?.load == .loaded)
        #expect(chat.selectedConversation?.unreadCount == 0)   // opening reads it
    }

    /// The M2 hook: a socket or sync message lands in the open thread and the sidebar.
    @Test func ingestRoutesToThreadAndList() async {
        let port = FakeChatPort()
        port.conversationsResult = .success([convo("c1", name: "A"), convo("c2", name: "B")])
        let chat = ChatStore(chat: port, myUserId: "me")
        await chat.start()
        await chat.select("c1")
        chat.ingest([dto(seq: 1, body: "live", conversation: "c1"), dto(seq: 1, body: "elsewhere", conversation: "c2")])
        #expect(chat.selectedThread?.messages.map(\.body) == ["live"])
        #expect(chat.list.conversation(id: "c2")?.unreadCount == 1)   // not open: unread
        #expect(chat.list.conversation(id: "c1")?.lastMessagePreview == "live")
    }

    @Test func ingestReactionsReplacesTheSummary() async {
        let port = FakeChatPort()
        port.pages[nil] = MessagePageDto(items: [dto(seq: 1)], nextBeforeSeq: nil)
        let chat = ChatStore(chat: port, myUserId: "me")
        await chat.select("c1")
        chat.ingestReactions(messageId: "m1", conversationId: "c1", reactions: [ReactionSummaryDto(code: "wow", count: 3, mine: false)])
        #expect(chat.selectedThread?.messages[0].reactions.first?.count == 3)
    }

    @Test func resetForgetsEverything() async {
        let port = FakeChatPort()
        port.conversationsResult = .success([convo("c1", name: "A")])
        let chat = ChatStore(chat: port, myUserId: "me")
        await chat.start()
        await chat.select("c1")
        chat.reset()
        #expect(chat.selectedId == nil)
        #expect(chat.list.conversations.isEmpty)
    }
}

@Suite struct SendFailureTests {
    @Test func classification() {
        #expect(SendFailure.describe(APIError.transport("x")) == SendFailure(reason: "Failed to send", retryable: true))
        #expect(SendFailure.describe(APIError.server(ServerError(status: 503, code: .internal, message: "down"))).retryable)
        #expect(SendFailure.describe(APIError.server(ServerError(status: 429, code: .unknown("RATE"), message: "slow down"))).retryable)
        let refused = SendFailure.describe(APIError.server(ServerError(status: 400, code: .invalid, message: "Body too long")))
        #expect(refused == SendFailure(reason: "Body too long", retryable: false))
        let blocked = ServerError(status: 403, code: .forbidden, message: "Blocked by Ann", detail: ["reason": .string(blockedReason)])
        #expect(SendFailure.describe(APIError.server(blocked)) == SendFailure(reason: SendFailure.blockedNotice, retryable: false))
        #expect(!SendFailure.describe(APIError.sessionExpired).retryable)
    }
}

/// A one-shot gate: `wait()` suspends until `open()`.
actor AsyncGate {
    private var isOpen = false
    private var waiters: [CheckedContinuation<Void, Never>] = []
    func wait() async {
        if isOpen { return }
        await withCheckedContinuation { waiters.append($0) }
    }
    func open() {
        isOpen = true
        waiters.forEach { $0.resume() }
        waiters = []
    }
}

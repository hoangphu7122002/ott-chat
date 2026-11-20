import Foundation
@testable import OttApplication
import OttDomain
import OttKernel

// Fakes for the realtime, sync and cache ports. No network, no timers, no disk.

final class FakeRealtime: RealtimePort, @unchecked Sendable {
    let events: AsyncStream<RealtimeEvent>
    private let continuation: AsyncStream<RealtimeEvent>.Continuation
    private let lock = NSLock()
    private var _connectTokens: [String] = []
    private var _disconnects = 0
    private var _sent: [ClientFrame] = []

    init() { (events, continuation) = AsyncStream.makeStream(of: RealtimeEvent.self) }

    var connectTokens: [String] { lock.withLock { _connectTokens } }
    var disconnects: Int { lock.withLock { _disconnects } }
    var sent: [ClientFrame] { lock.withLock { _sent } }

    func emit(_ event: RealtimeEvent) { continuation.yield(event) }

    func connect(token: String) async { lock.withLock { _connectTokens.append(token) } }
    func disconnect() async { lock.withLock { _disconnects += 1 } }
    func send(_ frame: ClientFrame) async { lock.withLock { _sent.append(frame) } }
}

final class FakeSignals: SystemSignalsPort, @unchecked Sendable {
    let signals: AsyncStream<SystemSignal>
    private let continuation: AsyncStream<SystemSignal>.Continuation
    init() { (signals, continuation) = AsyncStream.makeStream(of: SystemSignal.self) }
    func emit(_ signal: SystemSignal) { continuation.yield(signal) }
}

final class FakeTokenProvider: AccessTokenPort, @unchecked Sendable {
    private let lock = NSLock()
    private var _token: String?
    private var _calls = 0
    init(_ token: String? = "tok-1") { _token = token }
    var calls: Int { lock.withLock { _calls } }
    func set(_ token: String?) { lock.withLock { _token = token } }
    func accessToken() async -> String? { lock.withLock { _calls += 1; return _token } }
}

/// A sleeper that waits until the test fires it, and records every duration it was asked for.
final class FakeSleeper: Sleeper, @unchecked Sendable {
    private struct Waiter {
        let id: Int
        let continuation: CheckedContinuation<Void, any Error>
    }

    private let lock = NSLock()
    private var nextId = 0
    private var waiters: [Waiter] = []
    private var cancelledEarly: Set<Int> = []
    private var _durations: [Duration] = []

    /// Every duration requested, in order.
    var durations: [Duration] { lock.withLock { _durations } }
    /// Sleeps currently waiting.
    var pending: Int { lock.withLock { waiters.count } }

    func sleep(for duration: Duration) async throws {
        let id = lock.withLock { () -> Int in
            nextId += 1
            _durations.append(duration)
            return nextId
        }
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
                let early = lock.withLock { () -> Bool in
                    if cancelledEarly.remove(id) != nil { return true }
                    waiters.append(Waiter(id: id, continuation: continuation))
                    return false
                }
                if early { continuation.resume(throwing: CancellationError()) }
            }
        } onCancel: {
            let waiter = lock.withLock { () -> Waiter? in
                guard let index = waiters.firstIndex(where: { $0.id == id }) else { cancelledEarly.insert(id); return nil }
                return waiters.remove(at: index)
            }
            waiter?.continuation.resume(throwing: CancellationError())
        }
    }

    /// Lets the oldest waiting sleep return.
    func fire() {
        let waiter = lock.withLock { () -> Waiter? in waiters.isEmpty ? nil : waiters.removeFirst() }
        waiter?.continuation.resume()
    }
}

/// An in-memory cache with an operation log, so "the cursor was saved after its page" is checkable.
final class FakeCache: CachePort, @unchecked Sendable {
    private let lock = NSLock()
    private var _openUser: String?
    private var _wiped: [String] = []
    private var _conversations: [ConversationDto] = []
    private var _messages: [String: [String: MessageDto]] = [:]
    private var _cursor: Int?
    private var _log: [String] = []
    var failSaveMessages = false

    var openUser: String? { lock.withLock { _openUser } }
    var wiped: [String] { lock.withLock { _wiped } }
    var log: [String] { lock.withLock { _log } }
    var cursor: Int? { lock.withLock { _cursor } }
    func storedMessages(_ conversationId: String) -> [MessageDto] {
        lock.withLock { (_messages[conversationId] ?? [:]).values.sorted { $0.seq < $1.seq } }
    }
    func seed(conversationId: String, _ messages: [MessageDto]) {
        lock.withLock { for message in messages { _messages[conversationId, default: [:]][message.id] = message } }
    }
    func seed(cursor: Int?) { lock.withLock { _cursor = cursor } }
    func seed(conversations: [ConversationDto]) { lock.withLock { _conversations = conversations } }

    func open(userId: String) async throws { lock.withLock { _openUser = userId; _log.append("open:\(userId)") } }
    func close() async { lock.withLock { _openUser = nil; _log.append("close") } }
    func wipe(userId: String) async throws { lock.withLock { _wiped.append(userId); _log.append("wipe:\(userId)") } }

    func conversations() async throws -> [ConversationDto] { lock.withLock { _conversations } }
    func replaceConversations(_ conversations: [ConversationDto]) async throws {
        lock.withLock { _conversations = conversations; _log.append("conversations:\(conversations.count)") }
    }
    func messages(conversationId: String) async throws -> [MessageDto] { storedMessages(conversationId) }
    func saveMessages(conversationId: String, _ messages: [MessageDto]) async throws {
        if failSaveMessages { throw CacheError.storage("disk full") }
        lock.withLock {
            for message in messages { _messages[conversationId, default: [:]][message.id] = message }
            _log.append("messages:\(conversationId):\(messages.count)")
        }
    }
    func dropConversation(id: String) async throws {
        lock.withLock {
            _messages[id] = nil
            _conversations.removeAll { $0.id == id }
            _log.append("drop:\(id)")
        }
    }
    func heldConversationIds() async throws -> [String] {
        lock.withLock { _conversations.map(\.id) + _messages.filter { !$0.value.isEmpty }.keys.sorted() }
    }
    func highestSeq() async throws -> Int? {
        lock.withLock { _messages.values.flatMap { $0.values.map(\.seq) }.max() }
    }
    func syncCursor() async throws -> Int? { lock.withLock { _cursor } }
    func saveSyncCursor(_ cursor: Int) async throws {
        lock.withLock { _cursor = cursor; _log.append("cursor:\(cursor)") }
    }
}

/// A `ChatAPIPort` where only `sync` and `conversations` do anything.
final class FakeChatAPI: ChatAPIPort, @unchecked Sendable {
    private let lock = NSLock()
    private var _syncCalls: [Int] = []
    var onSync: @Sendable (Int) async throws -> SyncPageDto = { since in SyncPageDto(items: [], nextSince: since, hasMore: false) }
    var onConversations: @Sendable () async throws -> [ConversationDto] = { [] }

    /// The `since` of each `/sync` call, in order.
    var syncCalls: [Int] { lock.withLock { _syncCalls } }

    func sync(since: Int, limit: Int?) async throws -> SyncPageDto {
        lock.withLock { _syncCalls.append(since) }
        return try await onSync(since)
    }
    func conversations() async throws -> [ConversationDto] { try await onConversations() }

    private func unused() -> APIError { APIError.invalidResponse }
    func createConversation(_ request: CreateConversationRequest) async throws -> ConversationDto { throw unused() }
    func updateConversation(id: String, _ request: UpdateGroupRequest) async throws { throw unused() }
    func messages(conversationId: String, beforeSeq: Int?, limit: Int?) async throws -> MessagePageDto { throw unused() }
    func sendMessage(conversationId: String, _ request: SendMessageRequest) async throws -> MessageDto { throw unused() }
    func retractMessage(conversationId: String, messageId: String) async throws -> MessageDto { throw unused() }
    func setReaction(conversationId: String, messageId: String, code: String) async throws { throw unused() }
    func removeReaction(conversationId: String, messageId: String) async throws { throw unused() }
    func markRead(conversationId: String, seq: Int) async throws { throw unused() }
    func searchMessages(conversationId: String, query: String, beforeSeq: Int?, limit: Int?) async throws -> MessageSearchPageDto { throw unused() }
    func updateConversationPreferences(conversationId: String, _ request: UpdateConversationPreferencesRequest) async throws { throw unused() }
    func mediaGallery(conversationId: String, kind: MediaGalleryKind, beforeSeq: Int?, limit: Int?) async throws -> MediaGalleryPageDto { throw unused() }
    func members(conversationId: String) async throws -> MemberPageDto { throw unused() }
    func addMember(conversationId: String, userId: String) async throws { throw unused() }
    func removeMember(conversationId: String, userId: String) async throws { throw unused() }
    func transferOwnership(conversationId: String, to userId: String) async throws { throw unused() }
    func presence(userId: String) async throws -> PresenceDto { throw unused() }
    func friendsOnline() async throws -> FriendsOnlineDto { throw unused() }
    func mediaUploadUrl(conversationId: String, _ request: MediaUploadUrlRequest) async throws -> UploadUrlResponse { throw unused() }
    func mediaViewUrl(conversationId: String, key: String) async throws -> MediaViewUrlResponse { throw unused() }
    func conversationAvatarUploadUrl(conversationId: String, _ request: AvatarUploadUrlRequest) async throws -> UploadUrlResponse { throw unused() }
}

// MARK: - Builders

func message(_ id: String, in conversationId: String = "c1", seq: Int, body: String = "hi", retractedAt: String? = nil) -> MessageDto {
    MessageDto(
        id: id, conversationId: conversationId, senderId: "u1", kind: .text, body: body, clientMsgId: "cm-\(id)",
        seq: seq, createdAt: "2026-09-28T00:00:00.000Z", retractedAt: retractedAt
    )
}

func conversation(_ id: String) -> ConversationDto {
    ConversationDto(id: id, kind: .group, name: id, createdAt: "2026-09-28T00:00:00.000Z")
}

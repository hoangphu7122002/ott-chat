import Foundation
import Observation
import OttDomain
import OttKernel

/// One open conversation: history paged backwards by `seq`, an optimistic send queue, reactions,
/// retract and read marks. All inputs funnel through `ingest` (one merge path, as on the web),
/// so M2's live sources feed the same function as REST.
@MainActor
@Observable
public final class ThreadStore {
    public enum Load: Equatable, Sendable {
        case loading
        case loaded
        case failed(String)
    }

    public static let pageSize = 30

    public let conversationId: String
    public let myUserId: String

    public private(set) var load: Load = .loading
    public private(set) var messages: [ChatMessage] = []
    public private(set) var members: MemberPageDto?
    /// Cursor for the next older page. nil once history is exhausted.
    public private(set) var nextBeforeSeq: Int?
    public private(set) var loadingOlder = false
    public private(set) var olderError: String?
    /// A reaction or retract that failed; shown once, then dismissed.
    public private(set) var actionError: String?

    @ObservationIgnored private let chat: any ChatAPIPort
    @ObservationIgnored private let time: any TimeSource
    /// Cache read before the network answers, write-through after it. nil: REST only.
    @ObservationIgnored private let live: LiveController?
    @ObservationIgnored private var lastReadSent = 0
    @ObservationIgnored private var onActivity: (@MainActor (MessageDto, Bool) -> Void)?
    @ObservationIgnored private var onRead: (@MainActor (String) -> Void)?

    public init(conversationId: String, myUserId: String, chat: any ChatAPIPort, live: LiveController? = nil, time: any TimeSource = SystemTimeSource()) {
        self.conversationId = conversationId; self.myUserId = myUserId; self.chat = chat; self.live = live; self.time = time
    }

    /// `ChatStore` connects the sidebar: it hears about each stored message and each read mark.
    func connect(onActivity: @escaping @MainActor (MessageDto, Bool) -> Void, onRead: @escaping @MainActor (String) -> Void) {
        self.onActivity = onActivity; self.onRead = onRead
    }

    // MARK: - Derived

    public var rows: [ThreadLayout.Row] { ThreadLayout.layout(messages, myUserId: myUserId) }
    public var hasMore: Bool { nextBeforeSeq != nil }
    public var isEmpty: Bool { messages.isEmpty }
    public var names: [String: String] {
        guard let members else { return [:] }
        return DisplayNames.nameByUserId(items: members.items, formerMembers: members.formerMembers)
    }
    public var receiptSeq: Int? {
        guard let members else { return nil }
        return ThreadLayout.receiptSeq(messages, members: members.items, myUserId: myUserId)
    }
    public func seenByCount(seq: Int) -> Int {
        ThreadLayout.seenBy(members?.items ?? [], seq: seq, callerId: myUserId).count
    }

    // MARK: - Loading

    /// First page plus members. Members failing is not fatal: names fall back, receipts hide.
    public func open() async {
        load = .loading
        // Paint first from the cache; the network then confirms or corrects it.
        if messages.isEmpty, let live {
            let cached = await live.cachedMessages(conversationId: conversationId)
            if !cached.isEmpty {
                messages = MessageMerge.merge(messages, cached.map(ChatMessage.init(sent:)))
                load = .loaded
            }
        }
        async let membersResult: MemberPageDto? = try? await chat.members(conversationId: conversationId)
        do {
            let page = try await chat.messages(conversationId: conversationId, beforeSeq: nil, limit: Self.pageSize)
            messages = MessageMerge.merge(messages, page.items.map(ChatMessage.init(sent:)))
            nextBeforeSeq = page.nextBeforeSeq
            members = await membersResult
            load = .loaded
            await live?.remember(messages: page.items, conversationId: conversationId)
            await markReadIfNeeded()
        } catch {
            if Task.isCancelled { return }
            members = await membersResult
            if messages.isEmpty { load = .failed(Self.message(error)) } else { load = .loaded }
        }
    }

    public func loadOlder() async {
        guard let cursor = nextBeforeSeq, !loadingOlder, load == .loaded else { return }
        loadingOlder = true; olderError = nil
        defer { loadingOlder = false }
        do {
            let page = try await chat.messages(conversationId: conversationId, beforeSeq: cursor, limit: Self.pageSize)
            messages = MessageMerge.merge(messages, page.items.map(ChatMessage.init(sent:)))
            nextBeforeSeq = page.nextBeforeSeq
            await live?.remember(messages: page.items, conversationId: conversationId)
        } catch {
            if Task.isCancelled { return }
            olderError = Self.message(error)
        }
    }

    // MARK: - Ingest (the one door for REST responses and, from M2, socket and sync)

    /// Merges stored messages. Messages from others advance the read mark while the thread is open.
    public func ingest(_ incoming: [MessageDto]) {
        let mine = incoming.filter { $0.conversationId == conversationId }
        guard !mine.isEmpty else { return }
        messages = MessageMerge.merge(messages, mine.map(ChatMessage.init(sent:)))
        if load == .loading { return }
        Task { await markReadIfNeeded() }
    }

    /// Someone's read mark moved: the receipts come from the member list, so fetch it again.
    public func reloadMembers() async {
        if let fresh = try? await chat.members(conversationId: conversationId) { members = fresh }
    }

    /// A reaction frame carries the message's whole summary, never a delta.
    public func ingestReactions(messageId: String, reactions: [ReactionSummaryDto]) {
        guard let index = messages.firstIndex(where: { $0.serverId == messageId }) else { return }
        messages[index] = messages[index].with(reactions: reactions)
    }

    // MARK: - Sending

    /// Draws the message at once as `sending`, then becomes `sent` or `failed`. The `clientMsgId`
    /// is minted here and reused by `retry`, so a resend can never double-post (FR-4.4).
    @discardableResult
    public func send(_ rawBody: String) async -> String? {
        let body = rawBody.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else { return nil }
        let clientMsgId = Ids.newClientMsgId()
        let pending = ChatMessage(
            pendingClientMsgId: clientMsgId, conversationId: conversationId, senderId: myUserId,
            body: body, createdAt: Self.iso(time.now())
        )
        messages = MessageMerge.merge(messages, [pending])
        await deliver(clientMsgId: clientMsgId, body: body)
        return clientMsgId
    }

    /// Resends a failed message with the same `clientMsgId`.
    public func retry(clientMsgId: String) async {
        guard let message = messages.first(where: { $0.clientMsgId == clientMsgId }),
              case let .failed(_, retryable) = message.status, retryable else { return }
        replace(message.with(status: .sending))
        await deliver(clientMsgId: clientMsgId, body: message.body)
    }

    /// Drops a failed message the user gave up on.
    public func discard(clientMsgId: String) {
        guard let message = messages.first(where: { $0.clientMsgId == clientMsgId }), !message.isSent else { return }
        messages.removeAll { $0.clientMsgId == clientMsgId }
    }

    private func deliver(clientMsgId: String, body: String) async {
        do {
            let stored = try await chat.sendMessage(
                conversationId: conversationId,
                SendMessageRequest(kind: .text, body: body, clientMsgId: clientMsgId)
            )
            messages = MessageMerge.merge(messages, [ChatMessage(sent: stored)])
            onActivity?(stored, false)
            await live?.remember(messages: [stored], conversationId: conversationId)
        } catch {
            let failure = SendFailure.describe(error)
            if let message = messages.first(where: { $0.clientMsgId == clientMsgId }), !message.isSent {
                replace(message.with(status: .failed(reason: failure.reason, retryable: failure.retryable)))
            }
        }
    }

    // MARK: - Reactions and retract

    /// Tap on a code: sets it, or removes it when it is already yours. Optimistic, rolled back on failure.
    public func toggleReaction(clientMsgId: String, code: String) async {
        guard let message = messages.first(where: { $0.clientMsgId == clientMsgId }),
              message.isSent, !message.isSystem, !message.isRetracted, let serverId = message.serverId else { return }
        let before = message.reactions
        let removing = Reactions.myCode(before) == code
        replace(message.with(reactions: removing ? Reactions.removeMine(before) : Reactions.setMine(before, code: code)))
        do {
            if removing {
                try await chat.removeReaction(conversationId: conversationId, messageId: serverId)
            } else {
                try await chat.setReaction(conversationId: conversationId, messageId: serverId, code: code)
            }
        } catch {
            if let current = messages.first(where: { $0.clientMsgId == clientMsgId }) { replace(current.with(reactions: before)) }
            actionError = "Could not update the reaction. \(Self.message(error))"
        }
    }

    /// Retracts your own stored message; the server's answer replaces the row.
    public func retract(clientMsgId: String) async {
        guard let message = messages.first(where: { $0.clientMsgId == clientMsgId }),
              ThreadLayout.canRetract(message, isMine: message.senderId == myUserId), let serverId = message.serverId else { return }
        do {
            let updated = try await chat.retractMessage(conversationId: conversationId, messageId: serverId)
            messages = MessageMerge.merge(messages, [ChatMessage(sent: updated)])
            onActivity?(updated, false)
            await live?.remember(messages: [updated], conversationId: conversationId)
        } catch {
            actionError = "Could not retract the message. \(Self.message(error))"
        }
    }

    public func dismissActionError() { actionError = nil }

    // MARK: - Read marks

    private func markReadIfNeeded() async {
        let highest = messages.compactMap { $0.isSent ? $0.seq : nil }.max()
        guard let highest, highest > lastReadSent else { onRead?(conversationId); return }
        lastReadSent = highest
        onRead?(conversationId)
        try? await chat.markRead(conversationId: conversationId, seq: highest)
    }

    // MARK: - Helpers

    private func replace(_ message: ChatMessage) {
        if let index = messages.firstIndex(where: { $0.clientMsgId == message.clientMsgId }) { messages[index] = message }
    }

    private static func iso(_ date: Date) -> String {
        date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    }

    private static func message(_ error: any Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}

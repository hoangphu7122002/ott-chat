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
    /// The cache painted the thread but the network did not confirm it (offline, server error).
    /// `ChatStore` retries on select and on a socket reconnect; a successful `open` clears it.
    public private(set) var isStale = false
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
    /// Whether the person can see this thread right now (selected, app active). Read marks wait for it.
    @ObservationIgnored private var isReading: @MainActor () -> Bool = { true }
    /// Counts requests and reaction frames, and keeps the last frame of each message with the count it
    /// arrived at. A REST response that began before a frame carries older reactions for that message
    /// and must not overwrite them.
    @ObservationIgnored private var reactionClock = 0
    @ObservationIgnored private var reactionFrames: [String: (stamp: Int, reactions: [ReactionSummaryDto])] = [:]

    public init(conversationId: String, myUserId: String, chat: any ChatAPIPort, live: LiveController? = nil, time: any TimeSource = SystemTimeSource()) {
        self.conversationId = conversationId; self.myUserId = myUserId; self.chat = chat; self.live = live; self.time = time
    }

    /// `ChatStore` connects the sidebar: it hears about each stored message and each read mark.
    func connect(
        onActivity: @escaping @MainActor (MessageDto, Bool) -> Void, onRead: @escaping @MainActor (String) -> Void,
        isReading: @escaping @MainActor () -> Bool
    ) {
        self.onActivity = onActivity; self.onRead = onRead; self.isReading = isReading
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
        // A retry over a painted thread keeps showing it instead of going back to the spinner.
        if load != .loaded { load = .loading }
        // Paint first from the cache; the network then confirms or corrects it.
        if messages.isEmpty, let live {
            let cached = await live.cachedMessages(conversationId: conversationId, for: myUserId)
            if !cached.isEmpty {
                messages = MessageMerge.merge(messages, cached.map(ChatMessage.init(sent:)))
                // The cache holds only the newest messages: older ones are still a page away. Without
                // this the cursor stays nil and a failed first load could never page back.
                if nextBeforeSeq == nil, let lowest = MessageMerge.lowestKnownSeq(messages), lowest > 1 { nextBeforeSeq = lowest }
                load = .loaded
            }
        }
        async let membersResult: MemberPageDto? = try? await chat.members(conversationId: conversationId)
        let began = beginRequest()
        do {
            let page = try await chat.messages(conversationId: conversationId, beforeSeq: nil, limit: Self.pageSize)
            messages = MessageMerge.merge(messages, fresh(page.items, since: began))
            nextBeforeSeq = page.nextBeforeSeq
            members = await membersResult
            load = .loaded
            isStale = false
            await live?.remember(messages: page.items, conversationId: conversationId, for: myUserId)
            await markReadIfNeeded()
        } catch {
            if Task.isCancelled { return }
            members = await membersResult ?? members
            if messages.isEmpty { load = .failed(Self.message(error)) } else { load = .loaded; isStale = true }
        }
    }

    public func loadOlder() async {
        guard let cursor = nextBeforeSeq, !loadingOlder, load == .loaded else { return }
        loadingOlder = true; olderError = nil
        defer { loadingOlder = false }
        let began = beginRequest()
        do {
            let page = try await chat.messages(conversationId: conversationId, beforeSeq: cursor, limit: Self.pageSize)
            messages = MessageMerge.merge(messages, fresh(page.items, since: began))
            nextBeforeSeq = page.nextBeforeSeq
            await live?.remember(messages: page.items, conversationId: conversationId, for: myUserId)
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
        reactionClock += 1
        reactionFrames[messageId] = (reactionClock, reactions)
        guard let index = messages.firstIndex(where: { $0.serverId == messageId }) else { return }
        messages[index] = messages[index].with(reactions: reactions)
    }

    /// Marks the start of a REST request, for `fresh`.
    private func beginRequest() -> Int {
        reactionClock += 1
        return reactionClock
    }

    /// A page that began before a reaction frame is older than the frame: keep the reactions we hold.
    private func fresh(_ items: [MessageDto], since began: Int) -> [ChatMessage] {
        items.map { dto in
            let message = ChatMessage(sent: dto)
            guard let frame = reactionFrames[dto.id], frame.stamp > began else { return message }
            return message.with(reactions: frame.reactions)
        }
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
            await live?.remember(messages: [stored], conversationId: conversationId, for: myUserId)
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
            await live?.remember(messages: [updated], conversationId: conversationId, for: myUserId)
        } catch {
            actionError = "Could not retract the message. \(Self.message(error))"
        }
    }

    public func dismissActionError() { actionError = nil }

    // MARK: - Read marks

    /// The app became active with this thread selected: what arrived meanwhile counts as read now.
    func markReadIfReading() async {
        if load == .loaded { await markReadIfNeeded() }
    }

    /// Only while the person can see the thread: a message that lands in a thread that is open in the
    /// background (not selected, or the app inactive) stays unread until they look.
    private func markReadIfNeeded() async {
        guard isReading() else { return }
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

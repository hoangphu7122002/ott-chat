import Foundation
import OttKernel

/// What the thread draws: a message the server has stored, or one the client drew first
/// (web `model/types.ts`). `id` is the `clientMsgId`, which survives sending -> sent, so a
/// row does not flicker when the ack lands.
public struct ChatMessage: Sendable, Hashable, Identifiable {
    public enum Status: Sendable, Hashable {
        case sending
        /// The send was refused or never arrived. `retryable` says whether the same request may work.
        case failed(reason: String, retryable: Bool)
        case sent
    }

    public let clientMsgId: String
    /// Server id; nil until stored.
    public let serverId: String?
    /// Server sequence; nil until stored.
    public let seq: Int?
    public let conversationId: String
    public let senderId: String
    public let senderDisplayName: String?
    public let kind: MessageKind
    public let body: String
    public let createdAt: String
    public let status: Status
    public let reactions: [ReactionSummaryDto]
    public let retractedAt: String?
    public let system: SystemEventDto?
    public let systemPeople: [SystemPersonDto]
    public let media: MediaDto?

    public var id: String { clientMsgId }

    public var isSent: Bool { if case .sent = status { return true } else { return false } }
    public var isSystem: Bool { kind == .system }
    public var isRetracted: Bool { retractedAt != nil }

    public init(sent dto: MessageDto) {
        clientMsgId = dto.clientMsgId; serverId = dto.id; seq = dto.seq
        conversationId = dto.conversationId; senderId = dto.senderId; senderDisplayName = dto.senderDisplayName
        kind = dto.kind; body = dto.body; createdAt = dto.createdAt; status = .sent
        reactions = dto.reactions ?? []; retractedAt = dto.retractedAt
        system = dto.system; systemPeople = dto.systemPeople ?? []; media = dto.media
    }

    public init(
        pendingClientMsgId: String, conversationId: String, senderId: String, body: String,
        createdAt: String, status: Status = .sending, kind: MessageKind = .text
    ) {
        clientMsgId = pendingClientMsgId; serverId = nil; seq = nil
        self.conversationId = conversationId; self.senderId = senderId; senderDisplayName = nil
        self.kind = kind; self.body = body; self.createdAt = createdAt; self.status = status
        reactions = []; retractedAt = nil; system = nil; systemPeople = []; media = nil
    }

    private init(copying o: ChatMessage, status: Status? = nil, reactions: [ReactionSummaryDto]? = nil) {
        clientMsgId = o.clientMsgId; serverId = o.serverId; seq = o.seq; conversationId = o.conversationId
        senderId = o.senderId; senderDisplayName = o.senderDisplayName; kind = o.kind; body = o.body
        createdAt = o.createdAt; self.status = status ?? o.status; self.reactions = reactions ?? o.reactions
        retractedAt = o.retractedAt; system = o.system; systemPeople = o.systemPeople; media = o.media
    }

    public func with(status: Status) -> ChatMessage { ChatMessage(copying: self, status: status) }
    public func with(reactions: [ReactionSummaryDto]) -> ChatMessage { ChatMessage(copying: self, reactions: reactions) }
}

/// Merges messages from any source into one ordered list (web `model/merge.ts`): a sent copy
/// replaces the pending copy with its `clientMsgId`; a pending copy never overwrites a sent
/// one; duplicates collapse. Sent messages sort by `seq`, pending ones after them by time.
public enum MessageMerge {
    public static func merge(_ current: [ChatMessage], _ incoming: [ChatMessage]) -> [ChatMessage] {
        var byId: [String: ChatMessage] = [:]
        for message in current { byId[message.clientMsgId] = message }
        for message in incoming {
            if let existing = byId[message.clientMsgId], existing.isSent, !message.isSent { continue }
            byId[message.clientMsgId] = message
        }
        return byId.values.sorted(by: order)
    }

    static func order(_ a: ChatMessage, _ b: ChatMessage) -> Bool {
        switch (a.seq, b.seq) {
        case let (x?, y?): return x < y
        case (_?, nil): return true
        case (nil, _?): return false
        case (nil, nil): return a.createdAt < b.createdAt
        }
    }
}

import Foundation
import OttKernel

/// What a conversation view draws, and what sync and the cache exchange: a message the server has
/// stored (`status == .sent`, `serverId` and `seq` set) or one the client drew first
/// (`.sending` / `.failed`, no `serverId`, no `seq`). Mirrors the web `ChatMessage`
/// (`clients/web/src/modules/chat/model/types.ts`).
///
/// `id` is the `clientMsgId`, which survives sending -> sent, so a row does not flicker when the
/// ack lands. `MessageMerge.merge` is the one function that decides which copy a list holds.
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
    public let retractedReason: String?
    public let system: SystemEventDto?
    public let systemPeople: [SystemPersonDto]
    public let media: MediaDto?
    public let poll: PollDto?

    public var id: String { clientMsgId }

    public var isSent: Bool { if case .sent = status { return true } else { return false } }
    public var isSending: Bool { if case .sending = status { return true } else { return false } }
    public var isSystem: Bool { kind == .system }
    public var isRetracted: Bool { retractedAt != nil }

    public init(sent dto: MessageDto) {
        clientMsgId = dto.clientMsgId; serverId = dto.id; seq = dto.seq
        conversationId = dto.conversationId; senderId = dto.senderId; senderDisplayName = dto.senderDisplayName
        kind = dto.kind; body = dto.body; createdAt = dto.createdAt; status = .sent
        reactions = dto.reactions ?? []; retractedAt = dto.retractedAt; retractedReason = dto.retractedReason
        system = dto.system; systemPeople = dto.systemPeople ?? []; media = dto.media; poll = dto.poll
    }

    /// A message drawn before the server has acknowledged it. No `serverId` and no `seq` yet:
    /// `clientMsgId` is the only thing that recognises it again once the server answers.
    public init(
        pendingClientMsgId: String, conversationId: String, senderId: String, body: String,
        createdAt: String, status: Status = .sending, kind: MessageKind = .text, media: MediaDto? = nil
    ) {
        clientMsgId = pendingClientMsgId; serverId = nil; seq = nil
        self.conversationId = conversationId; self.senderId = senderId; senderDisplayName = nil
        self.kind = kind; self.body = body; self.createdAt = createdAt; self.status = status
        reactions = []; retractedAt = nil; retractedReason = nil; system = nil; systemPeople = []; self.media = media; poll = nil
    }

    private init(copying o: ChatMessage, status: Status? = nil, reactions: [ReactionSummaryDto]? = nil, poll: PollDto?? = nil) {
        clientMsgId = o.clientMsgId; serverId = o.serverId; seq = o.seq; conversationId = o.conversationId
        senderId = o.senderId; senderDisplayName = o.senderDisplayName; kind = o.kind; body = o.body
        createdAt = o.createdAt; self.status = status ?? o.status; self.reactions = reactions ?? o.reactions
        retractedAt = o.retractedAt; retractedReason = o.retractedReason
        system = o.system; systemPeople = o.systemPeople; media = o.media
        self.poll = poll ?? o.poll
    }

    public func with(status: Status) -> ChatMessage { ChatMessage(copying: self, status: status) }
    public func with(reactions: [ReactionSummaryDto]) -> ChatMessage { ChatMessage(copying: self, reactions: reactions) }

    public func with(poll: PollDto) -> ChatMessage { ChatMessage(copying: self, poll: .some(poll)) }

    /// The stored message, for the cache; nil while still pending.
    public var sentMessage: MessageDto? {
        guard isSent, let serverId, let seq else { return nil }
        return MessageDto(
            id: serverId, conversationId: conversationId, senderId: senderId, senderDisplayName: senderDisplayName,
            kind: kind, body: body, clientMsgId: clientMsgId, seq: seq, createdAt: createdAt,
            media: media, poll: poll, system: system, systemPeople: systemPeople.isEmpty ? nil : systemPeople,
            reactions: reactions.isEmpty ? nil : reactions, retractedAt: retractedAt, retractedReason: retractedReason
        )
    }
}

import Foundation

/// What the server pushes down the WebSocket (`services/chat/contract/api/socket.ts`). Every frame
/// carries the same DTO the HTTP route returns. Discriminated by `type`, additive only: an unknown
/// type decodes to `.unknown`, never an error.
public enum SocketFrame: Sendable, Hashable, Decodable {
    case message(MessageDto)
    /// The message's whole reaction summary, not a delta.
    case reaction(conversationId: String, messageId: String, reactions: [ReactionSummaryDto])
    /// The poll's whole tally for this reader, not a delta (FR-5.17).
    case poll(conversationId: String, messageId: String, poll: PollDto)
    /// A read high-water mark moved.
    case read(conversationId: String, userId: String, lastReadSeq: Int)
    /// A friend's first connection opened or last one closed (FR-3.10, D-181; amends D-10). Sent only to
    /// their online friends, never across a block or a hidden last seen. A state: applying it twice changes nothing.
    case presence(userId: String, online: Bool)
    /// Never stored (D-11).
    case typing(conversationId: String, userId: String)
    case unknown(type: String)

    private enum Key: String, CodingKey {
        case type, message, conversationId, messageId, reactions, poll, userId, lastReadSeq, online
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        let type = try c.decode(String.self, forKey: .type)
        switch type {
        case "message":
            self = .message(try c.decode(MessageDto.self, forKey: .message))
        case "reaction":
            self = .reaction(
                conversationId: try c.decode(String.self, forKey: .conversationId),
                messageId: try c.decode(String.self, forKey: .messageId),
                reactions: try c.decode([ReactionSummaryDto].self, forKey: .reactions)
            )
        case "poll":
            self = .poll(
                conversationId: try c.decode(String.self, forKey: .conversationId),
                messageId: try c.decode(String.self, forKey: .messageId),
                poll: try c.decode(PollDto.self, forKey: .poll)
            )
        case "read":
            self = .read(
                conversationId: try c.decode(String.self, forKey: .conversationId),
                userId: try c.decode(String.self, forKey: .userId),
                lastReadSeq: try c.decode(Int.self, forKey: .lastReadSeq)
            )
        case "presence":
            self = .presence(userId: try c.decode(String.self, forKey: .userId), online: try c.decode(Bool.self, forKey: .online))
        case "typing":
            self = .typing(conversationId: try c.decode(String.self, forKey: .conversationId), userId: try c.decode(String.self, forKey: .userId))
        default:
            self = .unknown(type: type)
        }
    }
}

/// What the client sends up the socket. A separate type from `SocketFrame` on purpose: the server
/// adds `userId` to typing from the authenticated connection, so the client never sends one.
public enum ClientFrame: Sendable, Hashable, Encodable {
    /// "I am still here" (D-10). Carries nothing; arriving at all is the signal.
    case heartbeat
    /// "I am typing in this conversation" (D-11). The server rate-limits it.
    case typing(conversationId: String)

    private enum Key: String, CodingKey { case type, conversationId }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        switch self {
        case .heartbeat:
            try c.encode("heartbeat", forKey: .type)
        case let .typing(conversationId):
            try c.encode("typing", forKey: .type)
            try c.encode(conversationId, forKey: .conversationId)
        }
    }
}

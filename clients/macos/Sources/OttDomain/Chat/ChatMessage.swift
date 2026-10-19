import Foundation

/// A message drawn before the server has acknowledged it. No `id` and no `seq` yet: `clientMsgId`
/// is the only thing that recognises it again once the server answers. Mirrors the web
/// `SendingMessage` (`clients/web/src/modules/chat/model/types.ts`).
public struct SendingMessage: Sendable, Hashable {
    public let clientMsgId: String
    public let conversationId: String
    public let senderId: String
    public let kind: MessageKind
    public let body: String
    public let createdAt: String

    public init(clientMsgId: String, conversationId: String, senderId: String, kind: MessageKind, body: String, createdAt: String) {
        self.clientMsgId = clientMsgId; self.conversationId = conversationId; self.senderId = senderId
        self.kind = kind; self.body = body; self.createdAt = createdAt
    }
}

/// What a conversation view renders: `sending` until the server's answer for that `clientMsgId`
/// arrives, then `sent`. `MessageMerge.merge` is the one function that decides which it is.
public enum ChatMessage: Sendable, Hashable {
    case sending(SendingMessage)
    case sent(MessageDto)

    public var clientMsgId: String {
        switch self {
        case let .sending(message): message.clientMsgId
        case let .sent(message): message.clientMsgId
        }
    }

    /// The server `seq`, or nil for a message still sending.
    public var seq: Int? {
        if case let .sent(message) = self { message.seq } else { nil }
    }

    public var sentMessage: MessageDto? {
        if case let .sent(message) = self { message } else { nil }
    }
}

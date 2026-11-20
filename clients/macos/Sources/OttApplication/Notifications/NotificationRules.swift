import Foundation
import OttDomain

/// The pure decision: does this incoming message earn a banner?
public enum NotificationRules {
    public enum SkipReason: Sendable, Equatable {
        case ownMessage
        case systemMessage
        case retracted
        case muted
        /// The app is frontmost and this conversation is the one on screen.
        case visibleAndActive
    }

    public enum Decision: Sendable, Equatable {
        case post
        case skip(SkipReason)
    }

    /// Post only when the app is inactive, or the conversation is not the open one.
    ///
    /// `muted`: `ConversationDto` has no per-conversation mute field yet, so callers pass false.
    /// TODO(epic #68): read the real flag from the conversation once the contract carries it.
    public static func decide(
        message: MessageDto,
        currentUserId: String?,
        appIsActive: Bool,
        openConversationId: String?,
        muted: Bool = false
    ) -> Decision {
        if let currentUserId, message.senderId == currentUserId { return .skip(.ownMessage) }
        if case .system = message.kind { return .skip(.systemMessage) }
        if message.isRetracted { return .skip(.retracted) }
        if muted { return .skip(.muted) }
        if appIsActive, openConversationId == message.conversationId { return .skip(.visibleAndActive) }
        return .post
    }

    /// Banner text. Groups prefix the sender; media shows a label instead of a blank body.
    public static func content(for message: MessageDto, conversationTitle: String, isGroup: Bool) -> NotificationContent {
        let text: String
        switch message.kind {
        case .text: text = message.body
        case .image: text = "Sent a photo"
        case .video: text = "Sent a video"
        case .document: text = message.media?.filename.map { "Sent \($0)" } ?? "Sent a document"
        case .poll: text = message.body.isEmpty ? "Sent a poll" : "Poll: \(message.body)"
        case .system, .unknown: text = message.body.isEmpty ? "New message" : message.body
        }
        let body: String
        if isGroup, let sender = message.senderDisplayName, !sender.isEmpty {
            body = "\(sender): \(text)"
        } else {
            body = text
        }
        return NotificationContent(
            conversationId: message.conversationId, messageId: message.id,
            title: conversationTitle, body: body
        )
    }
}

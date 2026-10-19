import Foundation

public enum NotificationAuthorization: Sendable, Equatable {
    case notDetermined
    case granted
    case denied
}

/// What a banner shows. `conversationId` travels in the payload so a tap can route (L5/M5).
public struct NotificationContent: Sendable, Equatable {
    public let conversationId: String
    public let messageId: String
    public let title: String
    public let body: String
    public init(conversationId: String, messageId: String, title: String, body: String) {
        self.conversationId = conversationId; self.messageId = messageId; self.title = title; self.body = body
    }
}

/// System notifications. The adapter uses `UserNotifications`. Authorization is requested on
/// the first notification that would be shown, never at launch.
public protocol NotificationPort: Sendable {
    func authorization() async -> NotificationAuthorization
    /// Shows the system prompt. Returns whether the user granted it.
    func requestAuthorization() async -> Bool
    func post(_ content: NotificationContent) async
    /// Clears banners for a conversation once it is read.
    func removeDelivered(conversationId: String) async
    /// The `conversationId` of each tapped banner. Buffered, so a tap that launched the app is
    /// not lost before the store subscribes.
    var taps: AsyncStream<String> { get }
}

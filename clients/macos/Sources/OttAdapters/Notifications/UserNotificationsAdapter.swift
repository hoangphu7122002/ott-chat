import Foundation
import OttApplication
@preconcurrency import UserNotifications

/// `NotificationPort` over `UserNotifications`. The payload's `userInfo` carries the
/// conversation id; a tap is published on `taps`.
///
/// `UNUserNotificationCenter.current()` traps outside an app bundle (`swift test`, the snapshot
/// tool), so the center is only touched on use and `install()` is a no-op without a bundle id.
public final class UserNotificationsAdapter: NSObject, NotificationPort, UNUserNotificationCenterDelegate, @unchecked Sendable {
    static let conversationKey = "conversationId"

    public let taps: AsyncStream<String>
    private let tapContinuation: AsyncStream<String>.Continuation

    public override init() {
        (taps, tapContinuation) = AsyncStream.makeStream(of: String.self, bufferingPolicy: .unbounded)
        super.init()
    }

    /// Becomes the center's delegate. Call once at launch: it does not ask for permission, but it
    /// must be set before the app finishes launching to receive the tap that started it.
    public func install() {
        guard Bundle.main.bundleIdentifier != nil else { return }
        UNUserNotificationCenter.current().delegate = self
    }

    private var center: UNUserNotificationCenter? {
        Bundle.main.bundleIdentifier == nil ? nil : UNUserNotificationCenter.current()
    }

    public func authorization() async -> NotificationAuthorization {
        guard let center else { return .denied }
        let settings = await center.notificationSettings()
        switch settings.authorizationStatus {
        case .notDetermined: return .notDetermined
        case .authorized, .provisional, .ephemeral: return .granted
        default: return .denied
        }
    }

    public func requestAuthorization() async -> Bool {
        guard let center else { return false }
        return (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
    }

    public func post(_ content: NotificationContent) async {
        guard let center else { return }
        let payload = UNMutableNotificationContent()
        payload.title = content.title
        payload.body = content.body
        payload.sound = .default
        payload.threadIdentifier = content.conversationId
        payload.userInfo = [Self.conversationKey: content.conversationId]
        let request = UNNotificationRequest(identifier: content.messageId, content: payload, trigger: nil)
        try? await center.add(request)
    }

    public func removeDelivered(conversationId: String) async {
        guard let center else { return }
        let delivered = await center.deliveredNotifications()
        let ids = delivered
            .filter { $0.request.content.threadIdentifier == conversationId }
            .map(\.request.identifier)
        if !ids.isEmpty { center.removeDeliveredNotifications(withIdentifiers: ids) }
    }

    // MARK: - UNUserNotificationCenterDelegate

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
              let id = response.notification.request.content.userInfo[Self.conversationKey] as? String
        else { return }
        tapContinuation.yield(id)
    }

    /// Shown even while the app is frontmost: the rules already decided it should be (another
    /// conversation is open).
    public func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }
}

import Foundation
import OttAdapters
import OttApplication

/// M5: the Mac shell around the chat. Notifications, Dock badge, global hotkey, launch at login,
/// the quick-reply panel and the activation events. Wired here, the only place that may import
/// adapters.
///
/// Wired by `AppModel` (the chat store feeds `badge`, `notifications` and `navigation`);
/// `start()` runs once from the launch path.
@MainActor
final class ShellComposition {
    let navigation: NavigationStore
    let activation: any ActivationPort
    let notifications: NotificationStore
    let badge: BadgeStore
    let hotkey: HotkeyStore
    let launchAtLogin: LaunchAtLoginStore
    let quickReply: QuickReplyStore
    let quickReplyPresenter: QuickReplyPresenter

    private let notificationAdapter: UserNotificationsAdapter
    private let activationObserver: ActivationObserver
    private var started = false

    init(sender: any TextMessageSenderPort, currentUserId: @escaping @MainActor () -> String?) {
        let navigation = NavigationStore(revealMainWindow: { MainWindowController.reveal() })
        let activationObserver = ActivationObserver()
        let notificationAdapter = UserNotificationsAdapter()
        let quickReply = QuickReplyStore(sender: sender)

        self.navigation = navigation
        self.activationObserver = activationObserver
        self.activation = activationObserver
        self.notificationAdapter = notificationAdapter
        self.notifications = NotificationStore(
            port: notificationAdapter, navigation: navigation, activation: activationObserver, currentUserId: currentUserId
        )
        self.badge = BadgeStore(port: DockBadgeAdapter())
        self.hotkey = HotkeyStore(port: CarbonHotkeyAdapter(), onPress: { MainWindowController.toggle() })
        self.launchAtLogin = LaunchAtLoginStore(port: SMLoginItemAdapter())
        self.quickReply = quickReply
        self.quickReplyPresenter = QuickReplyPresenter(store: quickReply)
    }

    /// Call once at launch. Asks for no permission: notification authorization waits for the
    /// first message that needs it.
    func start() {
        guard !started else { return }
        started = true
        notificationAdapter.install()
        activationObserver.start()
        hotkey.enable()
        launchAtLogin.refresh()
    }
}

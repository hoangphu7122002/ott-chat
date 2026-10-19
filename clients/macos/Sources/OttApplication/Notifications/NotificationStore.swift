import Foundation
import Observation
import OttDomain

/// Turns incoming messages into banners and banner taps into navigation.
///
/// M2 calls `messageArrived` for each message that arrives live (socket push or sync), not for
/// history. The store decides whether to post (`NotificationRules`).
@MainActor
@Observable
public final class NotificationStore {
    public private(set) var authorization: NotificationAuthorization = .notDetermined

    @ObservationIgnored private let port: any NotificationPort
    @ObservationIgnored private let navigation: NavigationStore
    @ObservationIgnored private let activation: any ActivationPort
    @ObservationIgnored private let currentUserId: @MainActor () -> String?
    @ObservationIgnored private var tapTask: Task<Void, Never>?
    @ObservationIgnored private var requestedOnce = false

    public init(
        port: any NotificationPort,
        navigation: NavigationStore,
        activation: any ActivationPort,
        currentUserId: @escaping @MainActor () -> String?
    ) {
        self.port = port
        self.navigation = navigation
        self.activation = activation
        self.currentUserId = currentUserId
        let taps = port.taps
        tapTask = Task { [weak self] in
            for await conversationId in taps {
                guard let self else { return }
                self.navigation.open(conversationId)
            }
        }
    }

    deinit { tapTask?.cancel() }

    public func messageArrived(_ message: MessageDto, conversationTitle: String, isGroup: Bool, muted: Bool = false) async {
        let decision = NotificationRules.decide(
            message: message, currentUserId: currentUserId(),
            appIsActive: activation.isAppActive, openConversationId: navigation.selectedConversationId, muted: muted
        )
        guard decision == .post else { return }
        guard await ensureAuthorized() else { return }
        await port.post(NotificationRules.content(for: message, conversationTitle: conversationTitle, isGroup: isGroup))
    }

    /// Call when a conversation is opened or read, so its old banners go away.
    public func conversationRead(_ conversationId: String) async {
        await port.removeDelivered(conversationId: conversationId)
    }

    /// First need: ask once. A denial is re-read from the system each time, so a grant made in
    /// System Settings takes effect (L4: the app cannot grant it itself).
    private func ensureAuthorized() async -> Bool {
        if authorization != .granted {
            authorization = await port.authorization()
        }
        if authorization == .notDetermined, !requestedOnce {
            requestedOnce = true
            authorization = await port.requestAuthorization() ? .granted : .denied
        }
        return authorization == .granted
    }
}

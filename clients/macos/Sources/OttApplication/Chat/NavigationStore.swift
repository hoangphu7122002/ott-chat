import Foundation
import Observation

/// Which conversation the main window shows, and the one way to ask for one from outside the
/// window (a tapped notification, a deep link). M3's views bind to `selectedConversationId`.
@MainActor
@Observable
public final class NavigationStore {
    public private(set) var selectedConversationId: String?

    @ObservationIgnored private let revealMainWindow: @MainActor () -> Void

    /// `revealMainWindow` brings the main window to the front; the composition root passes the
    /// AppKit side, tests pass a counter.
    public init(revealMainWindow: @escaping @MainActor () -> Void = {}) {
        self.revealMainWindow = revealMainWindow
    }

    /// Selects `conversationId` and brings the main window forward. Used by notification taps.
    public func open(_ conversationId: String) {
        selectedConversationId = conversationId
        revealMainWindow()
    }

    /// Selection from inside the window (sidebar click): no window change.
    public func select(_ conversationId: String?) {
        selectedConversationId = conversationId
    }

    public func close() { selectedConversationId = nil }

    public func isOpen(_ conversationId: String) -> Bool { selectedConversationId == conversationId }
}

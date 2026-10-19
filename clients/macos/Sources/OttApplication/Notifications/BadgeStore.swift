import Foundation
import Observation
import OttDomain

/// The Dock tile badge. Implemented by `DockBadgeAdapter`.
@MainActor
public protocol BadgePort: AnyObject {
    /// `nil` clears the badge.
    func setBadge(_ label: String?)
}

/// Pure badge computation.
public enum BadgeRules {
    /// Total unread across conversations. A negative count from the server counts as zero.
    public static func total(_ conversations: [ConversationDto]) -> Int {
        conversations.reduce(0) { $0 + max(0, $1.unreadCount) }
    }

    /// `nil` for zero, "99+" above 99.
    public static func label(for total: Int) -> String? {
        switch total {
        case ..<1: nil
        case 1...99: String(total)
        default: "99+"
        }
    }
}

/// Keeps the Dock badge equal to the unread total. M2's conversation-list store calls `update`
/// whenever its list changes; the port is only touched when the label differs (L9: no redraw
/// for nothing).
@MainActor
@Observable
public final class BadgeStore {
    public private(set) var total = 0
    public private(set) var label: String?

    @ObservationIgnored private let port: any BadgePort
    @ObservationIgnored private var applied = false

    public init(port: any BadgePort) { self.port = port }

    public func update(conversations: [ConversationDto]) {
        update(total: BadgeRules.total(conversations))
    }

    public func update(total newTotal: Int) {
        let newLabel = BadgeRules.label(for: newTotal)
        total = newTotal
        guard !applied || newLabel != label else { return }
        applied = true
        label = newLabel
        port.setBadge(newLabel)
    }

    /// Sign-out: nothing to show.
    public func clear() { update(total: 0) }
}

import AppKit
import OttApplication

/// `BadgePort` on the Dock tile.
@MainActor
public final class DockBadgeAdapter: BadgePort {
    public init() {}

    public func setBadge(_ label: String?) {
        NSApplication.shared.dockTile.badgeLabel = label
    }
}

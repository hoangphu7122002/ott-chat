#if os(macOS)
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
#else
import OttApplication

/// iOS: the app icon badge is I1's job; no-op here.
@MainActor
public final class DockBadgeAdapter: BadgePort {
    public init() {}
    public func setBadge(_ label: String?) {}
}
#endif

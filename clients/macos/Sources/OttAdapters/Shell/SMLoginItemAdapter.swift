#if os(macOS)
import Foundation
import OttApplication
import ServiceManagement

/// `LoginItemPort` over `SMAppService.mainApp` (L8).
public struct SMLoginItemAdapter: LoginItemPort {
    public init() {}

    public var status: LoginItemStatus {
        switch SMAppService.mainApp.status {
        case .enabled: .enabled
        case .notRegistered: .disabled
        case .requiresApproval: .requiresApproval
        case .notFound: .unavailable
        @unknown default: .unavailable
        }
    }

    public func setEnabled(_ enabled: Bool) throws {
        if enabled {
            try SMAppService.mainApp.register()
        } else {
            try SMAppService.mainApp.unregister()
        }
    }

    public func openSettings() {
        SMAppService.openSystemSettingsLoginItems()
    }
}
#else
import OttApplication

/// iOS has no login items: unavailable.
public struct SMLoginItemAdapter: LoginItemPort {
    public init() {}
    public var status: LoginItemStatus { .unavailable }
    public func setEnabled(_ enabled: Bool) throws {}
    public func openSettings() {}
}
#endif

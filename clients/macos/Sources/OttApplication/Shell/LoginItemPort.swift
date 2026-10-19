import Foundation
import Observation

public enum LoginItemStatus: Sendable, Equatable {
    case enabled
    case disabled
    /// Registered, but the user must approve it in System Settings > Login Items.
    case requiresApproval
    /// The app is not in a place macOS accepts (not a bundled app).
    case unavailable
}

/// Launch at login. The adapter uses `SMAppService.mainApp` (L8).
public protocol LoginItemPort: Sendable {
    var status: LoginItemStatus { get }
    func setEnabled(_ enabled: Bool) throws
    /// Opens System Settings at Login Items (L4: the app can only open the page).
    func openSettings()
}

/// The settings toggle's state.
@MainActor
@Observable
public final class LaunchAtLoginStore {
    public private(set) var status: LoginItemStatus
    public private(set) var errorMessage: String?

    @ObservationIgnored private let port: any LoginItemPort

    public init(port: any LoginItemPort) {
        self.port = port
        self.status = port.status
    }

    /// The toggle is on when registered, including while waiting for approval.
    public var isOn: Bool { status == .enabled || status == .requiresApproval }
    public var canToggle: Bool { status != .unavailable }

    public func setEnabled(_ enabled: Bool) {
        errorMessage = nil
        do {
            try port.setEnabled(enabled)
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
        status = port.status
    }

    /// The user may change it in System Settings while the app runs.
    public func refresh() { status = port.status }

    public func openSettings() { port.openSettings() }
}

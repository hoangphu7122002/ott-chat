import Foundation

/// What the OS tells the app about its own lifecycle. M2's `SyncStore` runs `/sync` on
/// `.appDidBecomeActive` and `.macDidWake`; `SocketStore` reconnects on the same (plan L9:
/// event-driven, never polling).
public enum ActivationEvent: Sendable, Equatable {
    case appDidBecomeActive
    case appDidResignActive
    case macDidWake
}

/// Implemented by `ActivationObserver`. Several stores subscribe, so each `events()` call returns
/// its own stream.
@MainActor
public protocol ActivationPort: AnyObject {
    var isAppActive: Bool { get }
    func events() -> AsyncStream<ActivationEvent>
}

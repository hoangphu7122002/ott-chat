#if os(macOS)
import AppKit
import OttApplication
import OttKernel

/// `ActivationPort` over AppKit and NSWorkspace notifications: the app became or resigned
/// active, the Mac woke from sleep. Event-driven only (L9).
@MainActor
public final class ActivationObserver: ActivationPort {
    public private(set) var isAppActive: Bool
    private let hub = Broadcaster<ActivationEvent>()
    private var tokens: [(center: NotificationCenter, token: any NSObjectProtocol)] = []

    public init() {
        isAppActive = NSRunningApplication.current.isActive
    }

    public func events() -> AsyncStream<ActivationEvent> { hub.subscribe() }

    /// Starts listening. Call once at launch; `stop()` is for tests.
    public func start() {
        guard tokens.isEmpty else { return }
        observe(NotificationCenter.default, NSApplication.didBecomeActiveNotification, .appDidBecomeActive)
        observe(NotificationCenter.default, NSApplication.didResignActiveNotification, .appDidResignActive)
        observe(NSWorkspace.shared.notificationCenter, NSWorkspace.didWakeNotification, .macDidWake)
    }

    public func stop() {
        for entry in tokens { entry.center.removeObserver(entry.token) }
        tokens.removeAll()
    }

    /// Feeds an event without the OS (tests).
    public func emit(_ event: ActivationEvent) {
        switch event {
        case .appDidBecomeActive: isAppActive = true
        case .appDidResignActive: isAppActive = false
        case .macDidWake: break
        }
        hub.send(event)
    }

    private func observe(_ center: NotificationCenter, _ name: Notification.Name, _ event: ActivationEvent) {
        let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.emit(event) }
        }
        tokens.append((center, token))
    }
}
#else
import OttApplication

/// iOS: no activation source wired yet (I1); a quiet stream.
@MainActor
public final class ActivationObserver: ActivationPort {
    public private(set) var isAppActive: Bool = true
    public init() {}
    public func events() -> AsyncStream<ActivationEvent> { AsyncStream { _ in } }
    public func start() {}
}
#endif

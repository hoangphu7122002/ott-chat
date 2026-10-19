import AppKit
import Foundation
import Network
import OttApplication

/// `SystemSignalsPort` from the OS: `NWPathMonitor` for the network, `NSWorkspace` for wake from
/// sleep, `NSApplication` for activation. All callbacks, no timers.
///
/// The network signal fires on a change only: `networkUp` when the path goes from unsatisfied to
/// satisfied, `networkDown` the other way. The first path report just records the starting state.
public final class SystemSignalsAdapter: SystemSignalsPort, @unchecked Sendable {
    public let signals: AsyncStream<SystemSignal>
    private let continuation: AsyncStream<SystemSignal>.Continuation
    private let monitor = NWPathMonitor()
    private let monitorQueue = DispatchQueue(label: "vn.phufamily.ottchat.network-path")
    private var observers: [(center: NotificationCenter, token: any NSObjectProtocol)] = []

    public init() {
        (signals, continuation) = AsyncStream.makeStream(of: SystemSignal.self, bufferingPolicy: .bufferingNewest(16))
        let continuation = self.continuation

        // Only touched on `monitorQueue`.
        nonisolated(unsafe) var lastSatisfied: Bool?
        monitor.pathUpdateHandler = { path in
            let satisfied = path.status == .satisfied
            defer { lastSatisfied = satisfied }
            guard let previous = lastSatisfied, previous != satisfied else { return }
            continuation.yield(satisfied ? .networkUp : .networkDown)
        }
        monitor.start(queue: monitorQueue)

        func observe(_ center: NotificationCenter, _ name: Notification.Name, _ signal: SystemSignal) {
            let token = center.addObserver(forName: name, object: nil, queue: nil) { _ in continuation.yield(signal) }
            observers.append((center, token))
        }
        observe(NSWorkspace.shared.notificationCenter, NSWorkspace.didWakeNotification, .wake)
        observe(.default, NSApplication.didBecomeActiveNotification, .activated)
        observe(.default, NSApplication.didResignActiveNotification, .deactivated)
    }

    deinit {
        monitor.cancel()
        for observer in observers { observer.center.removeObserver(observer.token) }
        continuation.finish()
    }
}

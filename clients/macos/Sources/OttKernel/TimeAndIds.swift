import Foundation

/// The current time, injected so expiry logic is testable. No I/O, no business meaning.
public protocol TimeSource: Sendable {
    func now() -> Date
}

public struct SystemTimeSource: TimeSource {
    public init() {}
    public func now() -> Date { Date() }
}

/// A fixed or adjustable clock for tests and previews.
public final class ManualTimeSource: TimeSource, @unchecked Sendable {
    private let lock = NSLock()
    private var current: Date
    public init(_ start: Date = Date(timeIntervalSince1970: 0)) { current = start }
    public func now() -> Date { lock.withLock { current } }
    public func advance(by seconds: TimeInterval) { lock.withLock { current = current.addingTimeInterval(seconds) } }
}

/// Waiting, injected so backoff and heartbeat timing are testable without real delays.
public protocol Sleeper: Sendable {
    /// Throws `CancellationError` when the surrounding task is cancelled.
    func sleep(for duration: Duration) async throws
}

public struct SystemSleeper: Sleeper {
    public init() {}
    public func sleep(for duration: Duration) async throws { try await Task.sleep(for: duration) }
}

/// Opaque ids the client mints itself.
public enum Ids {
    /// A fresh `clientMsgId` for an optimistic send (idempotency key, FR-4.4).
    public static func newClientMsgId() -> String { UUID().uuidString.lowercased() }
}

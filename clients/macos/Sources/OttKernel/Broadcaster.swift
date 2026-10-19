import Foundation

/// Fans one event source out to any number of `AsyncStream` subscribers. An `AsyncStream` has a
/// single consumer, so a port that several stores listen to (activation, wake) hands out one
/// stream per subscriber instead. No I/O, no business meaning.
public final class Broadcaster<Element: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private var continuations: [UUID: AsyncStream<Element>.Continuation] = [:]

    public init() {}

    /// A new stream that receives every element sent from now on. Dropping the stream
    /// unsubscribes it.
    public func subscribe() -> AsyncStream<Element> {
        let id = UUID()
        return AsyncStream { continuation in
            lock.withLock { continuations[id] = continuation }
            continuation.onTermination = { [weak self] _ in
                guard let self else { return }
                self.lock.withLock { _ = self.continuations.removeValue(forKey: id) }
            }
        }
    }

    public func send(_ element: Element) {
        let targets = lock.withLock { Array(continuations.values) }
        for continuation in targets { continuation.yield(element) }
    }

    public var subscriberCount: Int { lock.withLock { continuations.count } }
}

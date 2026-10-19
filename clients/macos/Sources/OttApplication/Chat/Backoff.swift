import Foundation

/// Reconnect delays: 0.5s, 1s, 2s, 4s ... capped at 30s (the web `backoffDelayMs`), with jitter so
/// a thousand clients dropped by one outage do not come back in the same second.
///
/// The delay for `attempt` is `base * 2^attempt`, capped, then reduced by up to `jitter` of itself:
/// with the default 0.5 the wait is between half of that and all of it. Pure: the randomness is
/// an argument.
public struct Backoff: Sendable, Equatable {
    public let base: Double
    public let cap: Double
    public let jitter: Double

    public init(base: Double = 0.5, cap: Double = 30, jitter: Double = 0.5) {
        self.base = base; self.cap = cap; self.jitter = min(max(jitter, 0), 1)
    }

    public static let standard = Backoff()

    /// The un-jittered ceiling for an attempt (0-based).
    public func ceiling(attempt: Int) -> Double {
        guard attempt >= 0 else { return base }
        // 2^attempt overflows a Double only far beyond the cap; clamp the exponent first.
        return min(cap, base * pow(2, Double(min(attempt, 60))))
    }

    /// `random` is in [0, 1). 0 gives the full ceiling, values near 1 give `ceiling * (1 - jitter)`.
    public func delay(attempt: Int, random: Double) -> Duration {
        let r = min(max(random, 0), 1)
        return .seconds(ceiling(attempt: attempt) * (1 - jitter * r))
    }
}

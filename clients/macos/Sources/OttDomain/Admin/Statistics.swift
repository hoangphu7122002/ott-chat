import Foundation

// Pure statistics rules. Mirrors clients/admin/src/modules/analytics/model (windows, days, series, labels).

/// The windows the range picker offers. A window is a number of days the client turns into `from`/`to`.
public enum StatisticsWindow: Int, Sendable, Hashable, CaseIterable, Identifiable {
    case days7 = 7, days30 = 30, days90 = 90
    public var id: Int { rawValue }
    public var days: Int { rawValue }
    public static let `default`: StatisticsWindow = .days30
}

/// Inclusive UTC `YYYY-MM-DD` range.
public struct DayRange: Sendable, Hashable {
    public let from: String
    public let to: String
    public init(from: String, to: String) { self.from = from; self.to = to }
}

public enum UtcDays {
    private static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }

    /// `YYYY-MM-DD` of `date`, read as a UTC calendar day, never the reader's local day.
    public static func string(_ date: Date) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// Midnight UTC of a `YYYY-MM-DD` day, nil when malformed.
    public static func date(_ day: String) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(timeZone: calendar.timeZone, year: parts[0], month: parts[1], day: parts[2]))
    }

    /// The `count` UTC days ending at `end` (inclusive), oldest first.
    public static func days(_ count: Int, endingAt end: Date) -> [String] {
        guard count > 0 else { return [] }
        let endDay = date(string(end)) ?? end
        return (0..<count).map { index in
            string(calendar.date(byAdding: .day, value: -(count - 1 - index), to: endDay) ?? endDay)
        }
    }

    public static func range(days count: Int, endingAt end: Date) -> DayRange {
        let all = days(count, endingAt: end)
        return DayRange(from: all.first ?? string(end), to: all.last ?? string(end))
    }

    /// Exactly `count` points, one per UTC day, none missing (the server already fills; this is the guard).
    public static func fillGaps(_ points: [DailyCountDto], days count: Int, endingAt end: Date) -> [DailyCountDto] {
        let byDay = Dictionary(points.map { ($0.day, $0) }, uniquingKeysWith: { first, _ in first })
        return days(count, endingAt: end).map { byDay[$0] ?? DailyCountDto(day: $0, count: 0) }
    }
}

/// One day-series figure: the window on screen and the equally long window before it.
public struct DailySeries: Sendable, Hashable {
    public let points: [DailyCountDto]
    public let previous: [DailyCountDto]
    public init(points: [DailyCountDto], previous: [DailyCountDto]) { self.points = points; self.previous = previous }

    /// Splits a `2 x days` series into the window on screen and the one before it.
    public static func split(_ points: [DailyCountDto], days: Int) -> DailySeries {
        DailySeries(points: Array(points.suffix(days)), previous: Array(points.prefix(max(points.count - days, 0))))
    }

    /// Everything that happened in the window (messages, sign-ups).
    public var total: Int { Self.total(of: points) }
    public var previousTotal: Int { Self.total(of: previous) }
    /// The busiest day. Ties go to the earliest. DAU must never be summed; use this.
    public var peak: DailyCountDto? { Self.peak(of: points) }
    public var previousPeak: DailyCountDto? { Self.peak(of: previous) }

    public static func total(of points: [DailyCountDto]) -> Int { points.reduce(0) { $0 + $1.count } }
    public static func peak(of points: [DailyCountDto]) -> DailyCountDto? {
        points.reduce(nil) { best, point in
            guard let best else { return point }
            return point.count > best.count ? point : best
        }
    }
}

public enum StatisticsRules {
    /// Percent change against the window before, nil when there is nothing to divide by.
    public static func percentChange(current: Int, previous: Int) -> Int? {
        guard previous != 0 else { return nil }
        return Int((Double(current - previous) / Double(previous) * 100).rounded())
    }

    /// A fixed top-N: "most active groups" has no honest meaning with a cursor.
    public static let topGroupsLimit = 5

    /// English names for the content kinds the server counts.
    public static func label(for kind: ContentKind) -> String {
        switch kind {
        case .text: "Text"
        case .image: "Photo"
        case .video: "Video"
        case .document: "File"
        case .reaction: "Reaction"
        case let .unknown(wire): wire
        }
    }

    private static let reactionNames = ["like": "Like", "heart": "Love", "haha": "Haha", "wow": "Wow", "sad": "Sad", "angry": "Angry"]

    /// The tail kept when an unrecognised code is too long to draw.
    public static func shortenCode(_ code: String, keep: Int = 6) -> String {
        code.count <= keep + 1 ? code : "…" + code.suffix(keep)
    }

    /// A known reaction code gets its name; an unknown one is shortened from the end (the part that differs).
    public static func describeReaction(code: String) -> (label: String, isKnown: Bool) {
        if let name = reactionNames[code] { return (name, true) }
        return (shortenCode(code), false)
    }
}

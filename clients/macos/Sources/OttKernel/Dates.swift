import Foundation

/// ISO-8601 timestamps as the server sends them (`2026-10-19T08:30:00.123Z`,
/// with or without fractional seconds). DTOs keep timestamps as `String`.
public enum OttDates {
    public static func parse(_ value: String) -> Date? {
        let withFraction = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        if let date = try? withFraction.parse(value) { return date }
        return try? Date.ISO8601FormatStyle().parse(value)
    }
}

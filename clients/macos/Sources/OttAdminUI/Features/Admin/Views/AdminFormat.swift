import Foundation
import OttDomain
import OttKernel

/// Number and date wording for the admin screens. English only (the labels mirror clients/admin's `en.ts`).
enum AdminFormat {
    private static let locale = Locale(identifier: "en_US")
    private static let utc = TimeZone(identifier: "UTC")!

    static func number(_ value: Int) -> String {
        value.formatted(.number.locale(locale))
    }

    /// A server timestamp as the reader's local date and time. An unparseable value is shown as sent.
    static func dateTime(_ iso: String) -> String {
        guard let date = OttDates.parse(iso) else { return iso }
        return dateTime(date)
    }

    static func dateTime(_ date: Date) -> String {
        date.formatted(.dateTime.month(.abbreviated).day().year().hour().minute().locale(locale))
    }

    /// A `YYYY-MM-DD` UTC day, written as a date (always read in UTC, never the reader's day).
    static func utcDay(_ day: String, withYear: Bool = false) -> String {
        guard let date = UtcDays.date(day) else { return day }
        var style = Date.FormatStyle(locale: locale).month(.abbreviated).day()
        if withYear { style = style.year() }
        style.timeZone = utc
        return date.formatted(style)
    }
}

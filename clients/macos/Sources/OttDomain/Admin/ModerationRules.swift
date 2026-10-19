import Foundation

// Mirrors clients/admin/src/modules/moderation/model/entries.ts.

public enum ModerationRules {
    /// Longer than this (or with more than three lines) the text is clamped until expanded.
    public static let clampChars = 160
    private static let clampLines = 3

    public static func isLongText(_ body: String?) -> Bool {
        guard let body else { return false }
        return body.count > clampChars || body.split(separator: "\n", omittingEmptySubsequences: false).count > clampLines
    }

    /// The group's name, or nil for a direct conversation (the caller supplies the words).
    public static func conversationLabel(_ entry: ModerationEntryDto) -> String? {
        let name = entry.conversationName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? nil : name
    }
}

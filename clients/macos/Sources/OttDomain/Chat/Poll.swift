import Foundation
import OttKernel

// Mirrors services/chat/contract/api/poll.ts and link-preview.ts (FR-5.17, FR-5.16).

/// Limits the server enforces; a client uses them to decide what to offer.
public enum PollLimits {
    public static let minOptions = 2
    public static let maxOptions = 10
    public static let maxQuestionChars = 300
    public static let maxOptionChars = 100
    /// A close time further away than this is refused.
    public static let maxOpenSeconds: TimeInterval = 30 * 24 * 60 * 60
}

public struct PollOptionDto: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let text: String
    public let count: Int
    /// The reader chose this option.
    public let mine: Bool
    /// Absent on an anonymous poll.
    public let voterIds: [String]?
    public init(id: String, text: String, count: Int, mine: Bool, voterIds: [String]? = nil) {
        self.id = id; self.text = text; self.count = count; self.mine = mine; self.voterIds = voterIds
    }
}

/// `MessageDto.poll`. The question is the message `body`.
public struct PollDto: Codable, Sendable, Hashable {
    public let multiple: Bool
    public let anonymous: Bool
    public let closesAt: String?
    public let closedAt: String?
    public let options: [PollOptionDto]
    /// Distinct people who voted (not the sum of counts when `multiple`).
    public let voterCount: Int

    public init(multiple: Bool, anonymous: Bool, closesAt: String? = nil, closedAt: String? = nil, options: [PollOptionDto], voterCount: Int) {
        self.multiple = multiple; self.anonymous = anonymous; self.closesAt = closesAt; self.closedAt = closedAt
        self.options = options; self.voterCount = voterCount
    }

    /// Port of `isPollClosed`: closed by hand, or the scheduled time has been reached on the reader's clock.
    public func isClosed(at now: Date) -> Bool {
        if closedAt != nil { return true }
        if let closesAt, let date = OttDates.parse(closesAt) { return date <= now }
        return false
    }

    public var myChoice: [String] { options.filter(\.mine).map(\.id) }
    public var maxCount: Int { options.map(\.count).max() ?? 0 }
}

/// `PUT .../poll/votes`. `optionIds` replaces the caller's whole choice; `[]` withdraws.
public struct VotePollRequest: Codable, Sendable, Hashable {
    public let optionIds: [String]
    public init(optionIds: [String]) { self.optionIds = optionIds }
}

/// `SendMessageRequest.poll`.
public struct CreatePollRequest: Codable, Sendable, Hashable {
    public let options: [String]
    public let multiple: Bool?
    public let anonymous: Bool?
    public let closesAt: String?
    public init(options: [String], multiple: Bool? = nil, anonymous: Bool? = nil, closesAt: String? = nil) {
        self.options = options; self.multiple = multiple; self.anonymous = anonymous; self.closesAt = closesAt
    }
}

/// Pure poll rules: the optimistic tap and what a tap means.
public enum PollRules {
    /// The whole choice after the reader taps `optionId`: single choice replaces (or withdraws when
    /// the option is already theirs), multiple toggles.
    public static func choice(after optionId: String, in poll: PollDto) -> [String] {
        let current = poll.myChoice
        if poll.multiple {
            if current.contains(optionId) { return current.filter { $0 != optionId } }
            // Keep the poll's option order, as the server returns it.
            let wanted = Set(current + [optionId])
            return poll.options.map(\.id).filter(wanted.contains)
        }
        return current == [optionId] ? [] : [optionId]
    }

    /// The poll as the reader will see it once `choice` is stored. Counts and voter lists move by the
    /// difference from their current choice; the server's answer replaces this.
    public static func applying(choice: [String], to poll: PollDto, userId: String) -> PollDto {
        let chosen = Set(choice)
        let wasVoter = poll.options.contains { $0.mine }
        let options = poll.options.map { option -> PollOptionDto in
            let now = chosen.contains(option.id)
            if now == option.mine { return option }
            var voters = option.voterIds
            if var list = voters {
                if now { if !list.contains(userId) { list.append(userId) } } else { list.removeAll { $0 == userId } }
                voters = list
            }
            return PollOptionDto(id: option.id, text: option.text, count: max(0, option.count + (now ? 1 : -1)), mine: now, voterIds: voters)
        }
        let delta = (chosen.isEmpty ? 0 : 1) - (wasVoter ? 1 : 0)
        return PollDto(
            multiple: poll.multiple, anonymous: poll.anonymous, closesAt: poll.closesAt, closedAt: poll.closedAt,
            options: options, voterCount: max(0, poll.voterCount + delta)
        )
    }

    /// Bar length against the leading option (0...1).
    public static func fraction(_ option: PollOptionDto, in poll: PollDto) -> Double {
        let top = poll.maxCount
        return top > 0 ? Double(option.count) / Double(top) : 0
    }

    /// Valid create input: question and options trimmed, within limits, options distinct.
    public static func validate(question: String, options: [String]) -> Bool {
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmed = options.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        return !q.isEmpty && q.count <= PollLimits.maxQuestionChars
            && (PollLimits.minOptions...PollLimits.maxOptions).contains(trimmed.count)
            && trimmed.allSatisfy { !$0.isEmpty && $0.count <= PollLimits.maxOptionChars }
            && Set(trimmed).count == trimmed.count
    }
}

// MARK: - Link preview

public struct LinkPreviewRequest: Codable, Sendable, Hashable {
    public let url: String
    public init(url: String) { self.url = url }
}

/// A card with no image (D-178). `url` is what to open.
public struct LinkPreviewDto: Codable, Sendable, Hashable {
    public let url: String
    public let host: String
    public let title: String
    public let description: String?
    public let siteName: String?
    public init(url: String, host: String, title: String, description: String? = nil, siteName: String? = nil) {
        self.url = url; self.host = host; self.title = title; self.description = description; self.siteName = siteName
    }
}

/// `preview` is null for every way a page can fail to yield a card.
public struct LinkPreviewResponse: Codable, Sendable, Hashable {
    public let preview: LinkPreviewDto?
    public init(preview: LinkPreviewDto?) { self.preview = preview }
}

public enum LinkPreviewLimits { public static let urlMaxChars = 2048 }

/// Finds the URL a text message previews.
public enum LinkExtractor {
    /// The first http(s) URL in `text`, trailing punctuation removed; nil when there is none or it
    /// is longer than the server accepts.
    public static func firstURL(in text: String) -> String? {
        var searchStart = text.startIndex
        while let range = text.range(of: "https?://", options: [.regularExpression, .caseInsensitive], range: searchStart..<text.endIndex) {
            var end = range.upperBound
            while end < text.endIndex, !isTerminator(text[end]) { end = text.index(after: end) }
            let candidate = trimTrailing(String(text[range.lowerBound..<end]))
            if let url = URL(string: candidate), let host = url.host, !host.isEmpty, candidate.count <= LinkPreviewLimits.urlMaxChars {
                return candidate
            }
            searchStart = range.upperBound
        }
        return nil
    }

    /// Only a sent, not retracted text message gets a card.
    public static func previewURL(for message: ChatMessage) -> String? {
        guard message.kind == .text, message.isSent, !message.isRetracted else { return nil }
        return firstURL(in: message.body)
    }

    private static func isTerminator(_ c: Character) -> Bool {
        c.isWhitespace || c == "<" || c == ">" || c == "\""
    }

    private static func trimTrailing(_ value: String) -> String {
        var s = value
        while let last = s.last {
            if ".,;:!?'*".contains(last) { s.removeLast(); continue }
            if let open = pairs[last], s.filter({ $0 == last }).count > s.filter({ $0 == open }).count { s.removeLast(); continue }
            break
        }
        return s
    }

    private static let pairs: [Character: Character] = [")": "(", "]": "[", "}": "{"]
}

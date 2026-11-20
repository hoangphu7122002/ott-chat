import Foundation

// F1 (FR-1.17, D-175) and F2 (FR-2.12, D-176). Mirrors services/identity/contract/api/qr.ts,
// services/chat/contract/api/group-invite.ts and the web's `shared/model/invite-link.ts`.

/// The two links the system hands out:
///
///     https://<web origin>/add/<token>    a person's QR: opens their profile
///     https://<web origin>/join/<token>   a group's invite link: joins the group
///
/// One place builds them and one reads them back, so a QR drawn on one device and the paste box on
/// another cannot disagree about what a link is. Pure: no I/O.
public enum InviteLink: Sendable, Hashable {
    case friend(token: String)
    case group(token: String)

    /// The production web address; links name it when the app has no better one configured.
    public static let defaultOrigin = "https://chat.phufamily.com"

    /// Path segment before the token (`FRIEND_QR_LINK_PATH`, `GROUP_INVITE_LINK_PATH`).
    public static let friendSegment = "add"
    public static let groupSegment = "join"

    public var token: String {
        switch self { case let .friend(token), let .group(token): token }
    }

    /// `/add/<token>` or `/join/<token>`.
    public var path: String {
        switch self {
        case let .friend(token): "/\(Self.friendSegment)/\(token)"
        case let .group(token): "/\(Self.groupSegment)/\(token)"
        }
    }

    /// `https://<origin>/add/<token>`. The token is URL-safe, so it needs no escaping.
    public func url(origin: String = InviteLink.defaultOrigin) -> String {
        var base = origin
        while base.hasSuffix("/") { base.removeLast() }
        return base + path
    }

    /// Could this string be a token the server issued? 22 to 64 URL-safe characters, as the server checks
    /// (`looksLikeUrlToken`). A request whose token fails this is answered as one that does not exist.
    public static func looksLikeToken(_ value: String) -> Bool {
        let count = value.utf8.count
        guard (22...64).contains(count) else { return false }
        return value.utf8.allSatisfy { byte in
            (byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x5A) || (byte >= 0x61 && byte <= 0x7A) || byte == 0x2D || byte == 0x5F
        }
    }

    /// Reads whatever was pasted back into a link, or nil.
    ///
    /// Accepted: a full `http(s)://<any host>/add|join/<token>` (the host is not checked: a link from another
    /// environment simply resolves to "not found"), `ottchat://add|join/<token>`, and the bare path
    /// `/add|join/<token>`. Refused: anything else, including a bare token (it would not say whether it is a
    /// person or a group), a token of the wrong shape, extra path segments, and every other scheme, so a
    /// `javascript:` or `file:` string can never become a request. A trailing `?query`, `#fragment` or `/` is ignored.
    public static func parse(_ input: String) -> InviteLink? {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text.utf8.count <= 2048, !text.contains(where: { $0.isWhitespace }) else { return nil }

        var rest = Substring(text)
        let lower = text.lowercased()
        if lower.hasPrefix("https://") || lower.hasPrefix("http://") {
            rest = rest.dropFirst(lower.hasPrefix("https://") ? 8 : 7)
            // The host runs to the first "/", "?" or "#"; what is left must be the path.
            guard let end = rest.firstIndex(where: { $0 == "/" || $0 == "?" || $0 == "#" }), rest[end] == "/" else { return nil }
            guard end != rest.startIndex else { return nil }
            rest = rest[end...]
        } else if lower.hasPrefix("ottchat://") {
            rest = rest.dropFirst("ottchat://".count)
            if !rest.hasPrefix("/") { rest = "/" + rest }
        } else if !text.hasPrefix("/") {
            return nil
        }

        // Cut the query and fragment, then one trailing slash.
        if let cut = rest.firstIndex(where: { $0 == "?" || $0 == "#" }) { rest = rest[..<cut] }
        if rest.hasSuffix("/") { rest = rest.dropLast() }
        let segments = rest.split(separator: "/", omittingEmptySubsequences: false)
        // ["", "add", "<token>"]
        guard segments.count == 3, segments[0].isEmpty else { return nil }
        let token = String(segments[2])
        guard looksLikeToken(token) else { return nil }
        switch segments[1].lowercased() {
        case friendSegment: return .friend(token: token)
        case groupSegment: return .group(token: token)
        default: return nil
        }
    }
}

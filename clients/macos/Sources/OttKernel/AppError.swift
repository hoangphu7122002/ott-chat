import Foundation

/// `kernel/src/errors.ts` `ErrorCode`, plus a fallback so a new code never crashes decoding.
public enum ErrorCode: WireEnum {
    case notFound, forbidden, unauthorised, conflict, invalid, `internal`, unknown(String)
    public init(wire: String) {
        switch wire {
        case "NOT_FOUND": self = .notFound
        case "FORBIDDEN": self = .forbidden
        case "UNAUTHORISED": self = .unauthorised
        case "CONFLICT": self = .conflict
        case "INVALID": self = .invalid
        case "INTERNAL": self = .internal
        default: self = .unknown(wire)
        }
    }
    public var wire: String {
        switch self {
        case .notFound: "NOT_FOUND"
        case .forbidden: "FORBIDDEN"
        case .unauthorised: "UNAUTHORISED"
        case .conflict: "CONFLICT"
        case .invalid: "INVALID"
        case .internal: "INTERNAL"
        case let .unknown(value): value
        }
    }
}

/// A value in `error.detail` (`string | number | boolean`).
public enum ErrorDetailValue: Codable, Sendable, Hashable {
    case string(String)
    case number(Double)
    case bool(Bool)

    public init(from decoder: any Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let value = try? c.decode(Bool.self) { self = .bool(value) }
        else if let value = try? c.decode(Double.self) { self = .number(value) }
        else { self = .string(try c.decode(String.self)) }
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case let .string(value): try c.encode(value)
        case let .number(value): try c.encode(value)
        case let .bool(value): try c.encode(value)
        }
    }
}

/// The shape every layer fails with (`AppError` in `kernel/src/errors.ts`): a code, a message,
/// and optional detail that is safe to show.
public struct AppError: Error, Codable, Sendable, Hashable {
    public let code: ErrorCode
    public let message: String
    public let detail: [String: ErrorDetailValue]?

    public init(code: ErrorCode, message: String, detail: [String: ErrorDetailValue]? = nil) {
        self.code = code; self.message = message; self.detail = detail
    }
}

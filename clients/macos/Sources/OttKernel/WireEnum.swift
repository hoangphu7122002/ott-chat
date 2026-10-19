import Foundation

/// A string union from the TypeScript contracts. Every conforming enum has an
/// `unknown(String)` case, so a value the server adds later decodes instead of
/// throwing, and re-encodes as the same string.
public protocol WireEnum: Codable, Sendable, Hashable {
    init(wire: String)
    var wire: String { get }
}

extension WireEnum {
    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        self.init(wire: try container.decode(String.self))
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(wire)
    }
}

import Foundation

/// Shared JSON configuration. The wire uses camelCase keys and ISO-8601 strings; timestamps stay
/// `String` in the DTOs, so no date strategy is needed.
public enum JSONCoding {
    public static func decoder() -> JSONDecoder { JSONDecoder() }

    public static func encoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return encoder
    }
}

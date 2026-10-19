import Foundation

/// The three attachment kinds (contract `MediaKind`).
public enum MediaKind: String, Sendable, Hashable, CaseIterable {
    case image, video, document

    /// The `kind` of the message that carries it.
    public var messageKind: SendableMessageKind {
        switch self {
        case .image: .image
        case .video: .video
        case .document: .document
        }
    }
}

/// Mirrors `MEDIA_LIMITS` in `services/chat/contract/api/media.ts` (FR-5.2 to FR-5.4). The server,
/// the presign and the web client enforce the same numbers; this is the macOS copy, so a change
/// in the contract must change it here.
public enum MediaLimits {
    public static let imageMaxBytes = 10 * 1024 * 1024
    public static let videoMaxBytes = 25 * 1024 * 1024
    public static let documentMaxBytes = 25 * 1024 * 1024

    public static let imageTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"]
    public static let videoTypes = ["video/mp4"]
    public static let documentTypes = ["application/pdf"]

    public static var acceptedTypes: [String] { imageTypes + videoTypes + documentTypes }

    public static func maxBytes(for kind: MediaKind) -> Int {
        switch kind {
        case .image: imageMaxBytes
        case .video: videoMaxBytes
        case .document: documentMaxBytes
        }
    }

    public static func kind(forContentType type: String) -> MediaKind? {
        let type = type.lowercased()
        if imageTypes.contains(type) { return .image }
        if videoTypes.contains(type) { return .video }
        if documentTypes.contains(type) { return .document }
        return nil
    }

    /// Content type from a file extension, for a file picked from disk. nil: not an accepted type.
    public static func contentType(forExtension ext: String) -> String? {
        switch ext.lowercased() {
        case "png": "image/png"
        case "jpg", "jpeg": "image/jpeg"
        case "webp": "image/webp"
        case "gif": "image/gif"
        case "mp4", "m4v": "video/mp4"
        case "pdf": "application/pdf"
        default: nil
        }
    }

    public static func fileExtension(forContentType type: String) -> String? {
        switch type.lowercased() {
        case "image/png": "png"
        case "image/jpeg": "jpg"
        case "image/webp": "webp"
        case "image/gif": "gif"
        case "video/mp4": "mp4"
        case "application/pdf": "pdf"
        default: nil
        }
    }

    public static func validate(contentType: String, sizeBytes: Int) -> Result<MediaKind, AttachmentRejection> {
        guard let kind = kind(forContentType: contentType) else { return .failure(.unsupportedType) }
        guard sizeBytes > 0 else { return .failure(.empty) }
        let max = maxBytes(for: kind)
        guard sizeBytes <= max else { return .failure(.tooLarge(kind: kind, maxBytes: max)) }
        return .success(kind)
    }
}

/// Why a file was refused before a byte moved.
public enum AttachmentRejection: Error, Sendable, Hashable, LocalizedError {
    case unsupportedType
    case tooLarge(kind: MediaKind, maxBytes: Int)
    case empty

    public var errorDescription: String? {
        switch self {
        case .unsupportedType: "This file type is not supported. Use PNG, JPEG, WebP, GIF, MP4 or PDF."
        case let .tooLarge(kind, max): "This \(kind.rawValue) is larger than \(max / 1_048_576) MB."
        case .empty: "This file is empty."
        }
    }
}

/// Avatar rules (`services/chat/contract/api/avatar.ts`, D-122).
public enum AvatarLimits {
    public static let maxEdgePx = 512
    public static let maxBytes = 512 * 1024
    /// What a person may pick. HEIC and others are refused by name, as on the web.
    public static let inputTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"]
    /// What the server accepts for the upload.
    public static let uploadTypes = ["image/webp", "image/jpeg", "image/png"]
    /// The picked file before resizing (decoding a huge file is how an app runs out of memory).
    public static let inputMaxBytes = 20 * 1024 * 1024
}

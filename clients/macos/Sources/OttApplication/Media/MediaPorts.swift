import Foundation
import OttDomain

/// One file ready to send to storage. Bytes are in memory: the largest accepted file is 25 MB.
public struct UploadPayload: Sendable, Hashable {
    public let data: Data
    public let filename: String
    public let contentType: String
    public init(data: Data, filename: String, contentType: String) {
        self.data = data; self.filename = filename; self.contentType = contentType
    }
}

public struct UploadProgress: Sendable, Hashable {
    public let sentBytes: Int64
    public let totalBytes: Int64
    public init(sentBytes: Int64, totalBytes: Int64) { self.sentBytes = sentBytes; self.totalBytes = totalBytes }
    public var fraction: Double { totalBytes > 0 ? min(1, Double(sentBytes) / Double(totalBytes)) : 0 }
}

/// The presigned POST did not land. `403` is S3's answer to an expired policy (NFR-8, 5 minutes):
/// ask for a new URL and retry. `0` is "no answer at all" (offline).
public struct UploadError: Error, Sendable, Hashable, LocalizedError {
    public let status: Int
    public init(status: Int) { self.status = status }
    public var expired: Bool { status == 403 }
    public var errorDescription: String? {
        status == 0 ? "Network error during upload." : "Upload failed (status \(status))."
    }
}

public struct DownloadedFile: Sendable, Hashable {
    /// A file in a temp directory, already named `filename`.
    public let fileURL: URL
    /// From `Content-Disposition` (QA-7), else the caller's fallback, else the URL's last component.
    public let filename: String
    public init(fileURL: URL, filename: String) { self.fileURL = fileURL; self.filename = filename }
}

/// Moves bytes to and from storage (S3 / CloudFront), never through the API (release #6).
public protocol MediaTransferPort: Sendable {
    /// Multipart POST: every returned field first, the file part last. Throws `UploadError`.
    func upload(target: UploadUrlResponse, payload: UploadPayload, onProgress: @escaping @Sendable (UploadProgress) -> Void) async throws
    /// GET a signed view URL to a named temp file. `fallbackFilename` is used when the response has no `Content-Disposition`.
    func download(from url: URL, fallbackFilename: String?) async throws -> DownloadedFile
}

public struct ProcessedImage: Sendable, Hashable {
    public let data: Data
    public let contentType: String
    public let width: Int
    public let height: Int
    public init(data: Data, contentType: String, width: Int, height: Int) {
        self.data = data; self.contentType = contentType; self.width = width; self.height = height
    }
}

public enum ImageProcessingError: Error, Sendable, Hashable, LocalizedError {
    case unreadable
    case encodeFailed
    public var errorDescription: String? {
        switch self {
        case .unreadable: "This image could not be read."
        case .encodeFailed: "This image could not be processed."
        }
    }
}

/// Decode, downscale, crop, encode. Implemented over ImageIO, so no AppKit below the views.
public protocol ImageProcessingPort: Sendable {
    /// Shrinks so the long edge is at most `maxEdge`, keeping the format. nil: already small enough, send as is.
    /// Animated GIFs are never touched.
    func downscaled(_ data: Data, contentType: String, maxEdge: Int) throws -> ProcessedImage?
    /// Square crop (`panX`/`panY` 0...1, 0.5 centred), at most `maxEdge` px, WebP if the OS can write it
    /// else JPEG, at most `maxBytes`.
    func avatar(_ data: Data, panX: Double, panY: Double, maxEdge: Int, maxBytes: Int) throws -> ProcessedImage
}

public struct PosterFrame: Sendable, Hashable {
    /// JPEG.
    public let data: Data
    public let durationMs: Int
    public init(data: Data, durationMs: Int) { self.data = data; self.durationMs = durationMs }
}

/// FR-5.8: the poster frame of a video, drawn client-side (there is no transcoding anywhere).
public protocol VideoPosterPort: Sendable {
    func posterFrame(of fileURL: URL, atSeconds: Double) async throws -> PosterFrame
}

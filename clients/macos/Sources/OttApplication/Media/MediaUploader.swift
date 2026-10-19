import Foundation
import OttDomain

/// A file the person picked, described without reading its bytes.
public struct PickedFile: Sendable, Hashable {
    public let fileURL: URL
    public let filename: String
    public let contentType: String
    public let sizeBytes: Int

    public init(fileURL: URL, filename: String, contentType: String, sizeBytes: Int) {
        self.fileURL = fileURL; self.filename = filename; self.contentType = contentType; self.sizeBytes = sizeBytes
    }

    /// Looks at the file on disk. Throws `AttachmentRejection` for a type the contract does not accept.
    public static func inspect(_ url: URL) throws -> PickedFile {
        guard let type = MediaLimits.contentType(forExtension: url.pathExtension) else { throw AttachmentRejection.unsupportedType }
        let values = try? url.resourceValues(forKeys: [.fileSizeKey])
        return PickedFile(fileURL: url, filename: url.lastPathComponent, contentType: type, sizeBytes: values?.fileSize ?? 0)
    }
}

/// What the uploader reports while it works, so a store can show it.
public enum UploadStage: Sendable, Hashable {
    case processing
    /// 0...1, of the file itself (a video's poster is not counted).
    case uploading(Double)
}

public struct UploadedMedia: Sendable, Hashable {
    public let media: MediaDto
    public let kind: MediaKind
    public init(media: MediaDto, kind: MediaKind) { self.media = media; self.kind = kind }
}

public protocol MediaUploading: Sendable {
    func upload(file: PickedFile, conversationId: String, onStage: @escaping @Sendable (UploadStage) -> Void) async throws -> UploadedMedia
}

/// `file -> MediaDto`, the same pipeline as the web's `attachMedia`: validate, downscale an image,
/// poster frame for a video (FR-5.8), upload-url, multipart POST straight to storage, and one retry
/// with a fresh URL when the presign expired (NFR-8). Sending the message with the key is the caller's job.
public struct MediaUploader: MediaUploading {
    /// The web client does not downscale media images. macOS does: a 12 MP photo is 3-8 MB, a ProRAW
    /// PNG screenshot of a large display can pass the 10 MB cap. 2048 px is plenty for a chat bubble.
    public static let maxImageEdge = 2048
    /// Largest image read for downscaling. The 10 MB cap is checked on what would be sent.
    public static let imageInputMaxBytes = 50 * 1024 * 1024
    /// The web draws the poster 1 s in, to skip a black title card.
    public static let posterSeconds = 1.0

    private let chat: any ChatAPIPort
    private let transfer: any MediaTransferPort
    private let images: any ImageProcessingPort
    private let poster: any VideoPosterPort

    public init(chat: any ChatAPIPort, transfer: any MediaTransferPort, images: any ImageProcessingPort, poster: any VideoPosterPort) {
        self.chat = chat; self.transfer = transfer; self.images = images; self.poster = poster
    }

    public func upload(file: PickedFile, conversationId: String, onStage: @escaping @Sendable (UploadStage) -> Void) async throws -> UploadedMedia {
        guard let kind = MediaLimits.kind(forContentType: file.contentType) else { throw AttachmentRejection.unsupportedType }
        guard file.sizeBytes > 0 else { throw AttachmentRejection.empty }
        if kind == .image {
            guard file.sizeBytes <= Self.imageInputMaxBytes else { throw AttachmentRejection.tooLarge(kind: kind, maxBytes: MediaLimits.imageMaxBytes) }
        } else if case let .failure(rejection) = MediaLimits.validate(contentType: file.contentType, sizeBytes: file.sizeBytes) {
            throw rejection
        }

        onStage(.processing)
        try Task.checkCancellation()
        var data = try Data(contentsOf: file.fileURL, options: .mappedIfSafe)
        var contentType = file.contentType
        var filename = file.filename

        if kind == .image, contentType != "image/gif",
           let smaller = try images.downscaled(data, contentType: contentType, maxEdge: Self.maxImageEdge) {
            data = smaller.data
            contentType = smaller.contentType
            filename = Self.rename(filename, forContentType: contentType)
        }
        if case let .failure(rejection) = MediaLimits.validate(contentType: contentType, sizeBytes: data.count) { throw rejection }

        var durationMs: Int?
        var posterKey: String?
        if kind == .video {
            let frame = try await poster.posterFrame(of: file.fileURL, atSeconds: Self.posterSeconds)
            durationMs = frame.durationMs
            posterKey = try await uploadOne(
                conversationId: conversationId,
                payload: UploadPayload(data: frame.data, filename: "\(file.filename).poster.jpg", contentType: "image/jpeg"),
                onProgress: { _ in }
            )
        }

        try Task.checkCancellation()
        onStage(.uploading(0))
        let key = try await uploadOne(
            conversationId: conversationId,
            payload: UploadPayload(data: data, filename: filename, contentType: contentType),
            onProgress: { onStage(.uploading($0.fraction)) }
        )
        let media = MediaDto(key: key, contentType: contentType, sizeBytes: data.count, filename: filename, durationMs: durationMs, posterKey: posterKey)
        return UploadedMedia(media: media, kind: kind)
    }

    /// One upload-url, one POST; on an expired policy ask again and POST exactly once more.
    func uploadOne(conversationId: String, payload: UploadPayload, onProgress: @escaping @Sendable (UploadProgress) -> Void) async throws -> String {
        let request = MediaUploadUrlRequest(contentType: payload.contentType, sizeBytes: payload.data.count, filename: payload.filename)
        let first = try await chat.mediaUploadUrl(conversationId: conversationId, request)
        do {
            try await transfer.upload(target: first, payload: payload, onProgress: onProgress)
            return first.key
        } catch let error as UploadError where error.expired {
            let second = try await chat.mediaUploadUrl(conversationId: conversationId, request)
            try await transfer.upload(target: second, payload: payload, onProgress: onProgress)
            return second.key
        }
    }

    static func rename(_ filename: String, forContentType type: String) -> String {
        guard let ext = MediaLimits.fileExtension(forContentType: type) else { return filename }
        let stem = (filename as NSString).deletingPathExtension
        return "\(stem.isEmpty ? "image" : stem).\(ext)"
    }
}

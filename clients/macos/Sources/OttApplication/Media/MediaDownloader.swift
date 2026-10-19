import Foundation
import OttDomain
import OttKernel

/// View and download of media through the signed view URL (D-50: CloudFront, valid 2 hours).
/// The URLs are cached per `(conversation, key)` until shortly before they expire, so scrolling
/// a chat does not ask for the same URL twice.
public actor MediaDownloader {
    /// Ask again this long before `expiresAt`, so a video does not die mid-render.
    public static let expiryLeeway: TimeInterval = 120

    private let chat: any ChatAPIPort
    private let transfer: any MediaTransferPort
    private let time: any TimeSource
    private var cache: [String: (url: URL, expiresAt: Date)] = [:]

    public init(chat: any ChatAPIPort, transfer: any MediaTransferPort, time: any TimeSource = SystemTimeSource()) {
        self.chat = chat; self.transfer = transfer; self.time = time
    }

    /// A signed URL for inline rendering (image, video player, PDF preview).
    public func viewURL(conversationId: String, key: String) async throws -> URL {
        let cacheKey = "\(conversationId)|\(key)"
        if let hit = cache[cacheKey], hit.expiresAt.timeIntervalSince(time.now()) > Self.expiryLeeway { return hit.url }
        let response = try await chat.mediaViewUrl(conversationId: conversationId, key: key)
        guard let url = URL(string: response.url) else { throw APIError.invalidResponse }
        let expires = OttDates.parse(response.expiresAt) ?? time.now().addingTimeInterval(3600)
        cache[cacheKey] = (url, expires)
        return url
    }

    /// Fetches the object to a temp file named by its `Content-Disposition` (QA-7), falling back to `media.filename`.
    public func download(conversationId: String, media: MediaDto) async throws -> DownloadedFile {
        let url = try await viewURL(conversationId: conversationId, key: media.key)
        return try await transfer.download(from: url, fallbackFilename: media.filename)
    }
}

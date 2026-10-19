import Foundation
import OttKernel

/// Everything M3's views need for media and profile, built once in the composition root.
/// `makeAttachmentStore()` gives each window (or each chat) its own store.
public struct MediaServices: Sendable {
    public let uploader: any MediaUploading
    public let downloader: MediaDownloader
    public let profile: ProfileService
    private let chat: any ChatAPIPort

    public init(uploader: any MediaUploading, downloader: MediaDownloader, profile: ProfileService, chat: any ChatAPIPort) {
        self.uploader = uploader; self.downloader = downloader; self.profile = profile; self.chat = chat
    }

    @MainActor
    public func makeAttachmentStore() -> AttachmentStore {
        AttachmentStore(uploader: uploader, chat: chat)
    }
}
